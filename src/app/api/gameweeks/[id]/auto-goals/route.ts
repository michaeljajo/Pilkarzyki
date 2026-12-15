import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { supabaseAdmin } from '@/lib/supabase'
import { requireLeagueAdminByGameweek } from '@/lib/auth-helpers'
import { fetchAutoGoals } from '@/lib/auto-goals'
import { loadFieldedPlayers } from '@/lib/auto-goals/fielded-players'

/**
 * GET /api/gameweeks/[id]/auto-goals
 * Suggested goals for everyone fielded in the gameweek, plus the reason when a
 * player has to be entered by hand. Admin-only and read-only: results are
 * still written by the admin through PUT /api/gameweeks/[id]/lineups.
 */
export async function GET(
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

    const { data: gameweek, error } = await supabaseAdmin
      .from('gameweeks')
      .select('start_date, end_date')
      .eq('id', gameweekId)
      .single()
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    const players = await loadFieldedPlayers(gameweekId)
    const results = await fetchAutoGoals(
      players,
      new Date(gameweek.start_date),
      new Date(gameweek.end_date)
    )
    return NextResponse.json({ results })
  } catch (error) {
    console.error('Error fetching auto goals:', error)
    return NextResponse.json({ error: 'Nie udało się pobrać wyników automatycznych' }, { status: 500 })
  }
}
