'use client'

import { useState, useEffect, useCallback } from 'react'
import { useUser } from '@clerk/nextjs'
import { useRouter } from 'next/navigation'
import { useLiveRefresh } from '@/hooks/useLiveRefresh'
import { readLinkedWeek } from '@/utils/linked-week'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Icon } from 'lucide-react'
import { soccerBall } from '@lucide/lab'
import { formatOwnGoalLabel } from '@/utils/own-goal-calculator'
import { getTeamOrManagerName } from '@/utils/team-name-resolver'

interface League {
  id: string
  name: string
  season: string
}

interface Gameweek {
  id: string
  league_id: string
  week: number
  start_date: string
  end_date: string
  is_completed: boolean
  leagues?: League
}

interface Player {
  id: string
  name: string
  surname: string
  position: string
  goals_scored?: number
  own_goals?: number
  has_played?: boolean
}

interface Lineup {
  id: string
  manager_id: string
  gameweek_id: string
  players: Player[]
  total_goals: number
  is_from_default?: boolean
  manager: {
    id: string
    first_name?: string
    last_name?: string
    email: string
  }
}

interface Match {
  id: string
  gameweek_id: string
  home_manager_id: string
  away_manager_id: string
  home_score?: number
  away_score?: number
  is_completed: boolean
  home_manager: {
    id: string
    first_name?: string
    last_name?: string
    email: string
  }
  away_manager: {
    id: string
    first_name?: string
    last_name?: string
    email: string
  }
  home_lineup?: Lineup
  away_lineup?: Lineup
}

interface GameweekMatchData {
  gameweek: Gameweek
  matches: Match[]
}

interface LeagueResultsPageProps {
  params: Promise<{ id: string }>
}

export default function LeagueResultsPage({ params }: LeagueResultsPageProps) {
  const { user } = useUser()
  const router = useRouter()
  const [leagueId, setLeagueId] = useState<string>('')
  const [leagueName, setLeagueName] = useState<string>('')
  const [gameweeks, setGameweeks] = useState<Gameweek[]>([])
  const [selectedGameweek, setSelectedGameweek] = useState<string>('')
  const [matchData, setMatchData] = useState<GameweekMatchData | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingResults, setLoadingResults] = useState(false)

  useEffect(() => {
    async function resolveParams() {
      const resolvedParams = await params
      setLeagueId(resolvedParams.id)

      // Fetch league name
      try {
        const response = await fetch(`/api/manager/leagues/${resolvedParams.id}`)
        if (response.ok) {
          const data = await response.json()
          setLeagueName(data.league?.name || 'League')
        }
      } catch (error) {
        console.error('Failed to fetch league name:', error)
      }
    }
    resolveParams()
  }, [params])

  const fetchGameweeks = useCallback(async () => {
    try {
      setLoading(true)
      const response = await fetch('/api/gameweeks')
      if (response.ok) {
        const data = await response.json()
        // Filter gameweeks for this league
        const leagueGameweeks = data.gameweeks?.filter((gw: Gameweek) =>
          gw.leagues?.name === leagueName || gw.league_id === leagueId
        ) || []
        setGameweeks(leagueGameweeks)
      }
    } catch (error) {
      console.error('Failed to fetch gameweeks:', error)
    } finally {
      setLoading(false)
    }
  }, [leagueId, leagueName])

  const fetchMatchData = useCallback(async ({ silent = false } = {}) => {
    if (!selectedGameweek) return

    try {
      if (!silent) setLoadingResults(true)
      const response = await fetch(`/api/gameweeks/${selectedGameweek}/matches-with-lineups`)
      if (response.ok) {
        const data = await response.json()
        setMatchData(data)
      } else {
        console.error('Failed to fetch match data')
        if (!silent) setMatchData(null)
      }
    } catch (error) {
      console.error('Failed to fetch match data:', error)
      if (!silent) setMatchData(null)
    } finally {
      setLoadingResults(false)
    }
  }, [selectedGameweek])

  useEffect(() => {
    if (leagueId) {
      fetchGameweeks()
    }
  }, [leagueId, fetchGameweeks])

  // Auto-select current active gameweek when gameweeks are loaded
  useEffect(() => {
    if (gameweeks.length > 0 && !selectedGameweek) {
      // Find the last completed gameweek
      const completedGameweeks = gameweeks.filter(gw => gw.is_completed)
      const sortedGameweeks = [...gameweeks].sort((a, b) => a.week - b.week)

      let activeGameweek: Gameweek | undefined

      if (completedGameweeks.length > 0) {
        // Find the highest completed gameweek number
        const maxCompletedWeek = Math.max(...completedGameweeks.map(gw => gw.week))
        // Get the next gameweek after the last completed one
        activeGameweek = sortedGameweeks.find(gw => gw.week === maxCompletedWeek + 1)
      }

      // A notification links to its own gameweek.
      const linkedWeek = readLinkedWeek()
      activeGameweek = gameweeks.find(gw => gw.week === linkedWeek) ?? activeGameweek

      // If no active gameweek found (e.g., no completed gameweeks yet), default to first gameweek
      if (!activeGameweek) {
        activeGameweek = sortedGameweeks[0]
      }

      if (activeGameweek) {
        setSelectedGameweek(activeGameweek.id)
      }
    }
  }, [gameweeks, selectedGameweek])

  useEffect(() => {
    if (selectedGameweek) {
      fetchMatchData()
    } else {
      setMatchData(null)
    }
  }, [selectedGameweek, fetchMatchData])

  useLiveRefresh(() => fetchMatchData({ silent: true }))

  useEffect(() => {
    if (!user) {
      router.push('/sign-in')
    }
  }, [user, router])

  const getManagerDisplayName = (manager: { first_name?: string; last_name?: string; email: string; squad?: { team_name?: string } }) => {
    return getTeamOrManagerName({
      manager: {
        first_name: manager.first_name,
        last_name: manager.last_name,
        email: manager.email
      },
      squad: manager.squad
    })
  }

  const isUserManager = (managerId: string) => {
    // This would need to be enhanced to properly check if the current user is this manager
    return false // For now, just highlight differently
  }

  if (!user) {
    return null
  }

  return (
    <div>

      {/* No nested <main> (AppShell provides one) and no own centring wrapper —
          the section layout now caps and centres this content. Caption dropped:
          the active sub-nav tab already says which page this is. */}
      <div className="w-full pb-12">
        <div className="w-full">

          {/* Gameweek Selector */}
          <div className="mb-6 flex justify-center">
            <select
              value={selectedGameweek}
              onChange={(e) => setSelectedGameweek(e.target.value)}
              className="w-full max-w-md px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-300 focus:border-gray-300 bg-white"
              disabled={loading}
            >
              <option value="">Wybierz kolejkę...</option>
              {gameweeks.map((gameweek) => (
                <option key={gameweek.id} value={gameweek.id}>
                  Kolejka {gameweek.week}{gameweek.is_completed ? ' (Zakończona)' : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Loading */}
          {loadingResults && (
            <div className="flex items-center justify-center h-32">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
            </div>
          )}

          {/* Match Results */}
          {selectedGameweek && matchData && !loadingResults && (
            <div>
              {/* Matches */}
              {matchData.matches.length === 0 ? (
                <div className="text-center py-16">
                  <div className="text-gray-400">
                    <div className="text-3xl mb-2">⚽</div>
                    <div className="text-sm">Brak meczów w tej kolejce</div>
                  </div>
                </div>
              ) : (
                <div className="space-y-6">
                  {matchData.matches.map((match) => {
                    // Use match scores (which include own goals for opponent) instead of lineup total_goals
                    const homeGoals = match.home_score ?? match.home_lineup?.total_goals ?? 0
                    const awayGoals = match.away_score ?? match.away_lineup?.total_goals ?? 0
                    const homePlayers = match.home_lineup?.players || []
                    const awayPlayers = match.away_lineup?.players || []

                    // Check if all players have played for each manager
                    const allHomePlayersPlayed = homePlayers.length > 0 && homePlayers.every(p => p.has_played === true)
                    const allAwayPlayersPlayed = awayPlayers.length > 0 && awayPlayers.every(p => p.has_played === true)

                    // Get name colors: navy if all played, green if some haven't
                    const homeNameColor = allHomePlayersPlayed ? 'text-[#061852]' : 'text-[#2E7D32]'
                    const awayNameColor = allAwayPlayersPlayed ? 'text-[#061852]' : 'text-[#2E7D32]'

                    return (
                      <div key={match.id} className="bg-white border-2 border-[#29544D] rounded-2xl hover:shadow-lg transition-shadow duration-200" style={{ padding: '20px' }}>
                        {/* Match Score Header */}
                        <div className="flex items-center justify-between mb-3">
                          <div className="flex-1 pr-2 sm:pr-4 md:pr-6">
                            <p className={`text-sm sm:text-base md:text-lg font-semibold ${homeNameColor}`}>
                              {getManagerDisplayName(match.home_manager)}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 sm:gap-3 md:gap-4 px-2 sm:px-4 md:px-8">
                            <span className="text-2xl sm:text-3xl font-bold text-[#061852]">{homeGoals}</span>
                            <span className="text-xl sm:text-2xl font-medium text-gray-400">-</span>
                            <span className="text-2xl sm:text-3xl font-bold text-[#061852]">{awayGoals}</span>
                          </div>
                          <div className="flex-1 text-right pl-2 sm:pl-4 md:pl-6">
                            <p className={`text-sm sm:text-base md:text-lg font-semibold ${awayNameColor}`}>
                              {getManagerDisplayName(match.away_manager)}
                            </p>
                          </div>
                        </div>

                        {/* Player Details */}
                        <div className="flex items-start justify-between pt-3 border-t-2 border-[#DECF99]">
                          {/* Home Team Players */}
                          <div className="flex-1 space-y-1 pr-2 sm:pr-4 md:pr-8">
                            {homePlayers.length > 0 ? (
                              homePlayers.map((player) => {
                                const goals = player.goals_scored || 0
                                const hasPlayed = player.has_played || false
                                const ownGoals = player.own_goals || 0
                                const isFromDefault = match.home_lineup?.is_from_default || false
                                return (
                                  <div key={player.id} className="flex items-baseline gap-2 h-[20px]">
                                    <p className={`text-xs sm:text-sm leading-5 truncate ${
                                      ownGoals > 0 && goals === 0 ? 'font-bold text-red-600' :
                                      hasPlayed && goals > 0 ? 'font-bold text-[#061852]' :
                                      hasPlayed && goals === 0 ? 'italic text-gray-600' :
                                      'text-gray-600'
                                    } ${isFromDefault ? 'underline' : ''}`}>
                                      {player.name} {player.surname}
                                      {ownGoals > 0 && <span className="ml-1 text-red-600">{formatOwnGoalLabel(ownGoals)}</span>}
                                    </p>
                                    {goals > 0 && (
                                      <div className="flex items-center gap-1 shrink-0">
                                        {Array.from({ length: goals }).map((_, i) => (
                                          <Icon key={i} iconNode={soccerBall} size={12} className="text-[#061852]" strokeWidth={2} />
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                )
                              })
                            ) : (
                              <div className="flex items-baseline gap-2 h-[20px]">
                                <p className="text-xs sm:text-sm text-gray-400 italic leading-5">Nie ustawiono składu</p>
                              </div>
                            )}
                          </div>

                          {/* Away Team Players */}
                          <div className="flex-1 text-right space-y-1 pl-2 sm:pl-4 md:pl-8">
                            {awayPlayers.length > 0 ? (
                              awayPlayers.map((player) => {
                                const goals = player.goals_scored || 0
                                const hasPlayed = player.has_played || false
                                const ownGoals = player.own_goals || 0
                                const isFromDefault = match.away_lineup?.is_from_default || false
                                return (
                                  <div key={player.id} className="flex items-baseline justify-end gap-2 h-[20px]">
                                    {goals > 0 && (
                                      <div className="flex items-center gap-1 shrink-0">
                                        {Array.from({ length: goals }).map((_, i) => (
                                          <Icon key={i} iconNode={soccerBall} size={12} className="text-[#061852]" strokeWidth={2} />
                                        ))}
                                      </div>
                                    )}
                                    <p className={`text-xs sm:text-sm leading-5 truncate ${
                                      ownGoals > 0 && goals === 0 ? 'font-bold text-red-600' :
                                      hasPlayed && goals > 0 ? 'font-bold text-[#061852]' :
                                      hasPlayed && goals === 0 ? 'italic text-gray-600' :
                                      'text-gray-600'
                                    } ${isFromDefault ? 'underline' : ''}`}>
                                      {player.name} {player.surname}
                                      {ownGoals > 0 && <span className="ml-1 text-red-600">{formatOwnGoalLabel(ownGoals)}</span>}
                                    </p>
                                  </div>
                                )
                              })
                            ) : (
                              <div className="flex items-baseline justify-end gap-2 h-[20px]">
                                <p className="text-xs sm:text-sm text-gray-400 italic leading-5">Nie ustawiono składu</p>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* Empty State */}
          {!selectedGameweek && !loading && (
            <div className="text-center py-16">
            </div>
          )}
        </div>
      </div>
    </div>
  )
}