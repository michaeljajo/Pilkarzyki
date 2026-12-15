/**
 * Compares the automatic goal suggestions with what the admin entered for past
 * gameweeks. Read-only. Run it after changing src/lib/auto-goals, or when the
 * suggestions look wrong.
 *
 *   npx tsx --env-file=.env.local scripts/verify-auto-goals.ts WNC         # latest
 *   npx tsx --env-file=.env.local scripts/verify-auto-goals.ts WNC 6 10 14
 *   npx tsx --env-file=.env.local scripts/verify-auto-goals.ts WNC all     # whole season
 *
 * Squads are today's, so older gameweeks flag players who have since moved.
 */
import { fetchAutoGoals } from '../src/lib/auto-goals'
import { loadFieldedPlayers } from '../src/lib/auto-goals/fielded-players'
import { supabaseAdmin } from '../src/lib/supabase'

const REQUEST_GAP_MS = 400
const FEEDS = ['https://site.api.espn.com/', 'https://prod-public-api.livescore.com/']

/**
 * The feeds block bursts, and several gameweeks share most squads: space requests
 * out and fetch each address once per run.
 */
function paceRequests() {
  const realFetch = globalThis.fetch
  const answers = new Map<string, Promise<Response>>()
  let nextStart = 0

  globalThis.fetch = async (input, init) => {
    const url = String(input)
    if (!FEEDS.some((feed) => url.startsWith(feed))) return realFetch(input, init)
    if (!answers.has(url)) {
      const wait = Math.max(0, nextStart - Date.now())
      nextStart = Date.now() + wait + REQUEST_GAP_MS
      answers.set(url, new Promise((resolve) => setTimeout(resolve, wait)).then(() => realFetch(input, init)))
    }
    return (await answers.get(url)!).clone()
  }
}

async function main() {
  const [leagueName, ...weekArgs] = process.argv.slice(2)
  if (!leagueName) throw new Error('Usage: verify-auto-goals.ts <league name> [all | week ...]')
  const wholeSeason = weekArgs[0] === 'all'
  const weeks = wholeSeason ? [] : weekArgs.map(Number)
  paceRequests()

  const { data: gameweeks, error } = await supabaseAdmin
    .from('gameweeks')
    .select('id, week, start_date, end_date, leagues!inner(name)')
    .eq('leagues.name', leagueName)
    .eq('is_completed', true)
    .order('week', { ascending: false })
  if (error) throw new Error(error.message)

  let selected = gameweeks.slice(0, 1)
  if (wholeSeason) selected = gameweeks
  else if (weeks.length > 0) selected = gameweeks.filter((gw) => weeks.includes(gw.week))
  if (selected.length === 0) throw new Error('No matching completed gameweek')

  let wrong = 0
  for (const gameweek of selected) {
    const players = await loadFieldedPlayers(gameweek.id)
    const { data: entered, error: resultsError } = await supabaseAdmin
      .from('results')
      .select('player_id, goals, own_goals')
      .eq('gameweek_id', gameweek.id)
    if (resultsError) throw new Error(resultsError.message)

    const { results: suggestions } = await fetchAutoGoals(players, new Date(gameweek.start_date), new Date(gameweek.end_date))
    const enteredById = new Map(entered.map((row) => [row.player_id as string, row]))

    let same = 0
    const different: string[] = []
    const flagged: string[] = []
    for (const player of players) {
      const label = `${player.name} ${player.surname} (${player.club})`
      const auto = suggestions[player.id]
      const admin = enteredById.get(player.id) ?? { goals: 0, own_goals: 0 }
      if (auto.issue) flagged.push(`${label}: ${auto.issue} [admin ${admin.goals}/${admin.own_goals}]`)
      else if (auto.goals === admin.goals && auto.own_goals === admin.own_goals) same++
      else different.push(`${label}: admin ${admin.goals}/${admin.own_goals}, auto ${auto.goals}/${auto.own_goals}`)
    }
    wrong += different.length

    console.log(`\nGameweek ${gameweek.week}: ${same} same, ${different.length} different, ${flagged.length} flagged`)
    different.forEach((line) => console.log(`  DIFFERENT ${line}`))
    flagged.forEach((line) => console.log(`  flagged   ${line}`))
  }
  if (wrong > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
