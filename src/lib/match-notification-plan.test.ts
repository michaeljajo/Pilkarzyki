import { describe, expect, it } from 'vitest'
import {
  findChangedPlayers,
  findNewGoals,
  isFinished,
  planGoalNotifications,
  planResultNotifications,
  type NotifiableFixture,
  type PlayerGoals,
} from './match-notification-plan'

const GAMEWEEK = { id: 'gw', week: 15 }
const players = new Map([
  ['kean', { name: 'Moise Kean', club: 'Como' }],
  ['palmer', { name: 'Cole Palmer', club: 'Chelsea' }],
  ['ishak', { name: 'Mikael Ishak', club: 'Lech Poznan' }],
])

function makeFixture(overrides: Partial<NotifiableFixture> = {}): NotifiableFixture {
  const home = { managerId: 'anna', name: 'Orły', playerIds: ['kean'] }
  const away = { managerId: 'bartek', name: 'Sokoły', playerIds: ['palmer'] }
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

const tally = (playerId: string, goals: number, ownGoals = 0): PlayerGoals => ({ playerId, goals, ownGoals })
const state = (...rows: PlayerGoals[]) => new Map(rows.map((row) => [row.playerId, row]))

describe('findNewGoals', () => {
  it('numbers each extra goal', () => {
    expect(findNewGoals([tally('kean', 3)], state(tally('kean', 1)))).toEqual([
      { playerId: 'kean', ownGoal: false, number: 2 },
      { playerId: 'kean', ownGoal: false, number: 3 },
    ])
  })

  it('counts own goals separately', () => {
    expect(findNewGoals([tally('kean', 1, 1)], state(tally('kean', 1)))).toEqual([
      { playerId: 'kean', ownGoal: true, number: 1 },
    ])
  })

  it('is silent about a correction downwards', () => {
    expect(findNewGoals([tally('kean', 1)], state(tally('kean', 2)))).toEqual([])
  })

  it('finds nothing when nothing changed', () => {
    expect(findNewGoals([tally('kean', 1, 1)], state(tally('kean', 1, 1)))).toEqual([])
  })
})

describe('findChangedPlayers', () => {
  it('includes corrections and deleted results, not unchanged players', () => {
    const before = state(tally('kean', 2), tally('palmer', 1), tally('ishak', 1))
    expect(findChangedPlayers([tally('kean', 1), tally('palmer', 1)], before)).toEqual([
      tally('kean', 1),
      tally('ishak', 0),
    ])
  })
})

describe('planGoalNotifications', () => {
  const goal = { playerId: 'kean', ownGoal: false, number: 1 }
  const plan = (goals: Parameters<typeof planGoalNotifications>[1], fixtures: NotifiableFixture[]) =>
    planGoalNotifications(GAMEWEEK.id, goals, fixtures, players)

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
      ['bartek', '⚽ Gol dla Ciebie! Samobój: Moise Kean'],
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
      away: { managerId: 'bartek', name: 'Sokoły', playerIds: null },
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
    planResultNotifications(GAMEWEEK, [fixture]).map(({ payload }) => payload.body)

  it('words the result for each manager', () => {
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
    expect(planResultNotifications(GAMEWEEK, [makeFixture()]).map(({ key }) => key)).toEqual([
      { kind: 'results', refKey: 'gw:league-1' },
      { kind: 'results', refKey: 'gw:league-1' },
    ])
  })
})
