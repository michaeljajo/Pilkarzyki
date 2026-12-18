import { supabaseAdmin } from '@/lib/supabase'
import { getLineupDeadlines, type LineupDeadline } from '@/lib/lineup-deadline'
import { loadSubscribedUserIds, sendPushToUser, type PushPayload } from '@/lib/push'
import {
  LEAGUE_TIME_ZONE,
  formatTimeInLeagueZone,
  parseCalendarDate,
  zonedWallClockToUtc,
} from '@/utils/gameweek-schedule'

/**
 * Reminds managers who have not saved a lineup, at 16:00 Warsaw time on the
 * day the gameweek starts: Friday, or whichever day a gameweek starts on.
 */

const REMIND_AT = { hour: 16, minute: 0 }
const DAY_MS = 24 * 60 * 60 * 1000

/** 16:00 in Warsaw on the gameweek's first day. No deadline is earlier than start_date. */
export function reminderTime(startDate: string): Date {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: LEAGUE_TIME_ZONE }).format(new Date(startDate))
  const date = parseCalendarDate(day)
  if (!date) throw new Error(`lineup reminders: cannot read the day of ${startDate}`)
  return zonedWallClockToUtc(date, REMIND_AT.hour, REMIND_AT.minute)
}

/** From 16:00 until the manager's own deadline, so a run that failed can be repeated. */
export function isReminderDue(startDate: string, deadlineAt: string, now: Date): boolean {
  return now >= reminderTime(startDate) && now < new Date(deadlineAt)
}

export function buildReminder(input: {
  leagueId: string
  gameweek: { id: string; week: number }
  deadline: LineupDeadline
}): PushPayload {
  const { leagueId, gameweek, deadline } = input
  const club = deadline.club ? ` (${deadline.club})` : ''
  return {
    title: `⏰ Ustaw skład na kolejkę ${gameweek.week}`,
    body: `Skład zamyka się o ${formatTimeInLeagueZone(new Date(deadline.at))}${club}.`,
    url: `/leagues/${leagueId}/squad`,
    tag: `lineup_reminder:${gameweek.id}`,
  }
}

interface Gameweek {
  id: string
  league_id: string
  week: number
  start_date: string
}

function unwrap<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message)
  return result.data as T
}

async function remindForGameweek(gameweek: Gameweek, subscribers: Set<string>, now: Date): Promise<void> {
  const [squads, lineups] = await Promise.all([
    supabaseAdmin.from('squads').select('manager_id').eq('league_id', gameweek.league_id).then(unwrap),
    supabaseAdmin.from('lineups').select('manager_id').eq('gameweek_id', gameweek.id).then(unwrap),
  ])
  // A saved lineup is enough, whatever is still missing in the cup.
  const hasLineup = new Set(lineups.map((row) => row.manager_id as string))
  const withoutLineup = squads
    .map((squad) => squad.manager_id as string)
    .filter((id) => subscribers.has(id) && !hasLineup.has(id))
  if (withoutLineup.length === 0) return

  const deadlineOf = await getLineupDeadlines(gameweek.id)
  await Promise.all(
    withoutLineup.map(async (managerId) => {
      const deadline = deadlineOf(managerId)
      if (!isReminderDue(gameweek.start_date, deadline.at, now)) return
      const payload = buildReminder({ leagueId: gameweek.league_id, gameweek, deadline })
      await sendPushToUser(managerId, payload, { kind: 'lineup_reminder', refKey: gameweek.id })
    })
  )
}

/** Sends every reminder that is due and has not been sent yet. */
export async function sendDueLineupReminders(now: Date): Promise<void> {
  // A gameweek starts at most a day after its reminder, and no deadline is later than lock_date.
  const gameweeks = unwrap(
    await supabaseAdmin
      .from('gameweeks')
      .select('id, league_id, week, start_date, leagues!inner(is_active)')
      .eq('is_completed', false)
      .eq('leagues.is_active', true)
      .lte('start_date', new Date(now.getTime() + DAY_MS).toISOString())
      .gt('lock_date', now.toISOString())
  ).filter((gameweek) => now >= reminderTime(gameweek.start_date))
  if (gameweeks.length === 0) return
  const subscribers = await loadSubscribedUserIds()
  if (subscribers.size === 0) return

  for (const gameweek of gameweeks) {
    try {
      await remindForGameweek(gameweek, subscribers, now)
    } catch (cause) {
      console.error(`lineup reminders: gameweek ${gameweek.id} failed`, cause)
    }
  }
}
