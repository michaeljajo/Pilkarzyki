import { describe, expect, it } from 'vitest'
import {
  isFinished,
  keepReceived,
  planGoalNotifications,
  planResultNotifications,
  receiptOf,
  trackGoals,
  type NotifiableFixture,
  type PlannedNotification,
  type PlayerGoals,
  type PlayerGoalState,
} from './match-notification-plan'

const GAMEWEEK_ID = 'gw'
const players = new Map([
  ['kean', { name: 'Moise Kean', club: 'Como' }],
  ['palmer', { name: 'Cole Palmer', club: 'Chelsea' }],
  ['ishak', { name: 'Mikael Ishak', club: 'Lech Poznan' }],
])

function makeFixture(overrides: Partial<NotifiableFixture> = {}): NotifiableFixture {
  const home = { managerId: 'anna', name: 'Orły', playerIds: ['kean'], extraTimePlayerIds: [] }
  const away = { managerId: 'bartek', name: 'Sokoły', playerIds: ['palmer'], extraTimePlayerIds: [] }
  return {
    id: 'league-1',
    competition: 'league',
    home,
    away,
    score: { home: 2, away: 1 },
    aggregate: null,
    decidingPlayerIds: ['kean', 'palmer'],
    url: '/leagues/l/league/results?kolejka=15',
    ...overrides,
  }
}

/** From the feeds unless said otherwise. */
const result = (playerId: string, goals: number, ownGoals = 0, isAutomatic = true): PlayerGoals => ({
  playerId,
  goals,
  ownGoals,
  isAutomatic,
})
const byAdmin = (playerId: string, goals: number, ownGoals = 0) => result(playerId, goals, ownGoals, false)

/** One gameweek, run by run, with the state and the log that the database keeps. */
function makeGameweek(fixtures: NotifiableFixture[] = [makeFixture()]) {
  const state = new Map<string, PlayerGoalState>()
  const log = { goal: new Set<string>(), goal_removed: new Set<string>() }

  return {
    state,
    /** Returns what is sent, as "who: title", in order. */
    run(
      minute: number,
      results: PlayerGoals[],
      { subscribers = ['anna', 'bartek'], isCompleted = false } = {}
    ): string[] {
      const now = new Date(Date.UTC(2026, 11, 19, 15, 0, minute * 60))
      const { scored, removed, changed } = trackGoals(results, state, now, isCompleted)
      const send = (kind: 'goal' | 'goal_removed', planned: PlannedNotification[]) =>
        planned.flatMap(({ userId, payload, key }) => {
          const receipt = receiptOf(userId, key.refKey)
          if (!subscribers.includes(userId) || log[kind].has(receipt)) return []
          log[kind].add(receipt)
          return [`${userId}: ${payload.title}`]
        })
      const goals = send('goal', planGoalNotifications('goal', GAMEWEEK_ID, scored, fixtures, players))
      const removals = planGoalNotifications('goal_removed', GAMEWEEK_ID, removed, fixtures, players)
      const sent = [...goals, ...send('goal_removed', keepReceived(removals, log.goal))]
      for (const player of changed) state.set(player.playerId, player)
      return sent
    },
  }
}

const KEAN_SCORES = ['anna: ⚽ Gol! Moise Kean (Como)', 'bartek: ⚽ Gol rywala: Moise Kean']
const KEAN_LOSES_GOAL = ['anna: ❌ Gol cofnięty: Moise Kean (Como)', 'bartek: ❌ Gol rywala cofnięty: Moise Kean']

describe('goals over a gameweek', () => {
  it('announces each goal once', () => {
    const { run } = makeGameweek()
    expect(run(0, [result('kean', 1)])).toEqual(KEAN_SCORES)
    expect(run(1, [result('kean', 1)])).toEqual([])
    expect(run(2, [result('kean', 3)])).toEqual([...KEAN_SCORES, ...KEAN_SCORES])
  })

  it('announces a goal, its removal and the next goal', () => {
    const { run, state } = makeGameweek()
    expect(run(0, [result('kean', 1)])).toEqual(KEAN_SCORES)
    expect(run(1, [result('kean', 0)])).toEqual([])
    expect(run(4, [result('kean', 0)])).toEqual(KEAN_LOSES_GOAL)
    expect(run(5, [result('kean', 1)])).toEqual(KEAN_SCORES)
    expect(state.get('kean')?.goals).toEqual({ counter: 2, standing: [2], drop: null })
  })

  it('can take away the second goal as well', () => {
    const { run } = makeGameweek()
    run(0, [byAdmin('kean', 1)])
    run(1, [byAdmin('kean', 0)])
    run(2, [byAdmin('kean', 1)])
    expect(run(3, [byAdmin('kean', 0)])).toEqual(KEAN_LOSES_GOAL)
  })

  it('tells only those who were told of the goal', () => {
    const { run } = makeGameweek()
    run(0, [result('kean', 1)], { subscribers: ['bartek'] })
    run(1, [result('kean', 0)])
    expect(run(4, [result('kean', 0)])).toEqual(['bartek: ❌ Gol rywala cofnięty: Moise Kean'])
  })

  it('forgets a drop that comes back within three minutes', () => {
    const { run, state } = makeGameweek()
    run(0, [result('kean', 1)])
    expect(run(1, [result('kean', 0)])).toEqual([])
    expect(run(3, [result('kean', 1)])).toEqual([])
    expect(state.get('kean')?.goals).toEqual({ counter: 1, standing: [1], drop: null })
    // A later drop waits its own three minutes.
    expect(run(5, [result('kean', 0)])).toEqual([])
    expect(run(7.9, [result('kean', 0)])).toEqual([])
    expect(run(8, [result('kean', 0)])).toEqual(KEAN_LOSES_GOAL)
  })

  it('reports a lasting drop once', () => {
    const { run } = makeGameweek()
    run(0, [result('kean', 1)])
    const sent = [1, 2, 3, 4, 5, 6].map((minute) => run(minute, [result('kean', 0)]))
    expect(sent).toEqual([[], [], [], KEAN_LOSES_GOAL, [], []])
  })

  it('starts the wait again when the number falls further', () => {
    const { run, state } = makeGameweek()
    run(0, [result('kean', 3)])
    run(1, [result('kean', 2)])
    run(3, [result('kean', 1)])
    expect(run(4, [result('kean', 1)])).toEqual([])
    expect(run(6, [result('kean', 1)])).toEqual([...KEAN_LOSES_GOAL, ...KEAN_LOSES_GOAL])
    expect(state.get('kean')?.goals.standing).toEqual([1])
  })

  it('keeps waiting from the start when only some of the goals come back', () => {
    const { run, state } = makeGameweek()
    run(0, [result('kean', 3)])
    run(1, [result('kean', 1)])
    run(3, [result('kean', 2)])
    expect(run(4, [result('kean', 2)])).toEqual(KEAN_LOSES_GOAL)
    expect(state.get('kean')?.goals.standing).toEqual([1, 2])
  })

  it('acts on an admin correction at once', () => {
    const { run } = makeGameweek()
    run(0, [result('kean', 1)])
    expect(run(1, [byAdmin('kean', 0)])).toEqual(KEAN_LOSES_GOAL)
  })

  it('treats a deleted result as an admin correction', () => {
    const { run } = makeGameweek()
    run(0, [result('kean', 1)])
    expect(run(1, [])).toEqual(KEAN_LOSES_GOAL)
  })

  it('announces a goal given to another player before taking it from the first', () => {
    const palmerScores = ['anna: ⚽ Gol rywala: Cole Palmer', 'bartek: ⚽ Gol! Cole Palmer (Chelsea)']
    const corrected = makeGameweek()
    corrected.run(0, [result('kean', 1)])
    expect(corrected.run(1, [byAdmin('kean', 0), byAdmin('palmer', 1)])).toEqual([...palmerScores, ...KEAN_LOSES_GOAL])

    const automatic = makeGameweek()
    automatic.run(0, [result('kean', 1)])
    expect(automatic.run(1, [result('kean', 0), result('palmer', 1)])).toEqual(palmerScores)
    expect(automatic.run(4, [result('kean', 0), result('palmer', 1)])).toEqual(KEAN_LOSES_GOAL)
  })

  it('takes away an own goal without touching goals', () => {
    const { run, state } = makeGameweek()
    expect(run(0, [result('kean', 1, 1)])).toEqual([
      ...KEAN_SCORES,
      'anna: ⚽ Samobój: Moise Kean (Como)',
      'bartek: ⚽ Samobój rywala! Moise Kean',
    ])
    run(1, [result('kean', 1, 0)])
    expect(run(4, [result('kean', 1, 0)])).toEqual([
      'anna: ❌ Samobój cofnięty: Moise Kean (Como)',
      'bartek: ❌ Samobój rywala cofnięty: Moise Kean',
    ])
    expect(state.get('kean')?.goals.standing).toEqual([1])
  })

  it('handles the league and the cup match of a player separately', () => {
    const cup = makeFixture({
      id: 'cup-1',
      competition: 'cup',
      away: { managerId: 'celina', name: 'Wilki', playerIds: ['ishak'], extraTimePlayerIds: [] },
    })
    const { run } = makeGameweek([makeFixture(), cup])
    run(0, [result('kean', 1)], { subscribers: ['anna', 'celina'] })
    expect(run(1, [byAdmin('kean', 0)], { subscribers: ['anna', 'bartek', 'celina'] })).toEqual([
      'anna: ❌ Gol cofnięty: Moise Kean (Como)',
      'anna: ❌ Gol cofnięty: Moise Kean (Como)',
      'celina: ❌ Gol rywala cofnięty: Moise Kean',
    ])
  })

  it('only updates the state of a completed gameweek', () => {
    const { run, state } = makeGameweek()
    run(0, [result('kean', 1)])
    run(1, [result('kean', 0)])
    expect(run(2, [result('kean', 0), result('palmer', 1)], { isCompleted: true })).toEqual([])
    expect(state.get('kean')?.goals).toEqual({ counter: 1, standing: [], drop: null })
    expect(state.get('palmer')?.goals).toEqual({ counter: 1, standing: [1], drop: null })
  })
})

describe('trackGoals', () => {
  it('reports no change when there is none, also while a drop is waiting', () => {
    const now = new Date()
    const standing = { counter: 2, standing: [1, 2], drop: { to: 1, since: now } }
    const none = { counter: 0, standing: [], drop: null }
    const state = new Map([['kean', { playerId: 'kean', goals: standing, ownGoals: none }]])
    expect(trackGoals([result('kean', 1), result('palmer', 0)], state, now, false)).toEqual({
      scored: [],
      removed: [],
      changed: [],
    })
  })
})

describe('planGoalNotifications', () => {
  const goal = { playerId: 'kean', ownGoal: false, number: 1 }
  const plan = (goals: Parameters<typeof planGoalNotifications>[2], fixtures: NotifiableFixture[]) =>
    planGoalNotifications('goal', GAMEWEEK_ID, goals, fixtures, players)

  it('tells both managers, each with his own side first', () => {
    const planned = plan([goal], [makeFixture()])
    expect(planned.map(({ userId, payload }) => [userId, payload.title, payload.body])).toEqual([
      ['anna', '⚽ Gol! Moise Kean (Como)', 'Orły 2:1 Sokoły · Liga'],
      ['bartek', '⚽ Gol rywala: Moise Kean', 'Sokoły 1:2 Orły · Liga'],
    ])
    expect(planned.map(({ key }) => key.refKey)).toEqual(['gw:kean:league-1:1', 'gw:kean:league-1:1'])
  })

  it('credits an own goal to the rival and keeps its key apart from goals', () => {
    const planned = plan([{ ...goal, ownGoal: true }], [makeFixture()])
    expect(planned.map(({ userId, payload }) => [userId, payload.title])).toEqual([
      ['anna', '⚽ Samobój: Moise Kean (Como)'],
      ['bartek', '⚽ Samobój rywala! Moise Kean'],
    ])
    expect(planned[0].key.refKey).toBe('gw:kean:league-1:og1')
  })

  it('reports a player fielded in both league and cup once per match', () => {
    const cup = makeFixture({ id: 'cup-1', competition: 'cup', score: { home: 0, away: 0 } })
    const planned = plan([goal], [makeFixture(), cup])
    expect(planned.map(({ key }) => key.refKey)).toEqual([
      'gw:kean:league-1:1',
      'gw:kean:league-1:1',
      'gw:kean:cup-1:1',
      'gw:kean:cup-1:1',
    ])
    expect(planned[2].payload.body).toBe('Orły 0:0 Sokoły · Puchar')
  })

  it('words a removal with the score as it stands, beside the original notification', () => {
    const [removal] = planGoalNotifications('goal_removed', GAMEWEEK_ID, [goal], [makeFixture()], players)
    const [original] = plan([goal], [makeFixture()])
    expect(removal.payload).toEqual({
      title: '❌ Gol cofnięty: Moise Kean (Como)',
      body: 'Orły 2:1 Sokoły · Liga',
      url: original.payload.url,
      tag: 'goal_removed:gw:kean:league-1:1',
    })
    expect(removal.key).toEqual({ kind: 'goal_removed', refKey: original.key.refKey })
    expect(removal.payload.tag).not.toBe(original.payload.tag)
  })

  it('finds an extra-time player for a removal when extra time no longer counts', () => {
    const away = { managerId: 'bartek', name: 'Sokoły', playerIds: ['palmer'], extraTimePlayerIds: ['ishak'] }
    const cupTie = makeFixture({ competition: 'cup', away })
    const goals = [{ ...goal, playerId: 'ishak' }]
    expect(plan(goals, [cupTie])).toEqual([])
    expect(
      planGoalNotifications('goal_removed', GAMEWEEK_ID, goals, [cupTie], players).map(({ payload }) => payload.title)
    ).toEqual(['❌ Gol rywala cofnięty: Mikael Ishak', '❌ Gol cofnięty: Mikael Ishak (Lech Poznan)'])
  })

  it('says nothing about a player nobody fielded', () => {
    expect(plan([{ ...goal, playerId: 'ishak' }], [makeFixture()])).toEqual([])
  })
})

describe('isFinished', () => {
  const open = { isLocked: false, isCompleted: false }
  const locked = { isLocked: true, isCompleted: false }
  const check = (
    fixture: NotifiableFixture,
    gameweek: typeof open,
    played: string[],
    noMatch: string[] = []
  ) => isFinished(fixture, gameweek, (id) => played.includes(id), (id) => noMatch.includes(id))

  it('waits for the last player', () => {
    expect(check(makeFixture(), locked, ['kean'])).toBe(false)
    expect(check(makeFixture(), locked, ['kean', 'palmer'])).toBe(true)
  })

  it('does not wait for a player whose club has no match', () => {
    expect(check(makeFixture(), locked, ['kean'], ['palmer'])).toBe(true)
  })

  it('waits while the rival can still change his lineup', () => {
    expect(check(makeFixture(), open, ['kean'], ['palmer'])).toBe(false)
    const noRivalLineup = makeFixture({
      away: { managerId: 'bartek', name: 'Sokoły', playerIds: null, extraTimePlayerIds: [] },
      decidingPlayerIds: ['kean'],
    })
    expect(check(noRivalLineup, open, ['kean'])).toBe(false)
    expect(check(noRivalLineup, locked, ['kean'])).toBe(true)
  })

  it('can finish before the gameweek locks once both sides have played', () => {
    expect(check(makeFixture(), open, ['kean', 'palmer'])).toBe(true)
  })

  it('waits for extra-time players when they can decide the tie', () => {
    const cupTie = makeFixture({ decidingPlayerIds: ['kean', 'palmer', 'ishak'] })
    expect(check(cupTie, locked, ['kean', 'palmer'])).toBe(false)
  })

  it('is over when the gameweek is closed, unless no result was ever entered', () => {
    const closed = { isLocked: true, isCompleted: true }
    expect(check(makeFixture(), closed, [])).toBe(true)
    expect(check(makeFixture({ score: null }), closed, [])).toBe(false)
  })
})

describe('planResultNotifications', () => {
  const bodies = (fixture: NotifiableFixture) =>
    planResultNotifications(GAMEWEEK_ID, [fixture]).map(({ payload }) => payload.body)

  it('words the result for each manager', () => {
    expect(planResultNotifications(GAMEWEEK_ID, [makeFixture()])[0].payload.title).toBe('🏁 Koniec meczu')
    expect(bodies(makeFixture())).toEqual(['Wygrałeś 2:1 z Sokoły · Liga', 'Przegrałeś 1:2 z Orły · Liga'])
    expect(bodies(makeFixture({ score: { home: 2, away: 2 } }))).toEqual([
      'Remis 2:2 z Sokoły · Liga',
      'Remis 2:2 z Orły · Liga',
    ])
  })

  it('adds both legs of a cup tie', () => {
    expect(bodies(makeFixture({ competition: 'cup', aggregate: { home: 3, away: 4 } }))).toEqual([
      'Wygrałeś 2:1 z Sokoły · Puchar, dwumecz 3:4',
      'Przegrałeś 1:2 z Orły · Puchar, dwumecz 4:3',
    ])
  })

  it('is sent once per match', () => {
    expect(planResultNotifications(GAMEWEEK_ID, [makeFixture()]).map(({ key }) => key)).toEqual([
      { kind: 'results', refKey: 'gw:league-1' },
      { kind: 'results', refKey: 'gw:league-1' },
    ])
  })
})
