import { supabaseAdmin } from '@/lib/supabase'
import { loadClubKickoffs } from '@/lib/club-kickoffs'
import { formatInLeagueZone } from '@/utils/gameweek-schedule'

/**
 * When a manager's lineup freezes.
 *
 * The first match of any club he owns a player from ends his time to choose,
 * whether or not that player is in the lineup: otherwise he could watch the
 * match and then bring the scorer in. The gameweek's own lock_date stays the
 * latest possible moment. Admins are not bound by either.
 */
export interface LineupDeadline {
  /** ISO timestamp. */
  at: string
  /** The club whose match sets the deadline; null when it is the lock_date. */
  club: string | null
}

export function resolveDeadline(
  lockDate: string,
  ownedClubs: Array<string | null>,
  kickoffs: Map<string, string>
): LineupDeadline {
  let deadline: LineupDeadline = { at: lockDate, club: null }
  for (const club of ownedClubs) {
    const kickoff = club && kickoffs.get(club)
    if (kickoff && new Date(kickoff) < new Date(deadline.at)) deadline = { at: kickoff, club }
  }
  return deadline
}

async function loadKickoffsOrNone(gameweekId: string): Promise<Map<string, string>> {
  try {
    const { data, error } = await supabaseAdmin
      .from('gameweeks')
      .select('id, start_date, end_date, kickoffs_checked_at, league_start_dates')
      .eq('id', gameweekId)
      .single()
    if (error) throw new Error(error.message)
    return await loadClubKickoffs(data)
  } catch (error) {
    // Without kick-off times everybody falls back to the gameweek's own lock.
    console.error('lineup deadline: kick-off times unavailable', error)
    return new Map()
  }
}

/** Deadlines for a gameweek, looked up by manager id. */
export async function getLineupDeadlines(
  gameweekId: string,
  onlyManagerId?: string
): Promise<(managerId: string) => LineupDeadline> {
  const { data: gameweek, error } = await supabaseAdmin
    .from('gameweeks')
    .select('league_id, lock_date')
    .eq('id', gameweekId)
    .single()
  if (error) throw new Error(error.message)

  let query = supabaseAdmin
    .from('players')
    .select('manager_id, club')
    .eq('league_id', gameweek.league_id)
    .not('manager_id', 'is', null)
  if (onlyManagerId) query = query.eq('manager_id', onlyManagerId)

  const [{ data: players, error: playersError }, kickoffs] = await Promise.all([
    query,
    loadKickoffsOrNone(gameweekId),
  ])
  if (playersError) throw new Error(playersError.message)

  return (managerId) =>
    resolveDeadline(
      gameweek.lock_date,
      players.filter((player) => player.manager_id === managerId).map((player) => player.club),
      kickoffs
    )
}

export async function getLineupDeadline(gameweekId: string, managerId: string): Promise<LineupDeadline> {
  return (await getLineupDeadlines(gameweekId, managerId))(managerId)
}

export function isPastDeadline(deadline: LineupDeadline): boolean {
  return new Date() >= new Date(deadline.at)
}

export function deadlinePassedMessage({ at, club }: LineupDeadline): string {
  const when = formatInLeagueZone(new Date(at))
  return club
    ? `Termin minął: ${club} rozpoczął mecz ${when}. Skład jest zablokowany.`
    : `Termin minął ${when}. Skład jest zablokowany.`
}
