import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { supabaseAdmin } from '@/lib/supabase'
import { notifyAfterResponse } from '@/lib/match-notifications'
import { assertLeagueMutableByResult, requireLeagueAdminByResult } from '@/lib/auth-helpers'

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  try {
    const { userId } = await auth()
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const admin = await requireLeagueAdminByResult(userId, id)
    if (!admin.ok) {
      return NextResponse.json({ error: admin.error }, { status: admin.status })
    }

    const mutable = await assertLeagueMutableByResult(id)
    if (!mutable.ok) {
      return NextResponse.json({ error: mutable.error }, { status: mutable.status })
    }

    const { data: deleted, error } = await supabaseAdmin
      .from('results')
      .delete()
      .eq('id', id)
      .select('gameweek_id')

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    for (const { gameweek_id } of deleted) notifyAfterResponse(gameweek_id)

    return NextResponse.json({ message: 'Result deleted successfully' })
  } catch (error) {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}