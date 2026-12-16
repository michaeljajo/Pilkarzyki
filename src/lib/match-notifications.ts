import { after } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { loadNextMatches } from '@/lib/club-kickoffs'
import { loadSubscribedUserIds, sendPushToUser } from '@/lib/push'
import {
  findChangedPlayers,
  findNewGoals,
  isFinished,
  planGoalNotifications,
  planResultNotifications,
  type NotifiableFixture,
  type PlannedNotification,
  type PlayerGoals,
} from '@/lib/match-notification-plan'
import { getTeamOrManagerName } from '@/utils/team-name-resolver'

/**
 * Tells managers about goals in their matches, and about each match once its
 * last player has finished. Call `notifyAfterResponse` wherever results have
 * been written and scores recalculated, or a gameweek has been closed.
 */

/** After this long a result is old news, and an admin's correction to it as well. */
const RESULT_IS_NEWS_MS = 12 * 60 * 60 * 1000

interface Gameweek {
  id: string
  league_id: string
  week: number
  lock_date: string
  end_date: string
  is_completed: boolean
}

interface LineupRow {
  manager_id: string
  player_ids: string[] | null
}

function unwrap<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message)
  return result.data as T
}

const byManager = (rows: LineupRow[]) => new Map(rows.map((row) => [row.manager_id, row.player_ids]))

/** Team names by manager. Never the e-mail address, which rivals should not see. */
async function loadTeamNames(leagueId: string, managerIds: string[]): Promise<(managerId: string) => string> {
  const [users, squads] = await Promise.all([
    supabaseAdmin.from('users').select('id, first_name, last_name').in('id', managerIds).then(unwrap),
    supabaseAdmin.from('squads').select('manager_id, team_name').eq('league_id', leagueId).then(unwrap),
  ])
  return (managerId) =>
    getTeamOrManagerName({
      manager: users.find((user) => user.id === managerId) ?? {},
      squad: squads.find((squad) => squad.manager_id === managerId),
      fallbackName: 'Rywal',
    })
}

/** The gameweek's league and cup matches with the scores as they stand. */
async function loadFixtures(gameweek: Gameweek): Promise<NotifiableFixture[]> {
  const [matches, lineups, cupRounds] = await Promise.all([
    supabaseAdmin
      .from('matches')
      .select('id, home_manager_id, away_manager_id, home_score, away_score')
      .eq('gameweek_id', gameweek.id)
      .then(unwrap),
    supabaseAdmin.from('lineups').select('manager_id, player_ids').eq('gameweek_id', gameweek.id).then(unwrap),
    supabaseAdmin.from('cup_gameweeks').select('id, stage, leg').eq('league_gameweek_id', gameweek.id).then(unwrap),
  ])
  const cups = await Promise.all(
    cupRounds.map(async (round) => {
      const [cupMatches, cupLineups, extraTime] = await Promise.all([
        supabaseAdmin
          .from('cup_matches')
          .select(
            'id, home_manager_id, away_manager_id, home_score, away_score, home_et_score, away_et_score, home_aggregate_score, away_aggregate_score'
          )
          .eq('cup_gameweek_id', round.id)
          .not('home_manager_id', 'is', null)
          .not('away_manager_id', 'is', null)
          .then(unwrap),
        supabaseAdmin.from('cup_lineups').select('manager_id, player_ids').eq('cup_gameweek_id', round.id).then(unwrap),
        supabaseAdmin.from('cup_et_lineups').select('manager_id, player_ids').eq('cup_gameweek_id', round.id).then(unwrap),
      ])
      return { round, cupMatches, lineups: byManager(cupLineups), extraTime: byManager(extraTime) }
    })
  )

  const managerIds = [...matches, ...cups.flatMap((cup) => cup.cupMatches)].flatMap((match) => [
    match.home_manager_id as string,
    match.away_manager_id as string,
  ])
  const nameOf = await loadTeamNames(gameweek.league_id, [...new Set(managerIds)])
  const resultsPage = (competition: 'league' | 'cup') =>
    `/leagues/${gameweek.league_id}/${competition}/results?kolejka=${gameweek.week}`
  const pair = (home: number | null, away: number | null) =>
    home === null || away === null ? null : { home, away }

  const leagueLineups = byManager(lineups)
  const leagueFixtures = matches.map((match): NotifiableFixture => {
    const side = (managerId: string) => ({
      managerId,
      name: nameOf(managerId),
      playerIds: leagueLineups.get(managerId) ?? null,
    })
    const home = side(match.home_manager_id)
    const away = side(match.away_manager_id)
    return {
      id: match.id,
      competition: 'league',
      home,
      away,
      score: pair(match.home_score, match.away_score),
      aggregate: null,
      decidingPlayerIds: [...(home.playerIds ?? []), ...(away.playerIds ?? [])],
      url: resultsPage('league'),
    }
  })

  const cupFixtures = cups.flatMap(({ round, cupMatches, lineups, extraTime }) =>
    cupMatches.map((match): NotifiableFixture => {
      const isSecondLeg = round.stage !== 'group_stage' && round.leg === 2
      const isDecider = isSecondLeg || round.stage === 'final'
      const aggregate = isSecondLeg ? pair(match.home_aggregate_score, match.away_aggregate_score) : null
      const score = pair(match.home_score, match.away_score)

      // Extra time is played by a separate lineup, and only counts when the tie
      // is level without it. recalculateGameweek fills the ET scores once it does.
      const total = aggregate ?? score
      const isLevelWithoutExtraTime =
        isDecider &&
        total !== null &&
        total.home - (match.home_et_score ?? 0) === total.away - (match.away_et_score ?? 0)
      const extraTimeCounts = match.home_et_score !== null
      const extraTimeOf = (managerId: string) => extraTime.get(managerId) ?? []

      const side = (managerId: string) => {
        const lineup = lineups.get(managerId) ?? null
        return {
          managerId,
          name: nameOf(managerId),
          playerIds: extraTimeCounts ? [...(lineup ?? []), ...extraTimeOf(managerId)] : lineup,
        }
      }
      const managers = [match.home_manager_id, match.away_manager_id]
      return {
        id: match.id,
        competition: 'cup',
        home: side(match.home_manager_id),
        away: side(match.away_manager_id),
        score,
        aggregate,
        decidingPlayerIds: managers.flatMap((managerId) => [
          ...(lineups.get(managerId) ?? []),
          ...(isLevelWithoutExtraTime ? extraTimeOf(managerId) : []),
        ]),
        url: resultsPage('cup'),
      }
    })
  )
  return [...leagueFixtures, ...cupFixtures]
}

async function loadPlayers(playerIds: string[]) {
  const rows = unwrap(await supabaseAdmin.from('players').select('id, name, surname, club').in('id', playerIds))
  return new Map(
    rows.map((row) => [row.id as string, { name: `${row.name} ${row.surname}`.trim(), club: row.club as string | null }])
  )
}

const sendAll = (notifications: PlannedNotification[]) =>
  Promise.all(notifications.map(({ userId, payload, key }) => sendPushToUser(userId, payload, key)))

async function announceGoals(
  gameweek: Gameweek,
  fixtures: NotifiableFixture[],
  players: Awaited<ReturnType<typeof loadPlayers>>,
  subscribers: Set<string>,
  current: PlayerGoals[]
) {
  const notified = new Map(
    unwrap(
      await supabaseAdmin
        .from('goal_notification_state')
        .select('player_id, goals_notified, own_goals_notified')
        .eq('gameweek_id', gameweek.id)
    ).map((row) => [
      row.player_id as string,
      { playerId: row.player_id, goals: row.goals_notified, ownGoals: row.own_goals_notified } as PlayerGoals,
    ])
  )
  const changed = findChangedPlayers(current, notified)
  if (changed.length === 0) return

  // Goals changed in a gameweek that is over are corrections.
  if (!gameweek.is_completed) {
    const planned = planGoalNotifications(gameweek.id, findNewGoals(current, notified), fixtures, players)
    await sendAll(planned.filter(({ userId }) => subscribers.has(userId)))
  }

  const { error } = await supabaseAdmin.from('goal_notification_state').upsert(
    changed.map(({ playerId, goals, ownGoals }) => ({
      gameweek_id: gameweek.id,
      player_id: playerId,
      goals_notified: goals,
      own_goals_notified: ownGoals,
    }))
  )
  if (error) throw new Error(error.message)
}

async function announceResults(
  gameweek: Gameweek,
  fixtures: NotifiableFixture[],
  players: Awaited<ReturnType<typeof loadPlayers>>,
  subscribers: Set<string>,
  played: Set<string>
) {
  const now = Date.now()
  if (now > new Date(gameweek.end_date).getTime() + RESULT_IS_NEWS_MS) return

  const matchOf = await loadNextMatches(gameweek.id)
  const hasPlayed = (playerId: string) => played.has(playerId)
  // Null is "his club does not play"; undefined is "not known", so keep waiting.
  const hasNoMatch = (playerId: string) => matchOf(players.get(playerId)?.club) === null
  const state = { isLocked: now >= new Date(gameweek.lock_date).getTime(), isCompleted: gameweek.is_completed }
  const finished = fixtures.filter((fixture) => isFinished(fixture, state, hasPlayed, hasNoMatch))
  const planned = planResultNotifications(gameweek, finished).filter(({ userId }) => subscribers.has(userId))
  if (planned.length === 0) return

  // Asked every minute until the gameweek ends, so skip what was sent long ago.
  const sent = new Set(
    unwrap(
      await supabaseAdmin
        .from('notification_log')
        .select('user_id, ref_key')
        .eq('kind', 'results')
        .in('ref_key', [...new Set(planned.map(({ key }) => key.refKey))])
    ).map((row) => `${row.user_id} ${row.ref_key}`)
  )
  await sendAll(planned.filter(({ userId, key }) => !sent.has(`${userId} ${key.refKey}`)))
}

/** Never throws. */
export async function notifyMatchEvents(gameweekId: string): Promise<void> {
  try {
    const gameweek: Gameweek = unwrap(
      await supabaseAdmin
        .from('gameweeks')
        .select('id, league_id, week, lock_date, end_date, is_completed')
        .eq('id', gameweekId)
        .single()
    )
    const [fixtures, subscribers, results] = await Promise.all([
      loadFixtures(gameweek),
      loadSubscribedUserIds(),
      supabaseAdmin
        .from('results')
        .select('player_id, goals, own_goals, has_played')
        .eq('gameweek_id', gameweekId)
        .then(unwrap),
    ])
    const players = await loadPlayers([
      ...new Set(
        fixtures.flatMap((fixture) => [
          ...(fixture.home.playerIds ?? []),
          ...(fixture.away.playerIds ?? []),
          ...fixture.decidingPlayerIds,
        ])
      ),
    ])
    const goals = results.map((row) => ({
      playerId: row.player_id as string,
      goals: (row.goals ?? 0) as number,
      ownGoals: (row.own_goals ?? 0) as number,
    }))
    const played = new Set(results.filter((row) => row.has_played).map((row) => row.player_id as string))

    // Goals first, so the last goal of a match arrives before its result.
    await announceGoals(gameweek, fixtures, players, subscribers, goals)
    await announceResults(gameweek, fixtures, players, subscribers, played)
  } catch (cause) {
    console.error(`notifications: gameweek ${gameweekId} failed`, cause)
  }
}

/**
 * Sends once the response is out, so notifications can neither delay nor fail
 * whatever saved the results.
 */
export function notifyAfterResponse(gameweekId: string): void {
  try {
    after(() => notifyMatchEvents(gameweekId))
  } catch (cause) {
    console.error(`notifications: gameweek ${gameweekId} not scheduled`, cause)
  }
}

/**
 * Results of gameweeks closed overnight, whose matches were not finished before
 * that because a player's result was missing.
 */
export async function notifyRecentlyClosedGameweeks(): Promise<number> {
  const now = Date.now()
  const gameweeks = unwrap(
    await supabaseAdmin
      .from('gameweeks')
      .select('id, leagues!inner(is_active)')
      .eq('is_completed', true)
      .eq('leagues.is_active', true)
      .lte('end_date', new Date(now).toISOString())
      .gte('end_date', new Date(now - RESULT_IS_NEWS_MS).toISOString())
  )
  for (const { id } of gameweeks) await notifyMatchEvents(id)
  return gameweeks.length
}
