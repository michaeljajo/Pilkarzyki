import { findClub } from './clubs'
import { loadEspn } from './espn'
import { loadLivescore } from './livescore'
import { keepCountingFixtures, type LeagueStartDates } from './league-start-dates'
import { findInSquad } from './match-name'
import type { Club, LoadSource, SourceData, SourceName } from './types'

/**
 * Looks up every fielded player's domestic league goals for one gameweek, also
 * while matches are being played. Nothing here writes to the database; see
 * src/lib/live-goals.ts for that. Whenever the answer is not certain the player
 * gets an `issue` and no goals, so the admin enters that one by hand.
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
  /** `waiting`: nothing to report, because his match has not started or its data is in flux. */
  status: 'waiting' | 'live' | 'finished'
  /** Why the admin has to enter this player by hand, or null. Shown as is, so keep it short. */
  issue: string | null
}

/** What each source returned, or null when it could not be reached. */
export type AutoGoalsSources = Partial<Record<SourceName, SourceData | null>>

const LOADERS: Record<SourceName, LoadSource> = { espn: loadEspn, livescore: loadLivescore }

export interface AutoGoals {
  /** By player id. */
  results: Record<string, AutoGoalsResult>
  /** When a goal can next fall: now during a match, else the next kick-off. Null when none is left. */
  nextGoalFrom: Date | null
}

const WAITING: AutoGoalsResult = { goals: 0, own_goals: 0, status: 'waiting', issue: null }

const needsAdmin = (issue: string): AutoGoalsResult => ({ ...WAITING, issue })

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

  if (match.state === 'scheduled') return WAITING
  if (!identity) return needsAdmin('Nie pobrano kadry klubu')
  if (match.state === 'finished' && match.goals.length !== match.score) return needsAdmin('Niepełne dane meczu')
  // More goals than the score means one is being struck off: wait for which one.
  // Fewer is normal, as a scorer is named a little after his goal.
  if (match.state === 'live' && (match.score === null || match.goals.length > match.score)) return WAITING

  const scored = match.goals.filter((goal) => goal.playerId === identity.id)
  return {
    goals: scored.filter((goal) => !goal.ownGoal).length,
    own_goals: scored.filter((goal) => goal.ownGoal).length,
    status: match.state,
    issue: null,
  }
}

function findNextGoalFrom(clubsBySource: Map<SourceName, Map<string, Club>>, sources: AutoGoalsSources): Date | null {
  const now = Date.now()
  const times = [...clubsBySource].flatMap(([name, clubs]) =>
    (sources[name]?.matches ?? [])
      .filter((match) => match.state === 'scheduled' || match.state === 'live')
      .filter((match) => match.teamIds.some((teamId) => clubs.has(teamId)))
      .map((match) => (match.state === 'live' ? now : Math.max(now, match.kickoff.getTime())))
  )
  return times.length > 0 ? new Date(Math.min(...times)) : null
}

/** Throws when no source can be reached, rather than flagging everybody. */
export async function fetchAutoGoals(
  players: AutoGoalsPlayer[],
  start: Date,
  end: Date,
  leagueStartDates: LeagueStartDates = {}
): Promise<AutoGoals> {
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
        const data = await LOADERS[name]([...clubs.values()], start, end)
        sources[name] = { ...data, matches: keepCountingFixtures(data.matches, leagueStartDates) }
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

  return {
    results: Object.fromEntries(players.map((player) => [player.id, resolvePlayer(player, sources)])),
    nextGoalFrom: findNextGoalFrom(clubsBySource, sources),
  }
}
