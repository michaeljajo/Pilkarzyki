'use client'

import { useCallback, useState } from 'react'
import type { AutoGoalsResult } from '@/lib/auto-goals'

export type AutoGoalsStatus = 'idle' | 'loading' | 'ready' | 'unavailable'

/**
 * Loads suggested goals for a gameweek. A failed load is not an error for the
 * admin, only a missing convenience: everything can still be typed by hand.
 */
export function useAutoGoals() {
  const [status, setStatus] = useState<AutoGoalsStatus>('idle')

  const loadAutoGoals = useCallback(
    async (gameweekId: string): Promise<Record<string, AutoGoalsResult> | null> => {
      setStatus('loading')
      try {
        const response = await fetch(`/api/gameweeks/${gameweekId}/auto-goals`)
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const { results } = await response.json()
        setStatus('ready')
        return results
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
