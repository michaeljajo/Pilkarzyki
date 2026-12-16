'use client'

import { useState } from 'react'
import { Bell, BellOff, Send } from 'lucide-react'
import toast from 'react-hot-toast'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { IosInstallSteps } from '@/components/notifications/IosInstallSteps'
import { detectDevice, usePushNotifications, type Device } from '@/hooks/usePushNotifications'

const HOW_TO_UNBLOCK: Record<Device, string> = {
  android:
    'Powiadomienia są zablokowane. Przytrzymaj ikonę Piłkarzyków, wybierz „Informacje o aplikacji” → „Powiadomienia” i włącz je. Potem otwórz aplikację ponownie.',
  ios: 'Powiadomienia są zablokowane. Otwórz Ustawienia iPhone’a → „Powiadomienia” → „Piłkarzyki” i włącz „Zezwalaj na powiadomienia”. Potem otwórz aplikację ponownie.',
  other:
    'Powiadomienia są zablokowane. Kliknij ikonę obok adresu strony, zezwól na powiadomienia i odśwież stronę.',
}

async function sendTest() {
  try {
    const response = await fetch('/api/push/test', { method: 'POST' })
    if (!response.ok) throw new Error(String(response.status))
    const { delivered } = await response.json()
    if (delivered > 0) toast.success(`Wysłano. Urządzenia: ${delivered}`)
    else toast.error('Nie wysłano: żadne urządzenie nie odebrało powiadomienia.')
  } catch {
    toast.error('Nie udało się wysłać powiadomienia')
  }
}

/** Turns notifications on this device on and off. */
export function NotificationSettings({ isAdmin }: { isAdmin: boolean }) {
  const { state, busy, failed, enable, disable } = usePushNotifications()
  const [testing, setTesting] = useState(false)

  const handleTest = async () => {
    setTesting(true)
    await sendTest()
    setTesting(false)
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="mb-0">Powiadomienia</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col items-start gap-4">
          <p className="m-0 text-sm text-gray-600">
            Przypomnienie o składzie, gole w Twoich meczach i wyniki. Ustawienie dotyczy tego urządzenia i wszystkich
            Twoich lig.
          </p>

          {state === 'loading' && <p className="m-0 text-sm text-gray-500">Sprawdzanie…</p>}
          {state === 'ios-install' && <IosInstallSteps />}
          {state === 'unsupported' && (
            <p className="m-0 text-sm text-gray-900">
              Ta przeglądarka nie obsługuje powiadomień.
              {detectDevice() === 'ios' && ' Potrzebny jest iOS 16.4 lub nowszy.'}
            </p>
          )}
          {state === 'denied' && <p className="m-0 text-sm text-gray-900">{HOW_TO_UNBLOCK[detectDevice()]}</p>}
          {state === 'off' && (
            <Button icon={<Bell size={18} />} onClick={enable} loading={busy}>
              Włącz powiadomienia
            </Button>
          )}
          {state === 'on' && (
            <>
              <p className="m-0 text-sm font-semibold text-[#29544D]">Powiadomienia włączone ✓</p>
              <div className="flex flex-wrap gap-3">
                <Button variant="outline" icon={<BellOff size={18} />} onClick={disable} loading={busy}>
                  Wyłącz
                </Button>
                {isAdmin && (
                  <Button variant="outline" icon={<Send size={18} />} onClick={handleTest} loading={testing}>
                    Wyślij testowe powiadomienie
                  </Button>
                )}
              </div>
            </>
          )}

          {failed && (
            <p role="alert" className="m-0 text-sm text-red-600">
              Nie udało się zmienić ustawienia. Spróbuj ponownie.
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
