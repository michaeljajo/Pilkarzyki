import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { supabaseAdmin } from '@/lib/supabase'
import { notifyAfterResponse } from '@/lib/match-notifications'
import { recalculateGameweek } from '@/lib/recalculate-gameweek'
import { assertLeagueMutableByGameweek, requireLeagueAdminByGameweek } from '@/lib/auth-helpers'

/**
 * Goals and own goals are each a count of 0-9 (see the results table checks).
 * Missing means 0; anything else out of range — notably the retired `-1`
 * own-goal encoding from a stale browser tab — is rejected rather than coerced,
 * so an own goal can never be silently dropped.
 */
function parseGoalCount(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return 0
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 9 ? parsed : null
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { userId } = await auth()
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id: gameweekId } = await params

    // Get matches for this gameweek
    const { data: matches, error: matchError } = await supabaseAdmin
      .from('matches')
      .select(`
        *,
        home_manager:users!matches_home_manager_id_fkey(
          id,
          email,
          first_name,
          last_name
        ),
        away_manager:users!matches_away_manager_id_fkey(
          id,
          email,
          first_name,
          last_name
        ),
        gameweeks(
          id,
          week,
          league_id,
          leagues(name, season)
        )
      `)
      .eq('gameweek_id', gameweekId)
      .order('id', { ascending: true })

    if (matchError) {
      console.error('Error fetching matches:', matchError)
      return NextResponse.json({ error: matchError.message }, { status: 500 })
    }

    // Get all lineups for this gameweek with manager and player details
    const { data: lineups, error } = await supabaseAdmin
      .from('lineups')
      .select(`
        *,
        users!lineups_manager_id_fkey(
          id,
          email,
          first_name,
          last_name
        ),
        gameweeks(
          id,
          week,
          league_id,
          leagues(name, season)
        )
      `)
      .eq('gameweek_id', gameweekId)

    if (error) {
      console.error('Error fetching lineups:', error)
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    // OPTIMIZED: Batch fetch all players and results to avoid N+1 queries
    // Collect all unique player IDs across all lineups
    const allPlayerIds = Array.from(
      new Set(
        (lineups || [])
          .flatMap(lineup => lineup.player_ids || [])
          .filter(Boolean)
      )
    )

    // Batch fetch all players
    let playersMap = new Map()
    if (allPlayerIds.length > 0) {
      const { data: players, error: playersError } = await supabaseAdmin
        .from('players')
        .select('*')
        .in('id', allPlayerIds)

      if (playersError) {
        console.error('Error fetching players:', playersError)
      } else {
        playersMap = new Map(players?.map(p => [p.id, p]) || [])
      }
    }

    // Batch fetch all results for this gameweek
    let resultsMap = new Map()
    if (allPlayerIds.length > 0) {
      const { data: results, error: resultsError } = await supabaseAdmin
        .from('results')
        .select('player_id, goals, own_goals, has_played')
        .eq('gameweek_id', gameweekId)
        .in('player_id', allPlayerIds)

      if (resultsError) {
        console.error('Error fetching results:', resultsError)
      } else {
        resultsMap = new Map(results?.map(r => [r.player_id, { goals: r.goals, own_goals: r.own_goals, has_played: r.has_played }]) || [])
      }
    }

    // Map lineups with their players and results (no more async operations)
    const lineupsWithPlayers = (lineups || []).map(lineup => {
      if (!lineup.player_ids || lineup.player_ids.length === 0) {
        return {
          ...lineup,
          players: []
        }
      }

      const playersWithResults = lineup.player_ids
        .map((playerId: string) => {
          const player = playersMap.get(playerId)
          if (!player) return null

          const result = resultsMap.get(playerId)
          return {
            ...player,
            goals_scored: result?.goals || 0,
            own_goals: result?.own_goals || 0,
            has_played: result?.has_played || false
          }
        })
        .filter(Boolean)

      return {
        ...lineup,
        players: playersWithResults
      }
    })

    return NextResponse.json({
      lineups: lineupsWithPlayers,
      matches: matches || []
    })
  } catch (error) {
    console.error('Error in gameweek lineups API:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { userId } = await auth()
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id: gameweekId } = await params
    // `isFinal`: the admin is closing the gameweek with this save.
    const { results, isFinal } = await request.json()

    if (!Array.isArray(results)) {
      return NextResponse.json({
        error: 'Results must be an array of { player_id, goals, own_goals?, has_played? } objects'
      }, { status: 400 })
    }

    // This bulk-writes results and recomputes match scores/standings for the
    // whole gameweek, so it is admin-only.
    const admin = await requireLeagueAdminByGameweek(userId, gameweekId)
    if (!admin.ok) {
      return NextResponse.json({ error: admin.error }, { status: admin.status })
    }

    const mutable = await assertLeagueMutableByGameweek(gameweekId)
    if (!mutable.ok) {
      return NextResponse.json({ error: mutable.error }, { status: mutable.status })
    }

    const rows = []
    for (const { player_id, goals, own_goals, has_played } of results) {
      const goalCount = parseGoalCount(goals)
      const ownGoalCount = parseGoalCount(own_goals)
      if (!player_id || goalCount === null || ownGoalCount === null) {
        return NextResponse.json({
          error: 'Nieprawidłowa liczba goli lub goli samobójczych (dozwolone 0–9). Odśwież stronę i spróbuj ponownie.'
        }, { status: 400 })
      }
      rows.push({
        gameweek_id: gameweekId,
        player_id,
        goals: goalCount,
        own_goals: ownGoalCount,
        has_played: has_played !== undefined ? has_played : false
      })
    }

    // Live goals never touch what an admin entered. A row saved unchanged stays
    // automatic, so that it keeps following the match.
    const { data: automaticRows, error: automaticError } = await supabaseAdmin
      .from('results')
      .select('player_id, goals, own_goals, has_played')
      .eq('gameweek_id', gameweekId)
      .eq('is_automatic', true)
    if (automaticError) {
      return NextResponse.json({ error: automaticError.message }, { status: 500 })
    }
    const automaticById = new Map(automaticRows.map((row) => [row.player_id, row]))
    const entered = rows.filter((row) => {
      const automatic = automaticById.get(row.player_id)
      return (
        !automatic ||
        automatic.goals !== row.goals ||
        automatic.own_goals !== row.own_goals ||
        automatic.has_played !== row.has_played
      )
    })

    const resultPromises = entered.map(async (row) => {
      const { error } = await supabaseAdmin
        .from('results')
        .upsert({ ...row, is_automatic: false }, {
          onConflict: 'gameweek_id,player_id'
        })

      if (error) {
        console.error('Error updating result:', error)
        throw error
      }
    })

    await Promise.all(resultPromises)

    await recalculateGameweek(gameweekId, { isFinal: isFinal === true })
    notifyAfterResponse(gameweekId)

    return NextResponse.json({ message: 'Results updated successfully' })
  } catch (error) {
    console.error('Error in gameweek lineups PUT API:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}