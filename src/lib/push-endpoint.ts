/**
 * The push services of Chrome, Edge, Firefox and Safari. The server sends
 * requests to whatever address a browser registers, so anything else is refused.
 */
const PUSH_SERVICE_HOSTS = [
  'fcm.googleapis.com',
  '.push.apple.com',
  '.push.services.mozilla.com',
  '.notify.windows.com',
]

export function isPushServiceUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 1000) return false
  try {
    const { protocol, hostname, port, username } = new URL(value)
    return (
      protocol === 'https:' &&
      port === '' &&
      username === '' &&
      PUSH_SERVICE_HOSTS.some((host) => (host.startsWith('.') ? hostname.endsWith(host) : hostname === host))
    )
  } catch {
    return false
  }
}
