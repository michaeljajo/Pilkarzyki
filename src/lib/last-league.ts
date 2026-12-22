/**
 * Remembers the league a user last opened, so the app can start there instead
 * of on the league picker (most people play one league a season).
 *
 * The proxy writes the cookie on every navigation into a league; the start page
 * (`/`) reads it and, once it has checked the user still belongs to that league,
 * redirects straight into it. The picker stays at /leagues ("Zmień ligę").
 */

export const LAST_LEAGUE_COOKIE = 'last_league'

/** A year: the cookie only needs to outlive the gaps between visits. */
export const LAST_LEAGUE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The value as a league id, or null when it is not a UUID (tampered, stale format, missing). */
export function parseLeagueId(value: string | undefined | null): string | null {
  return value && UUID.test(value) ? value.toLowerCase() : null
}

/**
 * The league a page path belongs to: `/leagues/<uuid>` or anything below it.
 * Null for the picker, `/leagues/new` and every other path.
 */
export function leagueIdFromPath(pathname: string): string | null {
  const match = /^\/leagues\/([^/]+)(?:\/|$)/.exec(pathname)
  return match ? parseLeagueId(match[1]) : null
}

/** Where the app starts for a user whose last league is `leagueId`. */
export function lastLeagueHref(leagueId: string): string {
  // Straight to Skład: /leagues/<id> would only redirect there, costing a round trip.
  return `/leagues/${leagueId}/squad`
}
