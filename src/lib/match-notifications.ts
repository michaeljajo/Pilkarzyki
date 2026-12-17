import { after } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { loadNextMatches } from '@/lib/club-kickoffs'
import { loadSubscribedUserIds, sendPushToUser, type NotificationKind } from '@/lib/push'
import {
  isFinished,
  keepReceived,
  planGoalNotifications,
  planResultNotifications,
  receiptOf,
  trackGoals,
  type GoalTally,
  type NotifiableFixture,
  type PlannedNotification,
  type PlayerGoals,
  type PlayerGoalState,
} from '@/lib/match-notification-plan'
import { getTeamOrManagerName } from '@/utils/team-name-resolver'

/**
 * Tells managers about goals in their matches, about announced goals that are
 * taken away, and about each match once its last player has finished. Call
 * `notifyAfterResponse` wherever results have been written and scores
 * recalculated, or a gameweek has been closed.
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
      extraTimePlayerIds: [],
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
          extraTimePlayerIds: extraTimeOf(managerId),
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

/** Receipts of the notifications of this kind that users already have. */
async function loadReceipts(kind: NotificationKind, planned: PlannedNotification[]): Promise<Set<string>> {
  if (planned.length === 0) return new Set()
  const rows = unwrap(
    await supabaseAdmin
      .from('notification_log')
      .select('user_id, ref_key')
      .eq('kind', kind)
      .in('ref_key', [...new Set(planned.map(({ key }) => key.refKey))])
  )
  return new Set(rows.map((row) => receiptOf(row.user_id, row.ref_key)))
}

async function loadGoalState(gameweekId: string): Promise<Map<string, PlayerGoalState>> {
  const rows = unwrap(
    await supabaseAdmin
      .from('goal_notification_state')
      .select(
        'player_id, goals_counter, goals_standing, goals_dropped_to, goals_dropped_at, own_goals_counter, own_goals_standing, own_goals_dropped_to, own_goals_dropped_at'
      )
      .eq('gameweek_id', gameweekId)
  )
  const tally = (
    counter: number,
    standing: number[],
    droppedTo: number | null,
    droppedAt: string | null
  ): GoalTally => ({
    counter,
    standing,
    drop: droppedTo === null || droppedAt === null ? null : { to: droppedTo, since: new Date(droppedAt) },
  })
  return new Map(
    rows.map((row) => [
      row.player_id as string,
      {
        playerId: row.player_id,
        goals: tally(row.goals_counter, row.goals_standing, row.goals_dropped_to, row.goals_dropped_at),
        ownGoals: tally(
          row.own_goals_counter,
          row.own_goals_standing,
          row.own_goals_dropped_to,
          row.own_goals_dropped_at
        ),
      },
    ])
  )
}

async function saveGoalState(gameweekId: string, states: PlayerGoalState[]): Promise<void> {
  const { error } = await supabaseAdmin.from('goal_notification_state').upsert(
    states.map(({ playerId, goals, ownGoals }) => ({
      gameweek_id: gameweekId,
      player_id: playerId,
      goals_counter: goals.counter,
      goals_standing: goals.standing,
      goals_dropped_to: goals.drop?.to ?? null,
      goals_dropped_at: goals.drop?.since.toISOString() ?? null,
      own_goals_counter: ownGoals.counter,
      own_goals_standing: ownGoals.standing,
      own_goals_dropped_to: ownGoals.drop?.to ?? null,
      own_goals_dropped_at: ownGoals.drop?.since.toISOString() ?? null,
    }))
  )
  if (error) throw new Error(error.message)
}

async function announceGoals(
  gameweek: Gameweek,
  fixtures: NotifiableFixture[],
  players: Awaited<ReturnType<typeof loadPlayers>>,
  subscribers: Set<string>,
  current: PlayerGoals[],
  stored: Map<string, PlayerGoalState>
) {
  const { scored, removed, changed } = trackGoals(current, stored, new Date(), gameweek.is_completed)
  if (changed.length === 0) return

  const plan = (kind: 'goal' | 'goal_removed', goals: typeof scored) =>
    planGoalNotifications(kind, gameweek.id, goals, fixtures, players).filter(({ userId }) => subscribers.has(userId))

  // One after the other: a goal given to another player arrives before it is taken from the first.
  await sendAll(plan('goal', scored))
  const removals = plan('goal_removed', removed)
  await sendAll(keepReceived(removals, await loadReceipts('goal', removals)))

  // Last, so that a run cut short is repeated. What it did send is not sent again.
  await saveGoalState(gameweek.id, changed)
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
  const planned = planResultNotifications(gameweek.id, finished).filter(({ userId }) => subscribers.has(userId))

  // Asked every minute until the gameweek ends, so skip what was sent long ago.
  const sent = await loadReceipts('results', planned)
  await sendAll(planned.filter(({ userId, key }) => !sent.has(receiptOf(userId, key.refKey))))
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
    // Before the results: were it read after them, a run overlapping this one
    // could take a goal off the state that these results still contain, and
    // the goal would be announced as a new one.
    const goalState = await loadGoalState(gameweekId)
    const [fixtures, subscribers, results] = await Promise.all([
      loadFixtures(gameweek),
      loadSubscribedUserIds(),
      supabaseAdmin
        .from('results')
        .select('player_id, goals, own_goals, has_played, is_automatic')
        .eq('gameweek_id', gameweekId)
        .then(unwrap),
    ])
    const players = await loadPlayers([
      ...new Set(
        fixtures.flatMap((fixture) => [
          ...(fixture.home.playerIds ?? []),
          ...(fixture.away.playerIds ?? []),
          ...fixture.home.extraTimePlayerIds,
          ...fixture.away.extraTimePlayerIds,
          ...fixture.decidingPlayerIds,
        ])
      ),
    ])
    const goals = results.map((row): PlayerGoals => ({
      playerId: row.player_id as string,
      goals: (row.goals ?? 0) as number,
      ownGoals: (row.own_goals ?? 0) as number,
      isAutomatic: row.is_automatic,
    }))
    const played = new Set(results.filter((row) => row.has_played).map((row) => row.player_id as string))

    // Goals first, so the last goal of a match arrives before its result.
    await announceGoals(gameweek, fixtures, players, subscribers, goals, goalState)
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
