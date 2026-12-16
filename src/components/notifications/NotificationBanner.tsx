'use client'

import { useState } from 'react'
import { Bell, X } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { IosInstallSteps } from '@/components/notifications/IosInstallSteps'
import { usePushNotifications } from '@/hooks/usePushNotifications'

const DISMISSED_KEY = 'notification-banner-dismissed'

function wasDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) !== null
  } catch {
    return false
  }
}

/** Offers notifications until they are on, or until it is dismissed on this device. */
export function NotificationBanner() {
  const { state, busy, failed, enable } = usePushNotifications()
  const [dismissed, setDismissed] = useState(false)

  // The state is only known in the browser, so storage is not read on the server.
  if ((state !== 'off' && state !== 'ios-install') || dismissed || wasDismissed()) return null

  const dismiss = () => {
    setDismissed(true)
    try {
      localStorage.setItem(DISMISSED_KEY, '1')
    } catch {
      // Private browsing: it comes back on the next visit.
    }
  }

  return (
    <section
      aria-label="Powiadomienia"
      className="mb-6 flex items-start gap-3 rounded-xl border border-gray-200 bg-white p-4"
    >
      <Bell size={20} className="mt-0.5 shrink-0 text-[#29544D]" />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-3">
        <div>
          <p className="m-0 text-sm font-semibold text-gray-900">Nie przegap gola ani terminu składu</p>
          {state === 'ios-install' ? (
            <IosInstallSteps />
          ) : (
            <p className="m-0 text-sm text-gray-600">
              Powiadomimy Cię godzinę przed zamknięciem składu, o golach w Twoich meczach i o wynikach.
            </p>
          )}
        </div>
        {state === 'off' && (
          <Button size="sm" onClick={enable} loading={busy}>
            Włącz powiadomienia
          </Button>
        )}
        {failed && (
          <p role="alert" className="m-0 text-sm text-red-600">
            Nie udało się włączyć powiadomień. Spróbuj ponownie.
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Zamknij"
        className="-m-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-gray-500 hover:bg-gray-100"
      >
        <X size={18} />
      </button>
    </section>
  )
}
