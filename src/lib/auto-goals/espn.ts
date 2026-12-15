import { fetchJson } from './fetch-json'
import type { Club, LoadSource, Match, MatchState, SquadPlayer } from './types'

/**
 * ESPN's public football feed: league matches with their goals, and club
 * squads. Covers every league we use except Ekstraklasa. No key and no account,
 * and it answers ordinary server requests.
 * It is undocumented though, so callers must treat any failure as "ask the
 * admin" and never as "nobody scored".
 */

const BASE_URL = 'https://site.api.espn.com/apis/site/v2/sports/soccer'
const DAY_MS = 24 * 60 * 60 * 1000

/** How long a day's page is reused while none of its matches is being played. */
const QUIET_PAGE_MS = 15 * 60 * 1000

/** Squads barely change, and there is one request per club, so keep them a day. */
const SQUAD_CACHE_SECONDS = 24 * 60 * 60

/** ESPN's number for each league we use, as it appears in a match's `uid`. */
const LEAGUE_BY_ID: Record<string, string> = {
  '700': 'eng.1',
  '740': 'esp.1',
  '710': 'fra.1',
  '715': 'por.1',
  '730': 'ita.1',
  '3901': 'bel.1',
  '725': 'ned.1',
  '3946': 'tur.1',
  '720': 'ger.1',
}

interface RawScoreboard {
  events?: Array<{
    id: string
    uid: string
    date: string
    status: { type: { state: string; completed: boolean } }
    competitions: Array<{
      competitors: Array<{
        score?: string
        homeAway: 'home' | 'away'
        team: { id: string; displayName: string; shortDisplayName?: string }
      }>
      details?: Array<{
        scoringPlay?: boolean
        shootout?: boolean
        ownGoal?: boolean
        athletesInvolved?: Array<{ id: string }>
      }>
    }>
  }>
}

function parseState(type: { state: string; completed: boolean }): MatchState {
  if (type.completed) return 'finished'
  if (type.state === 'pre') return 'scheduled'
  if (type.state === 'in') return 'live'
  return 'void'
}

function parseLeague(uid: string): string | undefined {
  return LEAGUE_BY_ID[uid.match(/~l:(\d+)~/)?.[1] ?? '']
}

/** Keeps the matches of the leagues we use. */
function parseMatches(raw: RawScoreboard): Match[] {
  return (raw.events ?? []).flatMap((event) => {
    const league = parseLeague(event.uid)
    if (!league) return []

    const { competitors, details = [] } = event.competitions[0]
    const scored = details.filter((detail) => detail.scoringPlay && !detail.shootout)
    // The scorer is listed first; anyone after him is an assist.
    const goals = scored.flatMap((detail) => {
      const scorer = detail.athletesInvolved?.[0]
      return scorer ? [{ playerId: scorer.id, ownGoal: Boolean(detail.ownGoal) }] : []
    })

    return [
      {
        id: event.id,
        league,
        state: parseState(event.status.type),
        kickoff: new Date(event.date),
        teamIds: competitors.map((side) => side.team.id),
        sides: competitors.map(({ team, homeAway }) => ({
          teamId: team.id,
          name: team.shortDisplayName || team.displayName,
          home: homeAway === 'home',
        })),
        goals,
        score: competitors.reduce((sum, side) => sum + Number(side.score ?? 0), 0),
      },
    ]
  })
}

const dayPages = new Map<string, { fetchedAt: number; matches: Match[] }>()

/**
 * All matches of one day. While goals are followed live this is called every
 * minute, so days without a match in progress are answered from memory.
 * (Next's own cache cannot hold them: a busy day exceeds its 2 MB limit.)
 */
async function fetchDay(day: string): Promise<Match[]> {
  const now = Date.now()
  const page = dayPages.get(day)
  if (page && now - page.fetchedAt < QUIET_PAGE_MS) {
    const inProgress = page.matches.some(
      (match) => (match.state === 'scheduled' || match.state === 'live') && match.kickoff.getTime() <= now
    )
    if (!inProgress) return page.matches
  }
  const matches = parseMatches(
    await fetchJson<RawScoreboard>(`${BASE_URL}/all/scoreboard?dates=${day}&limit=1000`, { cache: 'no-store' })
  )
  dayPages.set(day, { fetchedAt: now, matches })
  return matches
}

/** Every match in the leagues we use that kicks off between `start` and `end`. */
export async function fetchEspnMatches(start: Date, end: Date): Promise<Match[]> {
  // One request covers every league for one day. European kick-offs fall on the
  // same date in UTC and in ESPN's own (US) time zone, so UTC dates are safe.
  const days: string[] = []
  const firstDay = Date.parse(start.toISOString().slice(0, 10))
  for (let day = firstDay; day <= end.getTime(); day += DAY_MS) {
    days.push(new Date(day).toISOString().slice(0, 10).replaceAll('-', ''))
  }
  const matches = (await Promise.all(days.map(fetchDay))).flat()
  return matches.filter((match) => match.kickoff >= start && match.kickoff <= end)
}

async function fetchSquad({ league, teamId }: Club): Promise<SquadPlayer[]> {
  const raw = await fetchJson<{ athletes?: Array<{ id: string; displayName: string }> }>(
    `${BASE_URL}/${league}/teams/${teamId}/roster`,
    { next: { revalidate: SQUAD_CACHE_SECONDS } }
  )
  return (raw.athletes ?? []).map((athlete) => ({ id: athlete.id, name: athlete.displayName }))
}

async function fetchSquads(clubs: Club[]): Promise<Map<string, SquadPlayer[]>> {
  const squads = new Map<string, SquadPlayer[]>()
  await Promise.all(
    clubs.map(async (club) => {
      try {
        squads.set(club.teamId, await fetchSquad(club))
      } catch (error) {
        console.error('auto-goals: squad unavailable', error)
      }
    })
  )
  return squads
}

export const loadEspn: LoadSource = async (clubs, start, end) => {
  const [matches, squads] = await Promise.all([fetchEspnMatches(start, end), fetchSquads(clubs)])
  return { matches, squads }
}
