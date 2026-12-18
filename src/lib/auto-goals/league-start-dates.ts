import type { Fixture } from './types'

/**
 * Leagues whose matches count only from a later moment than the gameweek's
 * start_date, by league code, for example `{ "ita.1": "2027-01-08T17:00:00Z" }`.
 * For a gameweek that starts midweek while a league also plays at the weekend:
 * its midweek matches then neither score nor set lineup deadlines.
 * Stored in `gameweeks.league_start_dates`.
 */
export type LeagueStartDates = Record<string, Date>

/** Reads the stored value. Throws on anything malformed rather than count the wrong matches. */
export function parseLeagueStartDates(raw: unknown): LeagueStartDates {
  if (raw === null || raw === undefined) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`league_start_dates: expected an object, got ${JSON.stringify(raw)}`)
  }
  return Object.fromEntries(
    Object.entries(raw).map(([league, value]) => {
      const start = typeof value === 'string' ? new Date(value) : null
      if (!start || Number.isNaN(start.getTime())) {
        throw new Error(`league_start_dates: ${league} has no valid date: ${JSON.stringify(value)}`)
      }
      return [league, start]
    })
  )
}

/** Leaves out matches played before their league starts counting. */
export function keepCountingFixtures<T extends Fixture>(fixtures: T[], leagueStartDates: LeagueStartDates): T[] {
  return fixtures.filter((fixture) => {
    const start = leagueStartDates[fixture.league]
    return !start || fixture.kickoff >= start
  })
}
