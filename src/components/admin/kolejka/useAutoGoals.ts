'use client'

import { useCallback, useState } from 'react'

export type AutoGoalsStatus = 'idle' | 'loading' | 'ready' | 'unavailable'

/**
 * Updates a gameweek's automatic goals and returns who has to be entered by
 * hand (player id -> reason). A failure is not an error for the admin, only a
 * missing convenience: everything can still be typed in.
 */
export function useAutoGoals() {
  const [status, setStatus] = useState<AutoGoalsStatus>('idle')

  const loadAutoGoals = useCallback(
    async (gameweekId: string): Promise<Record<string, string> | null> => {
      setStatus('loading')
      try {
        const response = await fetch(`/api/gameweeks/${gameweekId}/auto-goals`, { method: 'POST' })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const { issues } = await response.json()
        setStatus('ready')
        return issues
      } catch (error) {
        console.error('Failed to load auto goals:', error)
        setStatus('unavailable')
        return null
      }
    },
    []
  )

  const resetAutoGoals = useCallback(() => setStatus('idle'), [])

  return { autoGoalsStatus: status, loadAutoGoals, resetAutoGoals }
}
