import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server'
import { NextResponse, type NextRequest } from 'next/server'
import { LAST_LEAGUE_COOKIE, LAST_LEAGUE_COOKIE_MAX_AGE, leagueIdFromPath } from '@/lib/last-league'

const isPublicRoute = createRouteMatcher([
  '/',
  '/sign-in(.*)',
  '/sign-up(.*)',
  '/api/webhooks(.*)',
  '/api/cron(.*)'
])

export default clerkMiddleware(async (auth, req) => {
  if (!isPublicRoute(req)) {
    await auth.protect()
  }

  // Expose the current pathname to Server Components (the league layout reads
  // this to know which page is rendering — e.g. to skip the default-lineup gate
  // on the default-lineup page itself and avoid a redirect loop).
  const requestHeaders = new Headers(req.headers)
  requestHeaders.set('x-pathname', req.nextUrl.pathname)
  const response = NextResponse.next({ request: { headers: requestHeaders } })
  rememberLeague(req, response)
  return response
})

/**
 * Records the league being opened so `/` can start there next time. Prefetches
 * are skipped: the picker prefetches every league card in view, which would
 * otherwise overwrite the cookie with whichever card happened to load last.
 */
function rememberLeague(req: NextRequest, response: NextResponse) {
  if (req.method !== 'GET' || req.headers.get('next-router-prefetch')) return
  const leagueId = leagueIdFromPath(req.nextUrl.pathname)
  if (!leagueId || req.cookies.get(LAST_LEAGUE_COOKIE)?.value === leagueId) return
  response.cookies.set(LAST_LEAGUE_COOKIE, leagueId, {
    path: '/',
    maxAge: LAST_LEAGUE_COOKIE_MAX_AGE,
    sameSite: 'lax',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
  })
}

export const config = {
  matcher: [
    // Skip Next.js internals and all static files, unless found in search params
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    // Always run for API routes
    '/(api|trpc)(.*)',
  ],
}
