/** Shapes shared by the goal sources, whatever feed the data came from. */

/** `void`: postponed, cancelled or abandoned, so it has no final score. */
export type MatchState = 'scheduled' | 'live' | 'finished' | 'void'

export interface Goal {
  playerId: string
  ownGoal: boolean
}

export interface Fixture {
  id: string
  league: string
  state: MatchState
  kickoff: Date
  teamIds: string[]
}

export interface Match extends Fixture {
  goals: Goal[]
  /** False when the goal list does not add up to the score. */
  goalsComplete: boolean
}

export interface SquadPlayer {
  id: string
  name: string
}

export type SourceName = 'espn' | 'livescore'

/** One of our clubs, as its source knows it. Team ids are unique per source. */
export interface Club {
  source: SourceName
  league: string
  teamId: string
}

export interface SourceData {
  matches: Match[]
  /** By team id. A club whose squad is not available is missing. */
  squads: Map<string, SquadPlayer[]>
}

/** Loads what is needed to judge `clubs` between `start` and `end`. */
export type LoadSource = (clubs: Club[], start: Date, end: Date) => Promise<SourceData>
