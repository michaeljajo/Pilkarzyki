# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Always refer to @RULES.md and apply rules which are listed there.

## Development Commands

- **Dev server**: `npm run dev` — runs `scripts/auto-cleanup.js` (frees port
  3000, clears stale `.next` state) then `next dev --turbo`.
- **Build**: `npm run build` — production build. It type-checks and **fails on
  type errors**; `ignoreBuildErrors` was removed in August 2026.
- **Typecheck**: `npm run typecheck`
- **Lint**: `npm run lint` (ESLint over `src` and `scripts`)
- **Unit tests**: `npm test` (Vitest, `src/**/*.test.ts`)
- **Start**: `npm start`

### When the dev server misbehaves

- `npm run kill:dev` — free port 3000
- `npm run kill:all` — kill Next processes, ports, caches, lock files
- `npm run dev:emergency` — last resort; `npm run dev:force` also restarts
- `npm run clean` — emergency cleanup + clear `node_modules/.cache`

See `docs/dev-server.md`.

### Important notes

- **Never run `npm run build` (or delete `.next`) while `npm run dev` is
  running.** Both write `.next`; doing so wedges the dev server, and the
  symptom looks like an application bug.
- The former "V2" dev-server tooling (process manager, lock manager, health
  monitor, dashboard, launchd watchdog) was removed in the August 2026
  cleanup, along with the `dev:safe`, `dev:monitored`, `dev:status`,
  `dev:watch`, `dev:cleanup` and `dev:logs` scripts. Do not reference them.
- **Next.js 16**: routing middleware lives in `src/proxy.ts`, not
  `middleware.ts`.
- The checkout sits inside iCloud Drive, which produces sync conflict copies.
  Moving it out is recommended.


## Architecture Overview

This is a fantasy football management application built with Next.js 16, featuring:

### Authentication & Authorization
- **Clerk** for user authentication with middleware protection
- Routes are protected by default except: `/`, `/sign-in/*`, `/sign-up/*`, `/api/webhooks/*`
- Middleware at root level handles auth routing

### Database Architecture
- **Supabase** PostgreSQL backend with three client configurations:
  - `src/lib/supabase.ts`: Basic client and admin client
  - `src/lib/supabase-client.ts`: Client-side with Clerk auth integration
  - `src/lib/supabase-server.ts`: Server-side with Clerk auth integration
- Clerk tokens are passed as Authorization headers to Supabase for RLS

### Core Data Models
Key entities defined in `src/types/index.ts`:
- **User**: Clerk ID integration with admin roles
- **League**: Season management with gameweek tracking
- **Player**: Squad members with position/manager assignment
- **Squad**: Manager's player collections
- **Lineup**: Weekly team selections (3 players max)
- **Gameweek**: Time-based periods with lock dates
- **Match**: Head-to-head fixtures between managers
- **Result**: Player goal scoring data

### Application Structure
- **App Router** with TypeScript
- **Protected routes** under `/dashboard/*`
- **Clerk auth pages** at `/sign-in` and `/sign-up`
- **Root layout** wraps app in ClerkProvider
- **Tailwind CSS** for styling with Geist fonts

### Key Business Logic
- **Squad Management**: Excel import for player assignment to managers
- **Lineup Validation**: 3-player limit per gameweek with position rules
- **Scoring System**: Goal-based with automated league standings
- **Scheduling**: Double round-robin for up to 16 managers
- **Real-time Updates**: Live sync via Supabase subscriptions

### Deployment Configuration
- **Vercel** optimized with `vercel.json`
- **Regional deployment**: Frankfurt (fra1)
- **Function timeout**: 30 seconds for API routes
- **Turbopack** for faster development and builds

## Environment Variables Required

```bash
# Clerk Authentication
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=
CLERK_SECRET_KEY=
NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in
NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up
NEXT_PUBLIC_CLERK_SIGN_IN_FORCE_REDIRECT_URL=/dashboard
NEXT_PUBLIC_CLERK_SIGN_UP_FORCE_REDIRECT_URL=/dashboard

# Supabase
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
DATABASE_URL=

# Push notifications (docs/notifications.md)
NEXT_PUBLIC_VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
```

## Development Notes

- Use appropriate Supabase client based on context (client/server/admin)
- All database operations should respect Clerk user context
- TypeScript interfaces are comprehensive - reference `src/types/index.ts`
- Authentication is handled at middleware level, not component level
- Position types are strictly enforced: 'Goalkeeper', 'Defender', 'Midfielder', 'Forward'