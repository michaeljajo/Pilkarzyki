import type { NotificationKey, PushPayload } from '@/lib/push'

/** Decides who is told what about goals and finished matches. Pure, so it can be tested. */

export interface PlayerGoals {
  playerId: string
  goals: number
  ownGoals: number
}

export interface FixtureSide {
  managerId: string
  name: string
  /** Players whose goals count. Null: the manager has no lineup. */
  playerIds: string[] | null
}

export interface NotifiableFixture {
  id: string
  competition: 'league' | 'cup'
  home: FixtureSide
  away: FixtureSide
  /** Null until any result has been entered. */
  score: { home: number; away: number } | null
  /** Both legs together, on the second leg of a cup tie. */
  aggregate: { home: number; away: number } | null
  /** Everyone whose match can still change the outcome. */
  decidingPlayerIds: string[]
  /** The gameweek's results page for this competition. */
  url: string
}

export interface PlannedNotification {
  userId: string
  payload: PushPayload
  key: NotificationKey
}

export interface NewGoal {
  playerId: string
  ownGoal: boolean
  /** 1 for the player's first goal of the gameweek, and so on. */
  number: number
}

const COMPETITION_LABEL = { league: 'Liga', cup: 'Puchar' } as const

/** Goals that were not there last time. A correction downwards yields nothing. */
export function findNewGoals(current: PlayerGoals[], notified: Map<string, PlayerGoals>): NewGoal[] {
  const countUp = (playerId: string, ownGoal: boolean, from: number, to: number): NewGoal[] =>
    Array.from({ length: Math.max(0, to - from) }, (_, i) => ({ playerId, ownGoal, number: from + i + 1 }))

  return current.flatMap(({ playerId, goals, ownGoals }) => {
    const before = notified.get(playerId)
    return [
      ...countUp(playerId, false, before?.goals ?? 0, goals),
      ...countUp(playerId, true, before?.ownGoals ?? 0, ownGoals),
    ]
  })
}

/** Players whose stored numbers differ from the current ones, with the current ones. */
export function findChangedPlayers(current: PlayerGoals[], notified: Map<string, PlayerGoals>): PlayerGoals[] {
  const currentIds = new Set(current.map((player) => player.playerId))
  // A deleted result means no goals.
  const deleted = [...notified.keys()]
    .filter((playerId) => !currentIds.has(playerId))
    .map((playerId) => ({ playerId, goals: 0, ownGoals: 0 }))

  return [...current, ...deleted].filter(({ playerId, goals, ownGoals }) => {
    const before = notified.get(playerId)
    return goals !== (before?.goals ?? 0) || ownGoals !== (before?.ownGoals ?? 0)
  })
}

/** A match as one of its managers sees it. */
function pointsOfView({ home, away, score, aggregate }: NotifiableFixture) {
  const flip = (pair: { home: number; away: number } | null) =>
    pair && { home: pair.away, away: pair.home }
  return [
    { own: home, rival: away, score, aggregate },
    { own: away, rival: home, score: flip(score), aggregate: flip(aggregate) },
  ]
}

export function planGoalNotifications(
  gameweekId: string,
  newGoals: NewGoal[],
  fixtures: NotifiableFixture[],
  players: Map<string, { name: string; club: string | null }>
): PlannedNotification[] {
  return newGoals.flatMap(({ playerId, ownGoal, number }) => {
    const player = players.get(playerId)
    if (!player) return []

    return fixtures.flatMap((fixture) => {
      const fielded = [fixture.home, fixture.away].some((side) => side.playerIds?.includes(playerId))
      if (!fielded) return []

      const refKey = `${gameweekId}:${playerId}:${fixture.id}:${ownGoal ? 'og' : ''}${number}`
      return pointsOfView(fixture).map(({ own, rival, score }) => {
        const isMine = own.playerIds?.includes(playerId) ?? false
        const who = player.club ? `${player.name} (${player.club})` : player.name
        const title = ownGoal
          ? isMine ? `⚽ Samobój: ${who}` : `⚽ Gol dla Ciebie! Samobój: ${player.name}`
          : isMine ? `⚽ Gol! ${who}` : `⚽ Gol rywala: ${player.name}`
        return {
          userId: own.managerId,
          payload: {
            title,
            body: `${own.name} ${score?.home ?? 0}:${score?.away ?? 0} ${rival.name} · ${COMPETITION_LABEL[fixture.competition]}`,
            url: fixture.url,
            tag: `goal:${refKey}`,
          },
          key: { kind: 'goal' as const, refKey },
        }
      })
    })
  })
}

/**
 * Whether a match is over: everyone who can still change it has played, or has
 * no match to play. Until the gameweek locks, a manager may still change his
 * lineup unless one of his fielded players has already played.
 */
export function isFinished(
  fixture: NotifiableFixture,
  gameweek: { isLocked: boolean; isCompleted: boolean },
  hasPlayed: (playerId: string) => boolean,
  hasNoMatch: (playerId: string) => boolean
): boolean {
  if (!fixture.score) return false
  if (gameweek.isCompleted) return true
  if (fixture.decidingPlayerIds.length === 0) return false
  const lineupsAreFinal =
    gameweek.isLocked || [fixture.home, fixture.away].every((side) => side.playerIds?.some(hasPlayed))
  return lineupsAreFinal && fixture.decidingPlayerIds.every((id) => hasPlayed(id) || hasNoMatch(id))
}

export function planResultNotifications(
  gameweek: { id: string; week: number },
  finished: NotifiableFixture[]
): PlannedNotification[] {
  return finished.flatMap((fixture) =>
    pointsOfView(fixture).flatMap(({ own, rival, score, aggregate }) => {
      if (!score) return []
      const outcome =
        score.home > score.away ? 'Wygrałeś' : score.home < score.away ? 'Przegrałeś' : 'Remis'
      const bothLegs = aggregate ? `, dwumecz ${aggregate.home}:${aggregate.away}` : ''
      const refKey = `${gameweek.id}:${fixture.id}`
      return {
        userId: own.managerId,
        payload: {
          title: `🏁 Kolejka ${gameweek.week}: koniec meczu`,
          body: `${outcome} ${score.home}:${score.away} z ${rival.name} · ${COMPETITION_LABEL[fixture.competition]}${bothLegs}`,
          url: fixture.url,
          tag: `results:${refKey}`,
        },
        key: { kind: 'results' as const, refKey },
      }
    })
  )
}
