import { after } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { clubsOfSource } from '@/lib/auto-goals/clubs'
import { fetchEspnMatches } from '@/lib/auto-goals/espn'
import { fetchLivescoreFixtures } from '@/lib/auto-goals/livescore'
import type { Fixture, SourceName } from '@/lib/auto-goals/types'

/**
 * First kick-off of each club in a gameweek, kept in `gameweek_club_kickoffs`.
 * Reads always use the stored times, so a feed outage cannot move a deadline.
 */

const MINUTE_MS = 60 * 1000
/** Younger than this is used as is; older is refreshed after responding. */
const FRESH_MS = 30 * MINUTE_MS
/** Older than this is refreshed before responding. */
const TOO_OLD_MS = 24 * 60 * MINUTE_MS

const FETCH_FIXTURES: Record<SourceName, (start: Date, end: Date) => Promise<Fixture[]>> = {
  espn: fetchEspnMatches,
  livescore: fetchLivescoreFixtures,
}

export interface KickoffGameweek {
  id: string
  start_date: string
  lock_date: string
  kickoffs_checked_at: string | null
}

/** Our club name -> first kick-off. Postponed matches do not count. */
export function firstKickoffs(source: SourceName, fixtures: Fixture[]): Map<string, Date> {
  const kickoffs = new Map<string, Date>()
  for (const [name, club] of clubsOfSource(source)) {
    const times = fixtures
      .filter((f) => f.state !== 'void' && f.league === club.league && f.teamIds.includes(club.teamId))
      .map((f) => f.kickoff.getTime())
    if (times.length > 0) kickoffs.set(name, new Date(Math.min(...times)))
  }
  return kickoffs
}

async function storeKickoffs(gameweekId: string, source: SourceName, fixtures: Fixture[]) {
  const kickoffs = firstKickoffs(source, fixtures)
  const rows = [...kickoffs].map(([club, kickoff]) => ({
    gameweek_id: gameweekId,
    club,
    kickoff: kickoff.toISOString(),
  }))
  if (rows.length > 0) {
    const { error } = await supabaseAdmin.from('gameweek_club_kickoffs').upsert(rows)
    if (error) throw new Error(error.message)
  }
  // A match moved out of the window must stop holding its clubs' managers.
  const gone = clubsOfSource(source)
    .map(([name]) => name)
    .filter((name) => !kickoffs.has(name))
  const { error } = await supabaseAdmin
    .from('gameweek_club_kickoffs')
    .delete()
    .eq('gameweek_id', gameweekId)
    .in('club', gone)
  if (error) throw new Error(error.message)
}

async function refreshKickoffs(gameweek: KickoffGameweek): Promise<void> {
  // Claim the refresh first, so simultaneous visitors do not all ask the feeds.
  const staleBefore = new Date(Date.now() - FRESH_MS).toISOString()
  const { data: claimed, error } = await supabaseAdmin
    .from('gameweeks')
    .update({ kickoffs_checked_at: new Date().toISOString() })
    .eq('id', gameweek.id)
    .or(`kickoffs_checked_at.is.null,kickoffs_checked_at.lt.${staleBefore}`)
    .select('id')
  if (error) throw new Error(error.message)
  if (claimed.length === 0) return

  const start = new Date(gameweek.start_date)
  const end = new Date(gameweek.lock_date)
  await Promise.all(
    (Object.keys(FETCH_FIXTURES) as SourceName[]).map(async (source) => {
      try {
        await storeKickoffs(gameweek.id, source, await FETCH_FIXTURES[source](start, end))
      } catch (cause) {
        // The times stored earlier stay in force.
        console.error(`kickoffs: ${source} refresh failed`, cause)
      }
    })
  )
}

/** Our club name -> first kick-off (ISO) between the gameweek's start and lock. */
export async function loadClubKickoffs(gameweek: KickoffGameweek): Promise<Map<string, string>> {
  // Once the whole gameweek is locked the times are history.
  if (new Date() < new Date(gameweek.lock_date)) {
    const checkedAt = gameweek.kickoffs_checked_at
    const age = checkedAt ? Date.now() - new Date(checkedAt).getTime() : Infinity
    const refresh = () => refreshKickoffs(gameweek).catch((e) => console.error('kickoffs: refresh failed', e))
    if (age > TOO_OLD_MS) await refresh()
    else if (age > FRESH_MS) after(refresh)
  }

  const { data, error } = await supabaseAdmin
    .from('gameweek_club_kickoffs')
    .select('club, kickoff')
    .eq('gameweek_id', gameweek.id)
  if (error) throw new Error(error.message)
  return new Map(data.map((row) => [row.club, row.kickoff]))
}
