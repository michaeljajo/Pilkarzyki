import { supabaseAdmin } from '@/lib/supabase'
import { evaluateDefaultLineup } from '@/lib/default-lineup-validation'
import { getLineupDeadlines, type LineupDeadline } from '@/lib/lineup-deadline'
import { SQUAD_PLAYER_COLUMNS, groupPlayersByManager, type PlayerRow } from '@/lib/player-mapper'
import { loadSubscribedUserIds, sendPushToUser, type PushPayload } from '@/lib/push'
import { formatTimeInLeagueZone } from '@/utils/gameweek-schedule'

/** Reminds managers without a lineup an hour before their own deadline. */

const MINUTE_MS = 60 * 1000
const REMIND_BEFORE_MS = 60 * MINUTE_MS

/**
 * True for the whole last hour, not just its first minute: a kick-off moved
 * forward can bring a deadline closer than an hour at once.
 */
export function isReminderDue(deadlineAt: string, now: Date): boolean {
  const left = new Date(deadlineAt).getTime() - now.getTime()
  return left > 0 && left <= REMIND_BEFORE_MS
}

export function buildReminder(input: {
  leagueId: string
  gameweek: { id: string; week: number }
  deadline: LineupDeadline
  now: Date
  /** Only the cup lineup is missing. */
  onlyCup: boolean
  /** His default will be played in every match he has no lineup for. */
  defaultWillPlay: boolean
}): PushPayload {
  const { leagueId, gameweek, deadline, now, onlyCup, defaultWillPlay } = input
  const deadlineAt = new Date(deadline.at)
  const minutes = Math.ceil((deadlineAt.getTime() - now.getTime()) / MINUTE_MS)
  const club = deadline.club ? ` (${deadline.club})` : ''
  return {
    title: `⏰ Ustaw skład ${onlyCup ? 'pucharowy ' : ''}na kolejkę ${gameweek.week}`,
    body:
      `Zostało ${minutes} min — skład zamyka się o ${formatTimeInLeagueZone(deadlineAt)}${club}.` +
      (defaultWillPlay ? ' Jeśli nic nie zmienisz, zagra żelazko.' : ''),
    url: `/leagues/${leagueId}/squad`,
    tag: `lineup_reminder:${gameweek.id}`,
  }
}

interface Gameweek {
  id: string
  league_id: string
  week: number
}

function unwrap<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message)
  return result.data as T
}

async function remindForGameweek(gameweek: Gameweek, subscribers: Set<string>, now: Date): Promise<void> {
  const squads = unwrap(await supabaseAdmin.from('squads').select('manager_id').eq('league_id', gameweek.league_id))
  const deadlineOf = await getLineupDeadlines(gameweek.id)
  const dueIds = squads
    .map((squad) => squad.manager_id as string)
    .filter((id) => subscribers.has(id) && isReminderDue(deadlineOf(id).at, now))
  if (dueIds.length === 0) return

  const [lineups, cupRounds, defaults, squadPlayers] = await Promise.all([
    supabaseAdmin.from('lineups').select('manager_id').eq('gameweek_id', gameweek.id).then(unwrap),
    supabaseAdmin.from('cup_gameweeks').select('id, cup_id').eq('league_gameweek_id', gameweek.id).then(unwrap),
    supabaseAdmin
      .from('default_lineups')
      .select('manager_id, player_ids, cup_week_player_ids')
      .eq('league_id', gameweek.league_id)
      .in('manager_id', dueIds)
      .then(unwrap),
    supabaseAdmin
      .from('players')
      .select(SQUAD_PLAYER_COLUMNS)
      .eq('league_id', gameweek.league_id)
      .in('manager_id', dueIds)
      .then(unwrap),
  ])
  const cupRoundIds = cupRounds.map((round) => round.id)
  const [cupMatches, cupLineups, cupDefaults] = await Promise.all([
    supabaseAdmin
      .from('cup_matches')
      .select('home_manager_id, away_manager_id')
      .in('cup_gameweek_id', cupRoundIds)
      .then(unwrap),
    supabaseAdmin.from('cup_lineups').select('manager_id').in('cup_gameweek_id', cupRoundIds).then(unwrap),
    supabaseAdmin
      .from('default_cup_lineups')
      .select('manager_id, player_ids')
      .in('cup_id', cupRounds.map((round) => round.cup_id))
      .in('manager_id', dueIds)
      .then(unwrap),
  ])

  const hasLineup = new Set(lineups.map((row) => row.manager_id))
  const hasCupLineup = new Set(cupLineups.map((row) => row.manager_id))
  const playsCup = new Set(cupMatches.flatMap((match) => [match.home_manager_id, match.away_manager_id]))
  const squadOf = groupPlayersByManager(squadPlayers as unknown as PlayerRow[])

  await Promise.all(
    dueIds.map(async (managerId) => {
      const missesLeague = !hasLineup.has(managerId)
      const missesCup = playsCup.has(managerId) && !hasCupLineup.has(managerId)
      if (!missesLeague && !missesCup) return

      // The same choice and check as applyDefaultLineupsForGameweek makes.
      const ownDefault = defaults.find((row) => row.manager_id === managerId)
      const cupDefault = cupDefaults.find((row) => row.manager_id === managerId)
      const isUsable = (playerIds: string[] | undefined, requireExactlyThree: boolean) =>
        evaluateDefaultLineup(playerIds, squadOf.get(managerId) ?? [], { requireExactlyThree }).isValid
      const leagueDefaultPlays = isUsable(
        playsCup.has(managerId) ? ownDefault?.cup_week_player_ids : ownDefault?.player_ids,
        true
      )
      const cupDefaultPlays = isUsable(cupDefault?.player_ids, false)

      const payload = buildReminder({
        leagueId: gameweek.league_id,
        gameweek,
        deadline: deadlineOf(managerId),
        now,
        onlyCup: !missesLeague,
        defaultWillPlay: (!missesLeague || leagueDefaultPlays) && (!missesCup || cupDefaultPlays),
      })
      await sendPushToUser(managerId, payload, { kind: 'lineup_reminder', refKey: gameweek.id })
    })
  )
}

/** Sends every reminder that is due and has not been sent yet. */
export async function sendDueLineupReminders(now: Date): Promise<void> {
  // No deadline is earlier than start_date or later than lock_date.
  const gameweeks = unwrap(
    await supabaseAdmin
      .from('gameweeks')
      .select('id, league_id, week, leagues!inner(is_active)')
      .eq('is_completed', false)
      .eq('leagues.is_active', true)
      .lte('start_date', new Date(now.getTime() + REMIND_BEFORE_MS).toISOString())
      .gt('lock_date', now.toISOString())
  )
  if (gameweeks.length === 0) return
  const subscribers = await loadSubscribedUserIds()
  if (subscribers.size === 0) return

  for (const gameweek of gameweeks) {
    try {
      await remindForGameweek(gameweek, subscribers, now)
    } catch (cause) {
      console.error(`lineup reminders: gameweek ${gameweek.id} failed`, cause)
    }
  }
}
