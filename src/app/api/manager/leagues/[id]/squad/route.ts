import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { auth } from '@clerk/nextjs/server'
import { getOrCreateUser } from '@/lib/user-manager'
import { requireLeagueAdmin } from '@/lib/auth-helpers'
import { getLineupDeadline, isPastDeadline } from '@/lib/lineup-deadline'
import { loadNextMatches } from '@/lib/club-kickoffs'
import { applyDefaultLineupsForGameweek } from '@/lib/apply-default-lineups'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { userId } = await auth()
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const resolvedParams = await params
    const leagueId = resolvedParams.id

    // Check if managerId is provided (admin use case)
    const { searchParams } = new URL(request.url)
    const managerId = searchParams.get('managerId')

    // If managerId is provided, use that for fetching squad
    // Otherwise, use current user's ID
    let targetUserId: string | null = null

    if (managerId) {
      // Another manager's squad and lineups are for the league's admins only
      const admin = await requireLeagueAdmin(userId, leagueId)
      if (!admin.ok) {
        return NextResponse.json({ error: admin.error }, { status: admin.status })
      }
      targetUserId = managerId
    } else {
      // Get current user record, create if doesn't exist
      const userRecord = await getOrCreateUser(userId, {
        selectFields: 'id, email',
        context: 'Manager Squad API'
      })

      targetUserId = userRecord.id
    }

    // Get league details
    const { data: league } = await supabaseAdmin
      .from('leagues')
      .select('*')
      .eq('id', leagueId)
      .single()

    if (!league) {
      return NextResponse.json({ error: 'League not found' }, { status: 404 })
    }

    // Get manager's assigned players for this league
    // CRITICAL: Filter by league to prevent cross-league player confusion
    const { data: initialPlayers, error } = await supabaseAdmin
      .from('players')
      .select('*')
      .eq('manager_id', targetUserId)
      .eq('league_id', leagueId)
      .order('position')
      .order('name')

    let players = initialPlayers


    if (error) {
      console.error('Error fetching squad:', error)
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    // If no players found and NOT admin request, try to find and fix orphaned players
    if (!players || players.length === 0) {
      if (managerId) {
        // For admin requests, just return empty array if no players found
      } else {

      // Get current user email for matching
      const currentUserEmail = (await supabaseAdmin
        .from('users')
        .select('email')
        .eq('id', targetUserId)
        .single()).data?.email || ''

      // Look for duplicate users with the same email but different IDs
      const { data: duplicateUsers } = await supabaseAdmin
        .from('users')
        .select('id, email, clerk_id, created_at')
        .eq('email', currentUserEmail)
        .neq('id', targetUserId!)


      // Also check for players assigned to ANY user with this email (including current user)
      const { data: allUsersWithEmail } = await supabaseAdmin
        .from('users')
        .select('id, email, clerk_id, created_at')
        .eq('email', currentUserEmail)


      if (allUsersWithEmail && allUsersWithEmail.length > 0) {
        const allUserIds = allUsersWithEmail.map(u => u.id)
        // CRITICAL: Filter by league to prevent cross-league player confusion
        const { data: playersForAllUsers } = await supabaseAdmin
          .from('players')
          .select('id, name, position, manager_id')
          .in('manager_id', allUserIds)
          .eq('league_id', leagueId)

      }

      // Look for players assigned to any of these duplicate user IDs
      let orphanedPlayers = []
      if (duplicateUsers && duplicateUsers.length > 0) {
        const duplicateIds = duplicateUsers.map(u => u.id)

        // CRITICAL: Filter by league to prevent cross-league player confusion
        const { data: foundPlayers } = await supabaseAdmin
          .from('players')
          .select('*')
          .in('manager_id', duplicateIds)
          .eq('league_id', leagueId)

        if (foundPlayers && foundPlayers.length > 0) {
          orphanedPlayers = foundPlayers

          // Reassign all orphaned players to current user
          const { error: updateError } = await supabaseAdmin
            .from('players')
            .update({ manager_id: targetUserId })
            .in('manager_id', duplicateIds)

          if (updateError) {
            console.error('Squad API - Error reassigning players:', updateError)
          } else {

            // Fetch the updated players
            // CRITICAL: Filter by league to prevent cross-league player confusion
            const { data: updatedPlayers } = await supabaseAdmin
              .from('players')
              .select('*')
              .eq('manager_id', targetUserId)
              .eq('league_id', leagueId)
              .order('position')
              .order('name')

            players = updatedPlayers
          }
        }
      }
      }
    }

    // Get the next incomplete gameweek for the league (sorted by week)
    const { data: currentGameweek } = await supabaseAdmin
      .from('gameweeks')
      .select('*')
      .eq('league_id', leagueId)
      .eq('is_completed', false)
      .order('week', { ascending: true })
      .limit(1)
      .single()

    // Get existing lineup if any
    let currentLineup = null
    if (currentGameweek && targetUserId) {
      const { data: lineup } = await supabaseAdmin
        .from('lineups')
        .select('*')
        .eq('manager_id', targetUserId)
        .eq('gameweek_id', currentGameweek.id)
        .single()

      currentLineup = lineup
    }

    // When this manager's lineup freezes, which may be before the gameweek does.
    const lineupDeadline =
      currentGameweek && targetUserId
        ? await getLineupDeadline(currentGameweek.id, targetUserId)
        : null

    // After the deadline, which brings the stored matches up to date. Unknown
    // ones are undefined and so drop out of the JSON.
    const nextMatchOf = currentGameweek ? await loadNextMatches(currentGameweek.id) : () => undefined

    // Get default lineup for this league
    let defaultLineup = null
    if (targetUserId) {
      const { data: defLineup } = await supabaseAdmin
        .from('default_lineups')
        .select('*')
        .eq('manager_id', targetUserId)
        .eq('league_id', leagueId)
        .single()

      defaultLineup = defLineup
    }

    // Check if there's a cup gameweek for this league gameweek
    let currentCupGameweek = null
    let currentCupLineup = null
    let cup = null
    let isEliminatedFromCup = false
    let isCupBye = false
    let isKnockoutDecider = false
    let currentCupEtLineup = null
    let currentCupPenaltyLineup = null

    if (currentGameweek) {
      // Check if league has a cup
      const { data: cupData } = await supabaseAdmin
        .from('cups')
        .select('*')
        .eq('league_id', leagueId)
        .eq('is_active', true)
        .single()

      if (cupData) {
        cup = cupData

        // Check if current league gameweek has a cup gameweek mapped to it
        const { data: cupGameweek } = await supabaseAdmin
          .from('cup_gameweeks')
          .select('*')
          .eq('cup_id', cupData.id)
          .eq('league_gameweek_id', currentGameweek.id)
          .single()

        if (cupGameweek) {
          // Check if manager actually has a cup match in this cup gameweek
          // (eliminated managers won't have matches in knockout rounds)
          const { data: managerCupMatch } = await supabaseAdmin
            .from('cup_matches')
            .select('id')
            .eq('cup_gameweek_id', cupGameweek.id)
            .or(`home_manager_id.eq.${targetUserId},away_manager_id.eq.${targetUserId}`)
            .limit(1)
            .maybeSingle()

          if (managerCupMatch) {
            currentCupGameweek = cupGameweek

            // Get existing cup lineup if any
            if (targetUserId) {
              const { data: cupLineup } = await supabaseAdmin
                .from('cup_lineups')
                .select('*')
                .eq('manager_id', targetUserId)
                .eq('cup_gameweek_id', cupGameweek.id)
                .single()

              currentCupLineup = cupLineup
            }

            // Check if this is a knockout decider (leg 2 or final)
            isKnockoutDecider = cupGameweek.stage !== 'group_stage' &&
              (cupGameweek.leg === 2 || cupGameweek.stage === 'final')

            // Fetch ET and penalty lineups for knockout deciders
            if (isKnockoutDecider && targetUserId) {
              const [etResult, penaltyResult] = await Promise.all([
                supabaseAdmin
                  .from('cup_et_lineups')
                  .select('*')
                  .eq('manager_id', targetUserId)
                  .eq('cup_gameweek_id', cupGameweek.id)
                  .maybeSingle(),
                supabaseAdmin
                  .from('cup_penalty_lineups')
                  .select('*')
                  .eq('manager_id', targetUserId)
                  .eq('cup_gameweek_id', cupGameweek.id)
                  .maybeSingle()
              ])

              currentCupEtLineup = etResult.data
              currentCupPenaltyLineup = penaltyResult.data
            }
          } else {
            // No cup match this cup gameweek. During the group stage a
            // participant simply has a bye ("Pauza") this round — they are NOT
            // eliminated. Outside the group stage, no match means eliminated.
            if (cupGameweek.stage === 'group_stage') {
              const { data: groupRow } = await supabaseAdmin
                .from('cup_groups')
                .select('id')
                .eq('cup_id', cupData.id)
                .eq('manager_id', targetUserId)
                .limit(1)
                .maybeSingle()
              if (groupRow) {
                isCupBye = true
              } else {
                isEliminatedFromCup = true
              }
            } else {
              isEliminatedFromCup = true
            }
          }
        }
      }
    }

    // Past his deadline a manager without a lineup plays his default. Apply it
    // now rather than leave the page empty until the nightly job runs.
    const missesLineup = !currentLineup || (currentCupGameweek && !currentCupLineup)
    if (league.is_active && missesLineup && lineupDeadline && isPastDeadline(lineupDeadline)) {
      await applyDefaultLineupsForGameweek(currentGameweek, targetUserId!)

      const [lineupResult, cupLineupResult] = await Promise.all([
        supabaseAdmin
          .from('lineups')
          .select('*')
          .eq('manager_id', targetUserId)
          .eq('gameweek_id', currentGameweek.id)
          .maybeSingle(),
        currentCupGameweek
          ? supabaseAdmin
              .from('cup_lineups')
              .select('*')
              .eq('manager_id', targetUserId)
              .eq('cup_gameweek_id', currentCupGameweek.id)
              .maybeSingle()
          : { data: null },
      ])
      currentLineup = lineupResult.data
      currentCupLineup = cupLineupResult.data
    }

    // Get default cup lineup if cup exists and manager is still in cup
    let defaultCupLineup = null
    if (cup && targetUserId && !isEliminatedFromCup) {
      const { data: defCupLineup } = await supabaseAdmin
        .from('default_cup_lineups')
        .select('*')
        .eq('manager_id', targetUserId)
        .eq('cup_id', cup.id)
        .single()

      defaultCupLineup = defCupLineup
    }

    return NextResponse.json({
      league,
      players: (players || []).map((player) => ({ ...player, nextMatch: nextMatchOf(player.club) })),
      currentGameweek,
      lineupDeadline,
      currentLineup,
      defaultLineup,
      cup: isEliminatedFromCup ? null : cup,
      currentCupGameweek,
      currentCupLineup,
      defaultCupLineup,
      isDualGameweek: !!(currentGameweek && currentCupGameweek),
      isEliminatedFromCup,
      isCupBye,
      isKnockoutDecider,
      currentCupEtLineup,
      currentCupPenaltyLineup
    })
  } catch (error) {
    console.error('Error in squad API:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}