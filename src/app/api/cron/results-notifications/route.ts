import { NextResponse } from 'next/server'
import { notifyRecentlyClosedGameweeks } from '@/lib/match-notifications'
import { isQuietHour } from '@/utils/gameweek-schedule'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

/**
 * Called by the database's scheduler at 8:00 (migration 040). Most results are
 * sent as soon as a match is over; this covers matches that only became final
 * when the gameweek was closed during the night.
 *
 * Open on purpose, like live-goals: it takes no input, returns nothing about
 * the league, sends each result once, and does nothing at night.
 */
export async function POST() {
  if (isQuietHour(new Date())) return NextResponse.json({ ok: true })
  try {
    await notifyRecentlyClosedGameweeks()
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('[Cron] results notifications failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
