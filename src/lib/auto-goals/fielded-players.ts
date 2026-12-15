import { supabaseAdmin } from '@/lib/supabase'
import type { AutoGoalsPlayer } from '.'

function unwrap<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message)
  return result.data as T
}

/** Everyone fielded in a league gameweek: league, cup and extra-time lineups. */
export async function loadFieldedPlayers(gameweekId: string): Promise<AutoGoalsPlayer[]> {
  const cupGameweekIds = unwrap(
    await supabaseAdmin.from('cup_gameweeks').select('id').eq('league_gameweek_id', gameweekId)
  ).map((row) => row.id as string)

  const lineups = (
    await Promise.all([
      supabaseAdmin.from('lineups').select('player_ids').eq('gameweek_id', gameweekId),
      supabaseAdmin.from('cup_lineups').select('player_ids').in('cup_gameweek_id', cupGameweekIds),
      supabaseAdmin.from('cup_et_lineups').select('player_ids').in('cup_gameweek_id', cupGameweekIds),
    ])
  ).flatMap(unwrap)

  const playerIds = [...new Set(lineups.flatMap((lineup) => (lineup.player_ids ?? []) as string[]))]
  if (playerIds.length === 0) return []

  return unwrap(await supabaseAdmin.from('players').select('id, name, surname, club').in('id', playerIds))
}
