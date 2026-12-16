import { useCallback, useEffect, useState } from 'react'

export type PushState =
  | 'loading'
  /** iPhone, opened in the browser: only the installed app can receive them. */
  | 'ios-install'
  | 'unsupported'
  | 'off'
  | 'on'
  | 'denied'

export type Device = 'ios' | 'android' | 'other'

const ENDPOINT = '/api/push/subscribe'

export function detectDevice(): Device {
  const { userAgent, maxTouchPoints } = navigator
  // iPads introduce themselves as Macs, which have no touch screen.
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return 'ios'
  return /Android/.test(userAgent) ? 'android' : 'other'
}

function isInstalledApp(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

function decodeKey(base64Url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
}

async function callApi(method: 'POST' | 'DELETE', body: unknown) {
  const response = await fetch(ENDPOINT, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`${method} ${ENDPOINT}: ${response.status}`)
}

async function readState(): Promise<PushState> {
  if (detectDevice() === 'ios' && !isInstalledApp()) return 'ios-install'
  if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  if (Notification.permission !== 'granted') return 'off'

  const registration = await navigator.serviceWorker.getRegistration()
  const subscription = await registration?.pushManager.getSubscription()
  if (!subscription) return 'off'
  // Keeps the server right after somebody else signs in on this device.
  await callApi('POST', subscription)
  return 'on'
}

/** Whether this device receives notifications, with the means to change it. */
export function usePushNotifications() {
  const [state, setState] = useState<PushState>('loading')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let current = true
    readState()
      .catch((error): PushState => {
        console.error('Reading notification state failed:', error)
        return 'off'
      })
      .then((next) => {
        if (current) setState(next)
      })
    return () => {
      current = false
    }
  }, [])

  const run = useCallback(async (action: () => Promise<PushState>) => {
    setBusy(true)
    setFailed(false)
    try {
      setState(await action())
    } catch (error) {
      console.error('Changing notifications failed:', error)
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }, [])

  /** Call from a tap: iPhones refuse to ask for permission otherwise. */
  const enable = useCallback(
    () =>
      run(async () => {
        const permission = await Notification.requestPermission()
        if (permission === 'denied') return 'denied'
        if (permission !== 'granted') return 'off'

        const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
        if (!key) throw new Error('NEXT_PUBLIC_VAPID_PUBLIC_KEY is not set')
        await navigator.serviceWorker.register('/sw.js')
        const { pushManager } = await navigator.serviceWorker.ready
        // One made with another key cannot be reused.
        await (await pushManager.getSubscription())?.unsubscribe()
        const subscription = await pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeKey(key),
        })
        await callApi('POST', subscription)
        return 'on'
      }),
    [run]
  )

  const disable = useCallback(
    () =>
      run(async () => {
        const registration = await navigator.serviceWorker.getRegistration()
        const subscription = await registration?.pushManager.getSubscription()
        if (subscription) {
          await callApi('DELETE', { endpoint: subscription.endpoint })
          await subscription.unsubscribe()
        }
        return 'off'
      }),
    [run]
  )

  return { state, busy, failed, enable, disable }
}
