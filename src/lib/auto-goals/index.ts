import { findClub } from './clubs'
import { loadEspn } from './espn'
import { loadLivescore } from './livescore'
import { findInSquad } from './match-name'
import type { Club, LoadSource, SourceData, SourceName } from './types'

/**
 * Suggested results for the admin's "Kolejka" page.
 *
 * Looks up every fielded player's domestic league goals for one gameweek. The
 * outcome is only a suggestion: nothing here writes to the database. Whenever
 * the answer is not certain the player gets an `issue` and no goals, so the
 * admin enters that one by hand.
 */

export interface AutoGoalsPlayer {
  id: string
  name: string
  surname: string
  club: string | null
}

export interface AutoGoalsResult {
  goals: number
  own_goals: number
  /** His match is over. Until then the goals stay 0 and nothing is suggested. */
  finished: boolean
  /** Why the admin has to enter this player by hand, or null. Shown as is, so keep it short. */
  issue: string | null
}

/** What each source returned, or null when it could not be reached. */
export type AutoGoalsSources = Partial<Record<SourceName, SourceData | null>>

const LOADERS: Record<SourceName, LoadSource> = { espn: loadEspn, livescore: loadLivescore }

const NOT_FINISHED: AutoGoalsResult = { goals: 0, own_goals: 0, finished: false, issue: null }

const needsAdmin = (issue: string): AutoGoalsResult => ({ ...NOT_FINISHED, issue })

/** Applies the rules to data already fetched. Pure, so it can be tested. */
export function resolvePlayer(player: AutoGoalsPlayer, sources: AutoGoalsSources): AutoGoalsResult {
  const club = findClub(player.club)
  if (!club) return needsAdmin('Brak danych o klubie')

  const source = sources[club.source]
  if (!source) return needsAdmin('Nie pobrano wyników')

  // Domestic league only: a cup tie carries a different league code.
  const clubMatches = source.matches.filter(
    (match) => match.league === club.league && match.teamIds.includes(club.teamId)
  )
  if (clubMatches.length === 0) return needsAdmin('Brak meczu w kolejce')
  if (clubMatches.length > 1) return needsAdmin(`Mecze w kolejce: ${clubMatches.length}`)

  const [match] = clubMatches
  if (match.state === 'void') return needsAdmin('Mecz przełożony lub odwołany')

  const squad = source.squads.get(club.teamId)
  const identity = squad && findInSquad(`${player.name} ${player.surname}`, squad)
  // Said even before kick-off, so a player who moved clubs shows up early.
  if (squad && !identity) {
    // LiveScore only knows who was picked for the match, not the whole squad.
    return needsAdmin(club.source === 'livescore' ? 'Brak w kadrze meczowej' : 'Brak w kadrze klubu')
  }

  if (match.state !== 'finished') return NOT_FINISHED
  if (!identity) return needsAdmin('Nie pobrano kadry klubu')
  if (!match.goalsComplete) return needsAdmin('Niepełne dane meczu')

  const scored = match.goals.filter((goal) => goal.playerId === identity.id)
  return {
    goals: scored.filter((goal) => !goal.ownGoal).length,
    own_goals: scored.filter((goal) => goal.ownGoal).length,
    finished: true,
    issue: null,
  }
}

/** Throws when no source can be reached, rather than flagging everybody. */
export async function fetchAutoGoals(
  players: AutoGoalsPlayer[],
  start: Date,
  end: Date
): Promise<Record<string, AutoGoalsResult>> {
  const clubsBySource = new Map<SourceName, Map<string, Club>>()
  for (const player of players) {
    const club = findClub(player.club)
    if (!club) continue
    const clubs = clubsBySource.get(club.source) ?? new Map<string, Club>()
    clubsBySource.set(club.source, clubs.set(club.teamId, club))
  }

  const sources: AutoGoalsSources = {}
  await Promise.all(
    [...clubsBySource].map(async ([name, clubs]) => {
      try {
        sources[name] = await LOADERS[name]([...clubs.values()], start, end)
      } catch (error) {
        console.error(`auto-goals: ${name} unavailable`, error)
        sources[name] = null
      }
    })
  )
  const loaded = Object.values(sources)
  if (loaded.length > 0 && loaded.every((source) => source === null)) {
    throw new Error('auto-goals: no source could be reached')
  }

  return Object.fromEntries(players.map((player) => [player.id, resolvePlayer(player, sources)]))
}
