import { fetchJson } from './fetch-json'
import type { Club, LoadSource, Match, MatchState, SquadPlayer } from './types'

/**
 * ESPN's public football feed: league matches with their goals, and club
 * squads. Covers every league we use except Ekstraklasa. No key and no account, and it answers ordinary server requests.
 * It is undocumented though, so callers must treat any failure as "ask the
 * admin" and never as "nobody scored".
 */

const BASE_URL = 'https://site.api.espn.com/apis/site/v2/sports/soccer'
const DAY_MS = 24 * 60 * 60 * 1000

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
      competitors: Array<{ score?: string; team: { id: string } }>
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

/** Keeps the leagues we use and the matches that kick off in the window. */
function parseMatches(raw: RawScoreboard, start: Date, end: Date): Match[] {
  return (raw.events ?? []).flatMap((event) => {
    const league = parseLeague(event.uid)
    const kickoff = new Date(event.date)
    if (!league || kickoff < start || kickoff > end) return []

    const { competitors, details = [] } = event.competitions[0]
    const scored = details.filter((detail) => detail.scoringPlay && !detail.shootout)
    // The scorer is listed first; anyone after him is an assist.
    const goals = scored.flatMap((detail) => {
      const scorer = detail.athletesInvolved?.[0]
      return scorer ? [{ playerId: scorer.id, ownGoal: Boolean(detail.ownGoal) }] : []
    })
    const totalScore = competitors.reduce((sum, side) => sum + Number(side.score ?? 0), 0)

    return [
      {
        id: event.id,
        league,
        state: parseState(event.status.type),
        kickoff,
        teamIds: competitors.map((side) => side.team.id),
        goals,
        goalsComplete: goals.length === totalScore,
      },
    ]
  })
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
  // Not cached: scores change, and a busy day exceeds Next's 2 MB cache limit.
  const pages = await Promise.all(
    days.map((day) => fetchJson<RawScoreboard>(`${BASE_URL}/all/scoreboard?dates=${day}&limit=1000`, { cache: 'no-store' }))
  )
  return pages.flatMap((page) => parseMatches(page, start, end))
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
