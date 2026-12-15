import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { auth, clerkClient } from '@clerk/nextjs/server'
import { resolveUserNames } from '@/utils/name-resolver'
import { resolveNextRoundPlaceholders } from '@/utils/knockout-winner'
import { assertLeagueMutableByCupGameweek } from '@/lib/auth-helpers'
import { deadlinePassedMessage, getLineupDeadline, isPastDeadline } from '@/lib/lineup-deadline'

/**
 * POST /api/cup-penalty-lineups
 * Create or update penalty lineup for a knockout decider cup gameweek.
 * Body: { cupGameweekId: string, playerIds: string[] }
 *
 * Validation:
 * - Max 8 players, no duplicates
 * - Goals default to {0,0,0,0,0,0,0,0} (only admin sets actual results)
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

    // Validate: max 8, no duplicates
    if (playerIds.length > 8) {
      return NextResponse.json({ error: 'Maksymalnie 8 wykonawców rzutów karnych' }, { status: 400 })
    }

    const uniqueIds = new Set(playerIds)
    if (uniqueIds.size !== playerIds.length) {
      return NextResponse.json({ error: 'Zawodnicy nie mogą się powtarzać' }, { status: 400 })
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

    // Verify cup gameweek is a knockout decider
    const { data: cupGameweek } = await supabaseAdmin
      .from('cup_gameweeks')
      .select(`
        *,
        gameweeks (
          lock_date
        )
      `)
      .eq('id', cupGameweekId)
      .single()

    if (!cupGameweek) {
      return NextResponse.json({ error: 'Cup gameweek not found' }, { status: 404 })
    }

    const isKnockoutDecider = cupGameweek.stage !== 'group_stage' &&
      (cupGameweek.leg === 2 || cupGameweek.stage === 'final')

    if (!isKnockoutDecider) {
      return NextResponse.json(
        { error: 'Penalty lineups are only allowed for knockout decider gameweeks' },
        { status: 400 }
      )
    }

    // Check lock date
    const deadline = await getLineupDeadline(cupGameweek.league_gameweek_id, userRecord.id)
    if (isPastDeadline(deadline)) {
      return NextResponse.json({ error: deadlinePassedMessage(deadline) }, { status: 400 })
    }

    // Check if manager has a cup match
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

    // Upsert penalty lineup (goals default to zeros)
    const { data: penaltyLineup, error } = await supabaseAdmin
      .from('cup_penalty_lineups')
      .upsert({
        manager_id: userRecord.id,
        cup_gameweek_id: cupGameweekId,
        player_ids: playerIds,
        goals: [0, 0, 0, 0, 0]
      }, {
        onConflict: 'manager_id,cup_gameweek_id'
      })
      .select('*')
      .single()

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ penaltyLineup })
  } catch (error) {
    console.error('Error creating/updating penalty lineup:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * PUT /api/cup-penalty-lineups
 * Admin sets penalty results (goals scored/missed per taker).
 * Body: { cupGameweekId: string, managerId: string, goals: number[] }
 */
export async function PUT(request: NextRequest) {
  try {
    const { userId } = await auth()
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Verify admin
    const { data: adminUser } = await supabaseAdmin
      .from('users')
      .select('id, is_admin')
      .eq('clerk_id', userId)
      .single()

    if (!adminUser?.is_admin) {
      return NextResponse.json({ error: 'Admin access required' }, { status: 403 })
    }

    const { cupGameweekId, managerId, goals } = await request.json()

    if (!cupGameweekId || !managerId || !Array.isArray(goals)) {
      return NextResponse.json({ error: 'cupGameweekId, managerId, and goals array are required' }, { status: 400 })
    }

    // Validate goals: each must be 0 or 1
    if (goals.some((g: number) => g !== 0 && g !== 1)) {
      return NextResponse.json({ error: 'Each goal must be 0 (missed) or 1 (scored)' }, { status: 400 })
    }

    const mutable = await assertLeagueMutableByCupGameweek(cupGameweekId)
    if (!mutable.ok) {
      return NextResponse.json({ error: mutable.error }, { status: mutable.status })
    }

    // Update penalty lineup goals
    const { data: penaltyLineup, error } = await supabaseAdmin
      .from('cup_penalty_lineups')
      .update({ goals })
      .eq('manager_id', managerId)
      .eq('cup_gameweek_id', cupGameweekId)
      .select('*')
      .single()

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    if (!penaltyLineup) {
      return NextResponse.json({ error: 'Penalty lineup not found' }, { status: 404 })
    }

    // Calculate total penalty score and update cup match
    const penaltyScore = goals.reduce((sum: number, g: number) => sum + g, 0)

    // Find the cup match for this manager in this gameweek
    const { data: cupMatch } = await supabaseAdmin
      .from('cup_matches')
      .select('id, home_manager_id, away_manager_id')
      .eq('cup_gameweek_id', cupGameweekId)
      .or(`home_manager_id.eq.${managerId},away_manager_id.eq.${managerId}`)
      .limit(1)
      .maybeSingle()

    if (cupMatch) {
      // Fetch full match data to check if penalties are applicable (aggregate must be tied after ET)
      const { data: fullMatch } = await supabaseAdmin
        .from('cup_matches')
        .select('home_score, away_score, stage, leg, cup_gameweek_id')
        .eq('id', cupMatch.id)
        .single()

      let aggregateTiedAfterET = false
      if (fullMatch) {
        if (fullMatch.stage === 'final') {
          // Single leg: check if score (including ET if applicable) is tied
          aggregateTiedAfterET = (fullMatch.home_score || 0) === (fullMatch.away_score || 0)
        } else if (fullMatch.leg === 2) {
          // Two legs: fetch leg 1 and compute aggregate
          const { data: cupGw } = await supabaseAdmin
            .from('cup_gameweeks')
            .select('cup_id')
            .eq('id', fullMatch.cup_gameweek_id)
            .single()

          if (cupGw) {
            const { data: allCupGws } = await supabaseAdmin
              .from('cup_gameweeks')
              .select('id')
              .eq('cup_id', cupGw.cup_id)

            const allCupGwIds = allCupGws?.map(g => g.id) || []

            const { data: leg1Matches } = await supabaseAdmin
              .from('cup_matches')
              .select('home_score, away_score, home_manager_id, away_manager_id')
              .in('cup_gameweek_id', allCupGwIds)
              .eq('stage', fullMatch.stage)
              .eq('leg', 1)

            const leg1 = leg1Matches?.find(m =>
              m.home_manager_id === cupMatch.away_manager_id &&
              m.away_manager_id === cupMatch.home_manager_id
            ) || leg1Matches?.[0]

            if (leg1) {
              let aggHome: number, aggAway: number
              if (cupMatch.home_manager_id === leg1.away_manager_id) {
                aggHome = (fullMatch.home_score || 0) + (leg1.away_score || 0)
                aggAway = (fullMatch.away_score || 0) + (leg1.home_score || 0)
              } else {
                aggHome = (fullMatch.home_score || 0) + (leg1.home_score || 0)
                aggAway = (fullMatch.away_score || 0) + (leg1.away_score || 0)
              }
              aggregateTiedAfterET = aggHome === aggAway
            }
          }
        }
      }

      const isHome = cupMatch.home_manager_id === managerId
      const updateField = isHome ? 'home_penalty_score' : 'away_penalty_score'

      if (aggregateTiedAfterET) {
        await supabaseAdmin
          .from('cup_matches')
          .update({ [updateField]: penaltyScore })
          .eq('id', cupMatch.id)

        // After saving penalty score, check if both sides have penalties and determine winner
        const { data: updatedMatch } = await supabaseAdmin
          .from('cup_matches')
          .select('home_manager_id, away_manager_id, home_penalty_score, away_penalty_score, cup_gameweek_id')
          .eq('id', cupMatch.id)
          .single()

        if (updatedMatch &&
            updatedMatch.home_penalty_score != null &&
            updatedMatch.away_penalty_score != null) {
          let winnerId: string | null = null
          if (updatedMatch.home_penalty_score > updatedMatch.away_penalty_score) {
            winnerId = updatedMatch.home_manager_id
          } else if (updatedMatch.away_penalty_score > updatedMatch.home_penalty_score) {
            winnerId = updatedMatch.away_manager_id
          }

          if (winnerId) {
            await supabaseAdmin
              .from('cup_matches')
              .update({ winner_id: winnerId })
              .eq('id', cupMatch.id)

            // Get cup_id and auto-resolve next-round placeholders
            const { data: cupGwForResolve } = await supabaseAdmin
              .from('cup_gameweeks')
              .select('cup_id')
              .eq('id', updatedMatch.cup_gameweek_id)
              .single()

            if (cupGwForResolve) {
              try {
                await resolveNextRoundPlaceholders(cupGwForResolve.cup_id)
              } catch (resolveError) {
                console.error('Error resolving next-round placeholders:', resolveError)
              }
            }
          }
        }
      } else {
        // Clear penalty score — aggregate not tied, penalties not applicable
        await supabaseAdmin
          .from('cup_matches')
          .update({ [updateField]: null })
          .eq('id', cupMatch.id)
      }
    }

    return NextResponse.json({ penaltyLineup })
  } catch (error) {
    console.error('Error updating penalty results:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
