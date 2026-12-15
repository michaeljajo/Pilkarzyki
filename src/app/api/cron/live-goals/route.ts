import { NextResponse } from 'next/server'
import { updateDueGameweeks } from '@/lib/live-goals'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

/**
 * Called every minute by the database's scheduler (migration 037), because
 * Vercel's free plan only runs daily jobs.
 *
 * Open on purpose, so no secret has to live in the database: it takes no input,
 * returns nothing about the league and does no more work than its own schedule
 * (`gameweeks.goals_check_at`) allows, however often it is called.
 */
export async function POST() {
  try {
    const result = await updateDueGameweeks()
    return NextResponse.json(result, { status: result.failed > 0 ? 502 : 200 })
  } catch (error) {
    console.error('[Cron] live goals failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
