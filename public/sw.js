// Push notifications only. Nothing is cached, so the app never shows old scores.

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let message = {}
  try {
    message = event.data ? event.data.json() : {}
  } catch {
    // Something still has to be shown: browsers withdraw permission otherwise.
  }
  event.waitUntil(
    self.registration.showNotification(message.title || 'Piłkarzyki', {
      body: message.body,
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      tag: message.tag,
      data: { url: message.url || '/leagues' },
    })
  )
})

async function openPage(path) {
  const url = new URL(path, self.location.origin).href
  const [open] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  if (open) {
    try {
      const focused = await open.focus()
      await focused.navigate(url)
      return
    } catch {
      // A window that cannot be steered: open a new one instead.
    }
  }
  await self.clients.openWindow(url)
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(openPage(event.notification.data.url))
})
