import { fetchJson } from './fetch-json'
import type { Fixture, Goal, LoadSource, Match, MatchState, SquadPlayer } from './types'

/**
 * LiveScore's public feed, used for Ekstraklasa only, which ESPN lacks. Like
 * ESPN's it needs no key and is undocumented, so a failure means "ask the
 * admin". It has no club squads; each match's lineup (with substitutes) stands
 * in for one.
 */

const BASE_URL = 'https://prod-public-api.livescore.com/v1/api/app'
const LEAGUE = 'pol.1'

/** For what rarely changes: lineups, and the goals of a match that is over. */
const SETTLED_CACHE: RequestInit = { next: { revalidate: 10 * 60 } }

/** Incident types (`IT`) that are goals. Others are cards, assists, VAR, missed penalties. */
const GOAL = 36
const PENALTY_GOAL = 37
const OWN_GOAL = 39
const GOAL_TYPES = [GOAL, PENALTY_GOAL, OWN_GOAL]

interface RawTeam {
  ID: string
  Nm: string
}

interface RawEvent {
  Eid: string
  /** Kick-off as yyyymmddhhmmss. */
  Esd: number
  /** `NS`, `FT`, `HT`, a minute such as `67'`, or a reason it was not played. */
  Eps: string
  Tr1?: string
  Tr2?: string
  /** Home side. */
  T1: RawTeam[]
  /** Away side. */
  T2: RawTeam[]
}

interface RawIncident {
  IT?: number
  ID?: string
  /** Score after the incident. */
  Sc?: [number, number]
  /** A goal and its assist come wrapped together. */
  Incs?: RawIncident[]
}

interface RawLineup {
  /** 1 for the home side, 2 for the away side. */
  Tnb: number
  Ps?: Array<{ Pid: string; Fn?: string; Ln?: string; Snm?: string }>
}

function parseKickoff(esd: number): Date {
  const [, y, mo, d, h, mi, s] = String(esd).match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$/) ?? []
  return new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`)
}

function parseState(eps: string): MatchState {
  if (eps === 'FT') return 'finished'
  if (eps === 'NS') return 'scheduled'
  if (eps === 'HT' || /^\d+/.test(eps)) return 'live'
  return 'void'
}

function parseGoals(incidents: Record<string, RawIncident[]> = {}): Goal[] {
  const goals: Goal[] = []
  let total = 0
  for (const incident of Object.values(incidents).flat().flatMap((entry) => entry.Incs ?? [entry])) {
    if (!incident.ID || !incident.Sc || !GOAL_TYPES.includes(incident.IT ?? 0)) continue
    // A goal struck off by VAR can stay listed, but it leaves the score as it was.
    const totalAfter = incident.Sc[0] + incident.Sc[1]
    if (totalAfter <= total) continue
    total = totalAfter
    goals.push({ playerId: incident.ID, ownGoal: incident.IT === OWN_GOAL })
  }
  return goals
}

async function fetchMatchDetails(event: RawEvent, state: MatchState) {
  const [{ Incs }, { Lu = [] }] = await Promise.all([
    fetchJson<{ Incs?: Record<string, RawIncident[]> }>(
      `${BASE_URL}/incidents/soccer/${event.Eid}?locale=en`,
      state === 'finished' ? SETTLED_CACHE : { cache: 'no-store' }
    ),
    fetchJson<{ Lu?: RawLineup[] }>(`${BASE_URL}/lineups/soccer/${event.Eid}?locale=en`, SETTLED_CACHE),
  ])
  const lineups = Lu.map((lineup) => ({
    teamId: (lineup.Tnb === 1 ? event.T1 : event.T2)[0].ID,
    players: (lineup.Ps ?? []).map(
      (player): SquadPlayer => ({
        id: player.Pid,
        name: [player.Fn, player.Ln].filter(Boolean).join(' ') || player.Snm || '',
      })
    ),
  }))
  return { goals: parseGoals(Incs), lineups }
}

/** Ekstraklasa matches that kick off between `start` and `end`. */
async function fetchEvents(start: Date, end: Date): Promise<Array<{ event: RawEvent; fixture: Fixture }>> {
  // The whole season in one answer; the trailing 0 asks for kick-offs in UTC.
  const season = await fetchJson<{ Stages?: Array<{ Events?: RawEvent[] }> }>(
    `${BASE_URL}/stage/soccer/poland/ekstraklasa/0?locale=en`,
    { cache: 'no-store' }
  )
  return (season.Stages ?? [])
    .flatMap((stage) => stage.Events ?? [])
    .map((event) => ({
      event,
      fixture: {
        id: event.Eid,
        league: LEAGUE,
        state: parseState(event.Eps),
        kickoff: parseKickoff(event.Esd),
        teamIds: [event.T1[0].ID, event.T2[0].ID],
        sides: [
          { teamId: event.T1[0].ID, name: event.T1[0].Nm, home: true },
          { teamId: event.T2[0].ID, name: event.T2[0].Nm, home: false },
        ],
      },
    }))
    .filter(({ fixture }) => fixture.kickoff >= start && fixture.kickoff <= end)
}

export async function fetchLivescoreFixtures(start: Date, end: Date): Promise<Fixture[]> {
  return (await fetchEvents(start, end)).map(({ fixture }) => fixture)
}

export const loadLivescore: LoadSource = async (clubs, start, end) => {
  const wanted = new Set(clubs.map((club) => club.teamId))
  const events = (await fetchEvents(start, end)).filter(({ fixture }) =>
    fixture.teamIds.some((teamId) => wanted.has(teamId))
  )

  const squads = new Map<string, SquadPlayer[]>()
  const matches = await Promise.all(
    events.map(async ({ event, fixture }): Promise<Match> => {
      if (fixture.state !== 'finished' && fixture.state !== 'live') return { ...fixture, goals: [], score: null }
      try {
        const { goals, lineups } = await fetchMatchDetails(event, fixture.state)
        lineups.forEach(({ teamId, players }) => players.length > 0 && squads.set(teamId, players))
        return { ...fixture, goals, score: Number(event.Tr1) + Number(event.Tr2) }
      } catch (error) {
        console.error('auto-goals: match unavailable', error)
        return { ...fixture, goals: [], score: null }
      }
    })
  )
  return { matches, squads }
}
