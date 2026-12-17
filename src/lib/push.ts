import { sendNotification, WebPushError } from 'web-push'
import { supabaseAdmin } from '@/lib/supabase'

/** Sends push notifications to a user's phones and browsers. */

export type NotificationKind = 'lineup_reminder' | 'goal' | 'goal_removed' | 'results'

export interface PushPayload {
  title: string
  body: string
  /** Opened when the notification is tapped. */
  url: string
  /** A later notification with the same tag replaces this one. */
  tag: string
}

/** Identifies a notification, so that it is sent to a user only once. */
export interface NotificationKey {
  kind: NotificationKind
  refKey: string
}

interface Subscription {
  id: string
  endpoint: string
  p256dh: string
  auth: string
}

/** Who push services may contact about our messages. They require one. */
const CONTACT = 'https://pilkarzyki-michaels-projects-3c70005d.vercel.app'
const SEND_TIMEOUT_MS = 8000
/** How long a push service keeps trying a phone that is off or offline. */
const TTL_SECONDS: Record<NotificationKind, number> = {
  lineup_reminder: 60 * 60,
  goal: 4 * 60 * 60,
  goal_removed: 4 * 60 * 60,
  results: 24 * 60 * 60,
}

function readVapidKeys() {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  const privateKey = process.env.VAPID_PRIVATE_KEY
  return publicKey && privateKey ? { subject: CONTACT, publicKey, privateKey } : null
}

/**
 * Sends to every device of the user and returns how many accepted it. Devices
 * that no longer exist are forgotten.
 */
export async function sendToDevices(userId: string, payload: PushPayload, ttlSeconds: number): Promise<number> {
  const vapidDetails = readVapidKeys()
  if (!vapidDetails) {
    console.warn('push: VAPID keys are not set, nothing sent')
    return 0
  }

  const { data, error } = await supabaseAdmin
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('user_id', userId)
  if (error) throw new Error(error.message)

  const accepted = await Promise.all(
    (data as Subscription[]).map(async ({ id, endpoint, p256dh, auth }) => {
      try {
        await sendNotification({ endpoint, keys: { p256dh, auth } }, JSON.stringify(payload), {
          vapidDetails,
          TTL: ttlSeconds,
          urgency: 'high',
          timeout: SEND_TIMEOUT_MS,
        })
      } catch (cause) {
        const status = cause instanceof WebPushError ? cause.statusCode : null
        if (status === 404 || status === 410) {
          await supabaseAdmin.from('push_subscriptions').delete().eq('id', id)
        } else {
          // Not the error itself: it holds the endpoint, which lets anyone reach the device.
          const reason = cause instanceof WebPushError ? `${status} ${cause.body}` : String(cause)
          console.error(`push: subscription ${id} failed: ${reason}`)
        }
        return false
      }
      await supabaseAdmin
        .from('push_subscriptions')
        .update({ last_success_at: new Date().toISOString() })
        .eq('id', id)
      return true
    })
  )
  return accepted.filter(Boolean).length
}

/**
 * Runs `send` only for whoever gets the claim, and gives the claim back when
 * nothing was delivered, so that a later run can try again. Claiming first,
 * rather than checking first, is what keeps two simultaneous runs from both
 * sending.
 */
export async function deliverOnce(steps: {
  claim: () => Promise<boolean>
  send: () => Promise<number>
  release: () => Promise<void>
}): Promise<boolean> {
  if (!(await steps.claim())) return false
  let delivered = 0
  try {
    delivered = await steps.send()
  } finally {
    if (delivered === 0) await steps.release()
  }
  return delivered > 0
}

/**
 * Sends a notification unless the user already had it. Never throws: whatever
 * triggered it must carry on when notifications do not work.
 */
export async function sendPushToUser(
  userId: string,
  payload: PushPayload,
  { kind, refKey }: NotificationKey
): Promise<boolean> {
  const row = { user_id: userId, kind, ref_key: refKey }
  try {
    return await deliverOnce({
      claim: async () => {
        const { data, error } = await supabaseAdmin
          .from('notification_log')
          .upsert(row, { onConflict: 'user_id,kind,ref_key', ignoreDuplicates: true })
          .select('id')
        if (error) throw new Error(error.message)
        return data.length > 0
      },
      send: () => sendToDevices(userId, payload, TTL_SECONDS[kind]),
      release: async () => {
        const { error } = await supabaseAdmin.from('notification_log').delete().match(row)
        if (error) throw new Error(error.message)
      },
    })
  } catch (cause) {
    console.error(`push: ${kind} ${refKey} failed`, cause)
    return false
  }
}

/** Users with at least one device to send to. */
export async function loadSubscribedUserIds(): Promise<Set<string>> {
  const { data, error } = await supabaseAdmin.from('push_subscriptions').select('user_id')
  if (error) throw new Error(error.message)
  return new Set(data.map((row) => row.user_id))
}
