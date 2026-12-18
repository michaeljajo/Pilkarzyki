import { after } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { clubsOfSource, findClub } from '@/lib/auto-goals/clubs'
import { fetchEspnMatches } from '@/lib/auto-goals/espn'
import { keepCountingFixtures, parseLeagueStartDates, type LeagueStartDates } from '@/lib/auto-goals/league-start-dates'
import { fetchLivescoreFixtures } from '@/lib/auto-goals/livescore'
import type { Fixture, SourceName } from '@/lib/auto-goals/types'
import type { NextMatch } from '@/types'

/**
 * First match of each club in a gameweek, kept in `gameweek_club_kickoffs`.
 * Reads always use the stored times, so a feed outage cannot move a deadline.
 */

const MINUTE_MS = 60 * 1000
/** Younger than this is used as is; older is refreshed after responding. */
const FRESH_MS = 30 * MINUTE_MS
/** Older than this is refreshed before responding. */
const TOO_OLD_MS = 24 * 60 * MINUTE_MS

const FETCH_FIXTURES: Record<SourceName, (start: Date, end: Date) => Promise<Fixture[]>> = {
  espn: fetchEspnMatches,
  livescore: fetchLivescoreFixtures,
}

export interface KickoffGameweek {
  id: string
  start_date: string
  end_date: string
  kickoffs_checked_at: string | null
  /** See LeagueStartDates. */
  league_start_dates: unknown
}

interface ClubMatch {
  kickoff: Date
  /** Null when the feed did not name the teams. */
  opponent: string | null
  isHome: boolean | null
}

function describeMatch(fixture: Fixture, teamId: string, ourNames: Map<string, string>): ClubMatch {
  const own = fixture.sides?.find((side) => side.teamId === teamId)
  const opponent = fixture.sides?.find((side) => side.teamId !== teamId)
  return {
    kickoff: fixture.kickoff,
    opponent: opponent ? ourNames.get(opponent.teamId) ?? opponent.name : null,
    isHome: own?.home ?? null,
  }
}

/** Our club name -> its first match. Postponed matches do not count. */
export function firstMatches(source: SourceName, fixtures: Fixture[]): Map<string, ClubMatch> {
  const clubs = clubsOfSource(source)
  // Some clubs are listed under two spellings; the first one is used.
  const ourNames = new Map([...clubs].reverse().map(([name, club]) => [club.teamId, name]))

  const matches = new Map<string, ClubMatch>()
  for (const [name, club] of clubs) {
    const [first] = fixtures
      .filter((f) => f.state !== 'void' && f.league === club.league && f.teamIds.includes(club.teamId))
      .sort((a, b) => a.kickoff.getTime() - b.kickoff.getTime())
    if (first) matches.set(name, describeMatch(first, club.teamId, ourNames))
  }
  return matches
}

async function storeMatches(
  gameweekId: string,
  source: SourceName,
  fixtures: Fixture[],
  leagueStartDates: LeagueStartDates
) {
  // A match that does not count must not set a deadline either.
  const matches = firstMatches(source, keepCountingFixtures(fixtures, leagueStartDates))
  const rows = [...matches].map(([club, { kickoff, opponent, isHome }]) => ({
    gameweek_id: gameweekId,
    club,
    kickoff: kickoff.toISOString(),
    opponent,
    is_home: isHome,
  }))
  if (rows.length > 0) {
    const { error } = await supabaseAdmin.from('gameweek_club_kickoffs').upsert(rows)
    if (error) throw new Error(error.message)
  }
  // A match moved out of the window must stop holding its clubs' managers.
  const gone = clubsOfSource(source)
    .map(([name]) => name)
    .filter((name) => !matches.has(name))
  const { error } = await supabaseAdmin
    .from('gameweek_club_kickoffs')
    .delete()
    .eq('gameweek_id', gameweekId)
    .in('club', gone)
  if (error) throw new Error(error.message)
}

async function refreshKickoffs(gameweek: KickoffGameweek): Promise<void> {
  // Claim the refresh first, so simultaneous visitors do not all ask the feeds.
  const staleBefore = new Date(Date.now() - FRESH_MS).toISOString()
  const { data: claimed, error } = await supabaseAdmin
    .from('gameweeks')
    .update({ kickoffs_checked_at: new Date().toISOString() })
    .eq('id', gameweek.id)
    .or(`kickoffs_checked_at.is.null,kickoffs_checked_at.lt.${staleBefore}`)
    .select('match_feeds_loaded')
  if (error) throw new Error(error.message)
  if (claimed.length === 0) return

  const start = new Date(gameweek.start_date)
  const end = new Date(gameweek.end_date)
  const leagueStartDates = parseLeagueStartDates(gameweek.league_start_dates)
  const loaded = new Set<string>(claimed[0].match_feeds_loaded)
  const loadedBefore = loaded.size
  await Promise.all(
    (Object.keys(FETCH_FIXTURES) as SourceName[]).map(async (source) => {
      try {
        await storeMatches(gameweek.id, source, await FETCH_FIXTURES[source](start, end), leagueStartDates)
        loaded.add(source)
      } catch (cause) {
        // The times stored earlier stay in force.
        console.error(`kickoffs: ${source} refresh failed`, cause)
      }
    })
  )
  if (loaded.size === loadedBefore) return
  const { error: loadedError } = await supabaseAdmin
    .from('gameweeks')
    .update({ match_feeds_loaded: [...loaded] })
    .eq('id', gameweek.id)
  if (loadedError) throw new Error(loadedError.message)
}

/**
 * Our club name -> first kick-off (ISO) in the gameweek. Includes matches after
 * lock_date, which callers working out deadlines must ignore.
 */
export async function loadClubKickoffs(gameweek: KickoffGameweek): Promise<Map<string, string>> {
  // Once the gameweek is over the times are history.
  if (new Date() < new Date(gameweek.end_date)) {
    const checkedAt = gameweek.kickoffs_checked_at
    const age = checkedAt ? Date.now() - new Date(checkedAt).getTime() : Infinity
    const refresh = () => refreshKickoffs(gameweek).catch((e) => console.error('kickoffs: refresh failed', e))
    if (age > TOO_OLD_MS) await refresh()
    else if (age > FRESH_MS) after(refresh)
  }

  const { data, error } = await supabaseAdmin
    .from('gameweek_club_kickoffs')
    .select('club, kickoff')
    .eq('gameweek_id', gameweek.id)
  if (error) throw new Error(error.message)
  return new Map(data.map((row) => [row.club, row.kickoff]))
}

/**
 * Looks up a club's first match in the gameweek, from what is stored.
 * Null: the club has no match. Undefined: not known, which must never be shown
 * as "no match".
 */
export async function loadNextMatches(
  gameweekId: string
): Promise<(club: string | null | undefined) => NextMatch | null | undefined> {
  const [gameweek, kickoffs] = await Promise.all([
    supabaseAdmin.from('gameweeks').select('match_feeds_loaded').eq('id', gameweekId).single(),
    supabaseAdmin
      .from('gameweek_club_kickoffs')
      .select('club, kickoff, opponent, is_home')
      .eq('gameweek_id', gameweekId),
  ])
  const error = gameweek.error ?? kickoffs.error
  if (error || !gameweek.data || !kickoffs.data) {
    // The squad is usable without them.
    console.error('next matches unavailable', error)
    return () => undefined
  }

  const loaded: string[] = gameweek.data.match_feeds_loaded
  const rows = new Map(kickoffs.data.map((row) => [row.club, row]))
  return (name) => {
    const club = findClub(name)
    if (!name || !club) return undefined
    const row = rows.get(name)
    if (!row) return loaded.includes(club.source) ? null : undefined
    if (row.opponent === null || row.is_home === null) return undefined
    return { opponent: row.opponent, isHome: row.is_home, kickoff: row.kickoff }
  }
}
