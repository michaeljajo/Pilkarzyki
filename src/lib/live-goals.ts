import { supabaseAdmin } from '@/lib/supabase'
import { applyDefaultLineupsForGameweek } from '@/lib/apply-default-lineups'
import { fetchAutoGoals, type AutoGoalsResult } from '@/lib/auto-goals'
import { loadFieldedPlayers } from '@/lib/auto-goals/fielded-players'
import { parseLeagueStartDates } from '@/lib/auto-goals/league-start-dates'
import { notifyAfterResponse } from '@/lib/match-notifications'
import { recalculateGameweek } from '@/lib/recalculate-gameweek'

/**
 * Keeps a gameweek's results in step with the matches being played: goals as
 * they fall, "played" once the match is over. What an admin entered always
 * wins; only rows marked `is_automatic` are ever changed here.
 */

export interface LiveGameweek {
  id: string
  league_id: string
  week: number
  start_date: string
  end_date: string
  /** See LeagueStartDates. */
  league_start_dates: unknown
}

export interface StoredResult {
  player_id: string
  goals: number
  own_goals: number
  has_played: boolean
  is_automatic: boolean
}

export interface LiveGoalsUpdate {
  /** Player id -> why the admin has to enter him by hand. */
  issues: Record<string, string>
  nextGoalFrom: Date | null
}

/** Decides what to store and what to ask the admin about. Pure, so it can be tested. */
export function planUpdate(
  found: Record<string, AutoGoalsResult>,
  stored: Map<string, StoredResult>
): { rows: StoredResult[]; issues: Record<string, string> } {
  const rows: StoredResult[] = []
  const issues: Record<string, string> = {}

  for (const [playerId, { goals, own_goals, status, issue }] of Object.entries(found)) {
    const current = stored.get(playerId)
    const enteredByAdmin = current && !current.is_automatic

    if (issue) {
      if (!current?.has_played) issues[playerId] = issue
      continue
    }
    if (enteredByAdmin) {
      // Entered but not ticked as played: confirm it if it was right.
      if (current.has_played || status !== 'finished') continue
      if (current.goals !== goals || current.own_goals !== own_goals) {
        issues[playerId] = `Inny wynik automatu: ${goals}${own_goals > 0 ? ` + ${own_goals} OG` : ''}`
        continue
      }
    }
    if (status === 'waiting') continue

    const next = { player_id: playerId, goals, own_goals, has_played: status === 'finished', is_automatic: true }
    const unchanged =
      (current?.goals ?? 0) === next.goals &&
      (current?.own_goals ?? 0) === next.own_goals &&
      (current?.has_played ?? false) === next.has_played
    if (!unchanged) rows.push(next)
  }
  return { rows, issues }
}

async function loadStoredResults(gameweekId: string): Promise<Map<string, StoredResult>> {
  const { data, error } = await supabaseAdmin
    .from('results')
    .select('player_id, goals, own_goals, has_played, is_automatic')
    .eq('gameweek_id', gameweekId)
  if (error) throw new Error(error.message)
  return new Map(data.map((row) => [row.player_id, row]))
}

/** Looks the goals up, stores what changed and brings scores and tables up to date. */
export async function updateLiveGoals(gameweek: LiveGameweek): Promise<LiveGoalsUpdate> {
  // A manager who missed his deadline plays his default from that moment on.
  await applyDefaultLineupsForGameweek(gameweek)

  const players = await loadFieldedPlayers(gameweek.id)
  const { results, nextGoalFrom } = await fetchAutoGoals(
    players,
    new Date(gameweek.start_date),
    new Date(gameweek.end_date),
    parseLeagueStartDates(gameweek.league_start_dates)
  )

  // Read after the slow lookup, so an admin's save in the meantime is respected.
  const stored = await loadStoredResults(gameweek.id)
  const { rows, issues } = planUpdate(results, stored)
  if (rows.length > 0) {
    const { error } = await supabaseAdmin
      .from('results')
      .upsert(rows.map((row) => ({ ...row, gameweek_id: gameweek.id })), { onConflict: 'gameweek_id,player_id' })
    if (error) throw new Error(error.message)

    await recalculateGameweek(gameweek.id)
  }
  // Also without changes, so a notification that could not be sent is retried.
  notifyAfterResponse(gameweek.id)
  return { issues, nextGoalFrom }
}

const MINUTE_MS = 60 * 1000
/** Keeps a second run away while one is busy. Shorter than the schedule's minute. */
const CLAIM_MS = 45 * 1000
/** Between matches look again at least this often: kick-offs move and scores get corrected. */
const MAX_PAUSE_MS = 15 * MINUTE_MS
/** The feeds block callers who insist, so wait after a failure. */
const PAUSE_AFTER_FAILURE_MS = 5 * MINUTE_MS
/** A match that kicked off late on the last evening may still be running at end_date. */
const OVERRUN_MS = 3 * 60 * MINUTE_MS

async function setNextCheck(gameweekId: string, at: Date) {
  const { error } = await supabaseAdmin
    .from('gameweeks')
    .update({ goals_check_at: at.toISOString() })
    .eq('id', gameweekId)
  if (error) throw new Error(error.message)
}

/** Updates every gameweek in progress that is due. Called once a minute. */
export async function updateDueGameweeks(): Promise<{ updated: number; failed: number }> {
  const now = new Date()
  const isDue = `goals_check_at.is.null,goals_check_at.lte.${now.toISOString()}`
  const { data: gameweeks, error } = await supabaseAdmin
    .from('gameweeks')
    .update({ goals_check_at: new Date(now.getTime() + CLAIM_MS).toISOString() })
    .eq('is_completed', false)
    .lte('start_date', now.toISOString())
    .gte('end_date', new Date(now.getTime() - OVERRUN_MS).toISOString())
    .or(isDue)
    .select('id, league_id, week, start_date, end_date, league_start_dates, leagues!inner(is_active)')
  if (error) throw new Error(error.message)

  let updated = 0
  let failed = 0
  for (const { leagues, ...gameweek } of gameweeks) {
    if (!(leagues as unknown as { is_active: boolean }).is_active) continue
    try {
      const { nextGoalFrom } = await updateLiveGoals(gameweek)
      const latest = Date.now() + MAX_PAUSE_MS
      await setNextCheck(gameweek.id, new Date(Math.min(nextGoalFrom?.getTime() ?? latest, latest)))
      updated++
    } catch (cause) {
      console.error(`live goals: gameweek ${gameweek.id} failed`, cause)
      await setNextCheck(gameweek.id, new Date(Date.now() + PAUSE_AFTER_FAILURE_MS)).catch(() => {})
      failed++
    }
  }
  return { updated, failed }
}
