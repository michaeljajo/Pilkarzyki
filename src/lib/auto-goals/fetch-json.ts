const TIMEOUT_MS = 8000

/**
 * The feeds block a caller for a while after a burst of requests, and one
 * gameweek needs about eighty, so never run more than a few in parallel.
 */
const MAX_PARALLEL_REQUESTS = 4
let activeRequests = 0
const waiting: Array<() => void> = []

async function withRequestSlot<T>(request: () => Promise<T>): Promise<T> {
  // A finished request hands its slot straight to the next one in line.
  if (activeRequests >= MAX_PARALLEL_REQUESTS) await new Promise<void>((resolve) => waiting.push(resolve))
  else activeRequests++
  try {
    return await request()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else activeRequests--
  }
}

export function fetchJson<T>(url: string, cache: RequestInit): Promise<T> {
  return withRequestSlot(async () => {
    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), ...cache })
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`)
    return (await response.json()) as T
  })
}
