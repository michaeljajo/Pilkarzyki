import { NextResponse } from 'next/server'
import { sendDueLineupReminders } from '@/lib/lineup-reminders'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

/**
 * Called every minute by the database's scheduler (migration 040) from shortly
 * before a gameweek starts until it locks.
 *
 * Open on purpose, like live-goals: it takes no input, returns nothing about
 * the league, and reminds a manager only once however often it is called.
 */
export async function POST() {
  try {
    await sendDueLineupReminders(new Date())
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('[Cron] lineup reminders failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
