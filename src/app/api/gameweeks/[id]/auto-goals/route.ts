import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { supabaseAdmin } from '@/lib/supabase'
import { assertLeagueMutableByGameweek, requireLeagueAdminByGameweek } from '@/lib/auth-helpers'
import { updateLiveGoals } from '@/lib/live-goals'

/**
 * POST /api/gameweeks/[id]/auto-goals
 * Brings the gameweek's automatic results up to date and returns, by player id,
 * why the admin has to enter somebody by hand. Also the fallback should the
 * minute-by-minute schedule ever stop.
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { userId } = await auth()
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id: gameweekId } = await params
    const admin = await requireLeagueAdminByGameweek(userId, gameweekId)
    if (!admin.ok) {
      return NextResponse.json({ error: admin.error }, { status: admin.status })
    }
    const mutable = await assertLeagueMutableByGameweek(gameweekId)
    if (!mutable.ok) {
      return NextResponse.json({ error: mutable.error }, { status: mutable.status })
    }

    const { data: gameweek, error } = await supabaseAdmin
      .from('gameweeks')
      .select('id, league_id, week, start_date, end_date, league_start_dates, is_completed')
      .eq('id', gameweekId)
      .single()
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }
    if (gameweek.is_completed || new Date() < new Date(gameweek.start_date)) {
      return NextResponse.json({ error: 'Kolejka nie jest w toku.' }, { status: 409 })
    }

    const { issues } = await updateLiveGoals(gameweek)
    return NextResponse.json({ issues })
  } catch (error) {
    console.error('Error updating auto goals:', error)
    return NextResponse.json({ error: 'Nie udało się pobrać wyników automatycznych' }, { status: 500 })
  }
}
