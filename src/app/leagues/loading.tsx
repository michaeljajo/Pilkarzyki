import Image from 'next/image'
import { APP_CONTAINER } from '@/components/layout/appContainer'

/**
 * Shown the moment a page under /leagues is requested, while the server is still
 * fetching the league, the user's rights and the lineup gate. Without it nothing
 * reached the phone until all of that was done — a blank white screen on app start.
 *
 * Mirrors the shell's header (same height, logo, border) so the real page slides
 * in under it instead of replacing a different-looking screen.
 */
export default function LeaguesLoading() {
  return (
    <div className="min-h-screen bg-gray-50">
      <header className="sticky top-safe z-50 bg-white border-b border-gray-200">
        <div className={`${APP_CONTAINER} h-16 flex items-center`}>
          <Image src="/pilkarzyki-logo.png" alt="Piłkarzyki" width={140} height={35} priority />
        </div>
      </header>
      <div className="flex justify-center pt-24" role="status" aria-live="polite">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-gray-200 border-t-[#061852]" />
        <span className="sr-only">Ładowanie…</span>
      </div>
    </div>
  )
}
