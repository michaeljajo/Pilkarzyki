import { useEffect, useRef } from 'react'

const INTERVAL_MS = 60 * 1000

/**
 * Repeats `refresh` every minute while the page is being looked at, and at once
 * when the user comes back to it, so goals appear without reloading. The caller
 * does the first load itself; `refresh` should not show a spinner.
 */
export function useLiveRefresh(refresh: () => void) {
  const latest = useRef(refresh)
  useEffect(() => {
    latest.current = refresh
  }, [refresh])

  useEffect(() => {
    const run = () => {
      if (document.visibilityState === 'visible') latest.current()
    }
    const timer = setInterval(run, INTERVAL_MS)
    document.addEventListener('visibilitychange', run)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', run)
    }
  }, [])
}
