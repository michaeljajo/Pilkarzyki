import { describe, expect, it, vi } from 'vitest'
import { deliverOnce } from './push'
import { isPushServiceUrl } from './push-endpoint'

/** Behaves like notification_log's unique key. */
function makeLog() {
  const keys = new Set<string>()
  return (key: string, send: () => Promise<number>) =>
    deliverOnce({
      claim: async () => {
        if (keys.has(key)) return false
        keys.add(key)
        return true
      },
      send,
      release: async () => void keys.delete(key),
    })
}

describe('deliverOnce', () => {
  it('sends once when two runs overlap', async () => {
    const deliver = makeLog()
    const send = vi.fn(async () => 1)
    const outcomes = await Promise.all([deliver('goal-1', send), deliver('goal-1', send)])
    expect(send).toHaveBeenCalledTimes(1)
    expect(outcomes).toEqual([true, false])
  })

  it('does not repeat what was delivered earlier', async () => {
    const deliver = makeLog()
    const send = vi.fn(async () => 1)
    await deliver('goal-1', send)
    await deliver('goal-1', send)
    await deliver('goal-2', send)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('tries again after nothing was delivered', async () => {
    const deliver = makeLog()
    expect(await deliver('goal-1', async () => 0)).toBe(false)
    expect(await deliver('goal-1', async () => 1)).toBe(true)
  })

  it('tries again after sending failed', async () => {
    const deliver = makeLog()
    await expect(deliver('goal-1', async () => Promise.reject(new Error('offline')))).rejects.toThrow('offline')
    expect(await deliver('goal-1', async () => 1)).toBe(true)
  })
})

describe('isPushServiceUrl', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://web.push.apple.com/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://db5p.notify.windows.com/w/?token=abc',
  ])('accepts %s', (url) => expect(isPushServiceUrl(url)).toBe(true))

  it.each([
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://example.com/abc',
    'https://fcm.googleapis.com.example.com/abc',
    'https://evilpush.apple.com/abc',
    'https://localhost/abc',
    'https://fcm.googleapis.com:8443/abc',
    'not a url',
    null,
  ])('refuses %s', (url) => expect(isPushServiceUrl(url)).toBe(false))
})
