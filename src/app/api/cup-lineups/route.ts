import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { auth, clerkClient } from '@clerk/nextjs/server'
import { resolveUserNames } from '@/utils/name-resolver'
import { validateLineup } from '@/utils/validation'
import { assertLeagueMutableByCupGameweek } from '@/lib/auth-helpers'
import { deadlinePassedMessage, getLineupDeadline, isPastDeadline } from '@/lib/lineup-deadline'

/**
 * GET /api/cup-lineups?cupGameweekId=xxx
 * Fetch cup lineup for current manager and cup gameweek
 */
export async function GET(request: NextRequest) {
  try {
    const { userId } = await auth()
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const cupGameweekId = searchParams.get('cupGameweekId')

    if (!cupGameweekId) {
      return NextResponse.json({ error: 'cupGameweekId is required' }, { status: 400 })
    }

    // Get user record
    let { data: userRecord } = await supabaseAdmin
      .from('users')
      .select('id, email')
      .eq('clerk_id', userId)
      .single()

    if (!userRecord) {
      // Create user if doesn't exist (same pattern as league lineups)
      try {
        const client = await clerkClient()
        const clerkUser = await client.users.getUser(userId)
        const email = clerkUser.emailAddresses[0]?.emailAddress || ''
        const { firstName, lastName } = resolveUserNames({
          email,
          first_name: clerkUser.firstName || undefined,
          last_name: clerkUser.lastName || undefined,
          username: clerkUser.username || undefined
        })

        const { data: newUser, error: insertError } = await supabaseAdmin
          .from('users')
          .insert({
            clerk_id: userId,
            email,
            first_name: firstName,
            last_name: lastName,
            is_admin: false, // no global admin: rights are per-league via league_admins
          })
          .select('id, email')
          .single()

        if (insertError) {
          return NextResponse.json({ error: 'Failed to create user' }, { status: 500 })
        }

        userRecord = newUser
      } catch (clerkError) {
        return NextResponse.json({ error: 'Failed to authenticate user' }, { status: 500 })
      }
    }

    // Get cup lineup for this manager and cup gameweek
    const { data: cupLineup, error } = await supabaseAdmin
      .from('cup_lineups')
      .select(`
        *,
        cup_gameweeks (
          *,
          gameweeks (
            id,
            week,
            start_date,
            end_date,
            lock_date,
            is_completed
          )
        )
      `)
      .eq('manager_id', userRecord.id)
      .eq('cup_gameweek_id', cupGameweekId)
      .single()

    if (error && error.code !== 'PGRST116') { // PGRST116 = no rows found
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ cupLineup: cupLineup || null })
  } catch (error) {
    console.error('Error fetching cup lineup:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * POST /api/cup-lineups
 * Create or update cup lineup
 * Body: { cupGameweekId: string, playerIds: string[] }
 */
export async function POST(request: NextRequest) {
  try {
    const { userId } = await auth()
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { cupGameweekId, playerIds } = await request.json()

    if (!cupGameweekId || !Array.isArray(playerIds)) {
      return NextResponse.json({ error: 'cupGameweekId and playerIds array are required' }, { status: 400 })
    }

    const mutable = await assertLeagueMutableByCupGameweek(cupGameweekId)
    if (!mutable.ok) {
      return NextResponse.json({ error: mutable.error }, { status: mutable.status })
    }

    // Get user record
    let { data: userRecord } = await supabaseAdmin
      .from('users')
      .select('id, email')
      .eq('clerk_id', userId)
      .single()

    if (!userRecord) {
      // Create user if doesn't exist
      try {
        const client = await clerkClient()
        const clerkUser = await client.users.getUser(userId)
        const email = clerkUser.emailAddresses[0]?.emailAddress || ''
        const { firstName, lastName } = resolveUserNames({
          email,
          first_name: clerkUser.firstName || undefined,
          last_name: clerkUser.lastName || undefined,
          username: clerkUser.username || undefined
        })

        const { data: newUser, error: insertError } = await supabaseAdmin
          .from('users')
          .insert({
            clerk_id: userId,
            email,
            first_name: firstName,
            last_name: lastName,
            is_admin: false, // no global admin: rights are per-league via league_admins
          })
          .select('id, email')
          .single()

        if (insertError) {
          return NextResponse.json({ error: 'Failed to create user' }, { status: 500 })
        }

        userRecord = newUser
      } catch (clerkError) {
        return NextResponse.json({ error: 'Failed to authenticate user' }, { status: 500 })
      }
    }

    // Check if cup gameweek is locked via league gameweek and get league info
    const { data: cupGameweek } = await supabaseAdmin
      .from('cup_gameweeks')
      .select(`
        *,
        gameweeks (
          lock_date,
          league_id,
          leagues:league_id (
            name
          )
        ),
        cups (
          league_id,
          leagues:league_id (
            name
          )
        )
      `)
      .eq('id', cupGameweekId)
      .single()

    if (!cupGameweek) {
      return NextResponse.json({ error: 'Cup gameweek not found' }, { status: 404 })
    }

    const deadline = await getLineupDeadline(cupGameweek.league_gameweek_id, userRecord.id)
    if (isPastDeadline(deadline)) {
      return NextResponse.json({ error: deadlinePassedMessage(deadline) }, { status: 400 })
    }

    // Check if manager has a cup match in this cup gameweek
    // (prevents eliminated managers from submitting cup lineups)
    const { data: managerCupMatch } = await supabaseAdmin
      .from('cup_matches')
      .select('id')
      .eq('cup_gameweek_id', cupGameweekId)
      .or(`home_manager_id.eq.${userRecord.id},away_manager_id.eq.${userRecord.id}`)
      .limit(1)
      .maybeSingle()

    if (!managerCupMatch) {
      return NextResponse.json(
        { error: 'Nie uczestniczysz w tej kolejce pucharowej' },
        { status: 403 }
      )
    }

    // Get league name from cup or gameweek
    const leagueId = (cupGameweek.cups as any)?.league_id || (cupGameweek.gameweeks as any)?.league_id

    // Validate lineup if playerIds provided
    if (playerIds.length > 0) {
      // CRITICAL: Filter by league to prevent cross-league player confusion
      const { data: players } = await supabaseAdmin
        .from('players')
        .select('*')
        .in('id', playerIds)
        .eq('league_id', leagueId)

      if (players) {
        const validation = validateLineup(players)
        if (!validation.isValid) {
          return NextResponse.json({ error: validation.errors.join(', ') }, { status: 400 })
        }
      }
    }

    // Create or update cup lineup
    const { data: cupLineup, error } = await supabaseAdmin
      .from('cup_lineups')
      .upsert({
        manager_id: userRecord.id,
        cup_gameweek_id: cupGameweekId,
        player_ids: playerIds,
        is_locked: false,
        total_goals: 0,
        is_from_default: false
      }, {
        onConflict: 'manager_id,cup_gameweek_id'
      })
      .select('*')
      .single()

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    // Log cup lineup change to history table
    await supabaseAdmin
      .from('cup_lineup_history')
      .insert({
        manager_id: userRecord.id,
        cup_gameweek_id: cupGameweekId,
        player_ids: playerIds
      })

    return NextResponse.json({ cupLineup })
  } catch (error) {
    console.error('Error creating/updating cup lineup:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
