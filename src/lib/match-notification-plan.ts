import type { NotificationKey, PushPayload } from '@/lib/push'

/** Decides who is told what about goals, goals taken away and finished matches. Pure, so it can be tested. */

/** What a player's result says now. */
export interface PlayerGoals {
  playerId: string
  goals: number
  ownGoals: number
  /** From the match feeds rather than entered by an admin. */
  isAutomatic: boolean
}

/** The goals, or the own goals, of one player in one gameweek as announced so far. */
export interface GoalTally {
  /** The last number given to a goal. Never goes down, so no two goals share a number. */
  counter: number
  /** The numbers of the goals that still stand, lowest first. */
  standing: number[]
  /** Set while fewer goals are reported than stand: how many, and since when no more than that. */
  drop: { to: number; since: Date } | null
}

export interface PlayerGoalState {
  playerId: string
  goals: GoalTally
  ownGoals: GoalTally
}

export interface FixtureSide {
  managerId: string
  name: string
  /** Players whose goals count. Null: the manager has no lineup. */
  playerIds: string[] | null
  /** Players named for extra time, whether or not it counts at the moment. */
  extraTimePlayerIds: string[]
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

export interface NumberedGoal {
  playerId: string
  ownGoal: boolean
  /** Unique per player and gameweek, separately for goals and own goals. */
  number: number
}

const COMPETITION_LABEL = { league: 'Liga', cup: 'Puchar' } as const

/** The feeds sometimes lose a goal for a moment, so a drop counts only once it has lasted this long. */
const DROP_IS_REAL_AFTER_MS = 3 * 60 * 1000

const NO_GOALS: GoalTally = { counter: 0, standing: [], drop: null }

/** Brings a tally in line with the number of goals now reported. Returns the same object if nothing changed. */
function updateTally(tally: GoalTally, count: number, now: Date, trustDropAtOnce: boolean): GoalTally {
  const { counter, standing, drop } = tally
  if (count >= standing.length) {
    const added = count - standing.length
    if (added === 0 && !drop) return tally
    const numbers = Array.from({ length: added }, (_, i) => counter + i + 1)
    return { counter: counter + added, standing: [...standing, ...numbers], drop: null }
  }

  // Falling further starts the wait again; coming back part of the way does not.
  const since = drop && count >= drop.to ? drop.since : now
  if (trustDropAtOnce || now.getTime() - since.getTime() >= DROP_IS_REAL_AFTER_MS) {
    return { counter, standing: standing.slice(0, count), drop: null }
  }
  return drop?.to === count ? tally : { counter, standing, drop: { to: count, since } }
}

export interface GoalChanges {
  scored: NumberedGoal[]
  removed: NumberedGoal[]
  /** The new state of every player whose state is no longer the stored one. */
  changed: PlayerGoalState[]
}

/** Compares the results with what was announced. A completed gameweek only gets its state updated. */
export function trackGoals(
  current: PlayerGoals[],
  stored: Map<string, PlayerGoalState>,
  now: Date,
  isCompleted: boolean
): GoalChanges {
  const currentIds = new Set(current.map((player) => player.playerId))
  // Only an admin deletes a result. It means no goals.
  const deleted = [...stored.keys()]
    .filter((playerId) => !currentIds.has(playerId))
    .map((playerId): PlayerGoals => ({ playerId, goals: 0, ownGoals: 0, isAutomatic: false }))

  const changes: GoalChanges = { scored: [], removed: [], changed: [] }
  for (const { playerId, goals, ownGoals, isAutomatic } of [...current, ...deleted]) {
    const before = stored.get(playerId) ?? { playerId, goals: NO_GOALS, ownGoals: NO_GOALS }
    const trustDropAtOnce = !isAutomatic || isCompleted
    const after = {
      playerId,
      goals: updateTally(before.goals, goals, now, trustDropAtOnce),
      ownGoals: updateTally(before.ownGoals, ownGoals, now, trustDropAtOnce),
    }
    if (after.goals === before.goals && after.ownGoals === before.ownGoals) continue
    changes.changed.push(after)
    if (isCompleted) continue

    const compare = (from: GoalTally, to: GoalTally, ownGoal: boolean) => {
      const missingIn = (other: GoalTally) => (number: number) => !other.standing.includes(number)
      const toGoal = (number: number): NumberedGoal => ({ playerId, ownGoal, number })
      changes.scored.push(...to.standing.filter(missingIn(from)).map(toGoal))
      changes.removed.push(...from.standing.filter(missingIn(to)).map(toGoal))
    }
    compare(before.goals, after.goals, false)
    compare(before.ownGoals, after.ownGoals, true)
  }
  return changes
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

function goalTitle(
  kind: 'goal' | 'goal_removed',
  ownGoal: boolean,
  isMine: boolean,
  player: { name: string; club: string | null }
): string {
  const who = player.club ? `${player.name} (${player.club})` : player.name
  if (kind === 'goal_removed') {
    const what = ownGoal ? 'Samobój' : 'Gol'
    return isMine ? `❌ ${what} cofnięty: ${who}` : `❌ ${what} rywala cofnięty: ${player.name}`
  }
  if (ownGoal) return isMine ? `⚽ Samobój: ${who}` : `⚽ Samobój rywala! ${player.name}`
  return isMine ? `⚽ Gol! ${who}` : `⚽ Gol rywala: ${player.name}`
}

/**
 * A goal scored or taken away, for both managers of every match it counts in.
 * Both kinds share the goal's `refKey`. Who is told of a removal still depends
 * on who was told of the goal: see `keepReceived`.
 */
export function planGoalNotifications(
  kind: 'goal' | 'goal_removed',
  gameweekId: string,
  goals: NumberedGoal[],
  fixtures: NotifiableFixture[],
  players: Map<string, { name: string; club: string | null }>
): PlannedNotification[] {
  return goals.flatMap(({ playerId, ownGoal, number }) => {
    const player = players.get(playerId)
    if (!player) return []
    const isFieldedBy = ({ playerIds, extraTimePlayerIds }: FixtureSide) =>
      Boolean(playerIds?.includes(playerId)) ||
      // Extra time may have counted when the goal was announced, and not any more.
      (kind === 'goal_removed' && extraTimePlayerIds.includes(playerId))

    return fixtures.flatMap((fixture) => {
      if (!isFieldedBy(fixture.home) && !isFieldedBy(fixture.away)) return []

      const refKey = `${gameweekId}:${playerId}:${fixture.id}:${ownGoal ? 'og' : ''}${number}`
      return pointsOfView(fixture).map(({ own, rival, score }) => ({
        userId: own.managerId,
        payload: {
          title: goalTitle(kind, ownGoal, isFieldedBy(own), player),
          body: `${own.name} ${score?.home ?? 0}:${score?.away ?? 0} ${rival.name} · ${COMPETITION_LABEL[fixture.competition]}`,
          url: fixture.url,
          tag: `${kind}:${refKey}`,
        },
        key: { kind, refKey },
      }))
    })
  })
}

/** Identifies a notification of one kind among all users. */
export const receiptOf = (userId: string, refKey: string) => `${userId} ${refKey}`

/** Removals for those who were told of the goal, given the receipts of goals sent. */
export function keepReceived(removals: PlannedNotification[], goalsSent: Set<string>): PlannedNotification[] {
  return removals.filter(({ userId, key }) => goalsSent.has(receiptOf(userId, key.refKey)))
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
  gameweekId: string,
  finished: NotifiableFixture[]
): PlannedNotification[] {
  return finished.flatMap((fixture) =>
    pointsOfView(fixture).flatMap(({ own, rival, score, aggregate }) => {
      if (!score) return []
      const outcome =
        score.home > score.away ? 'Wygrałeś' : score.home < score.away ? 'Przegrałeś' : 'Remis'
      const bothLegs = aggregate ? `, dwumecz ${aggregate.home}:${aggregate.away}` : ''
      const refKey = `${gameweekId}:${fixture.id}`
      return {
        userId: own.managerId,
        payload: {
          title: '🏁 Koniec meczu',
          body: `${outcome} ${score.home}:${score.away} z ${rival.name} · ${COMPETITION_LABEL[fixture.competition]}${bothLegs}`,
          url: fixture.url,
          tag: `results:${refKey}`,
        },
        key: { kind: 'results' as const, refKey },
      }
    })
  )
}
