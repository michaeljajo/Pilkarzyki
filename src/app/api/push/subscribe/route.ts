import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { supabaseAdmin } from '@/lib/supabase'
import { getUserIdByClerkId } from '@/lib/auth-helpers'
import { isPushServiceUrl } from '@/lib/push-endpoint'

const isKey = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 200 && /^[\w-]+=*$/.test(value)

/** Saves this device for the logged-in user, or moves it to him from whoever used it before. */
export async function POST(request: NextRequest) {
  try {
    const { userId: clerkId } = await auth()
    const userId = clerkId && (await getUserIdByClerkId(clerkId))
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const body = await request.json().catch(() => null)
    const endpoint = body?.endpoint
    const { p256dh, auth: authSecret } = body?.keys ?? {}
    if (!isPushServiceUrl(endpoint) || !isKey(p256dh) || !isKey(authSecret)) {
      return NextResponse.json({ error: 'Nieprawidłowa subskrypcja' }, { status: 400 })
    }

    const { error } = await supabaseAdmin.from('push_subscriptions').upsert(
      {
        user_id: userId,
        endpoint,
        p256dh,
        auth: authSecret,
        user_agent: request.headers.get('user-agent')?.slice(0, 300) ?? null,
      },
      { onConflict: 'endpoint' }
    )
    if (error) throw new Error(error.message)
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('Error saving push subscription:', error)
    return NextResponse.json({ error: 'Nie udało się włączyć powiadomień' }, { status: 500 })
  }
}

/** Forgets this device. */
export async function DELETE(request: NextRequest) {
  try {
    const { userId: clerkId } = await auth()
    const userId = clerkId && (await getUserIdByClerkId(clerkId))
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const body = await request.json().catch(() => null)
    if (typeof body?.endpoint !== 'string') {
      return NextResponse.json({ error: 'Nieprawidłowa subskrypcja' }, { status: 400 })
    }
    const { error } = await supabaseAdmin
      .from('push_subscriptions')
      .delete()
      .eq('endpoint', body.endpoint)
      .eq('user_id', userId)
    if (error) throw new Error(error.message)
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('Error deleting push subscription:', error)
    return NextResponse.json({ error: 'Nie udało się wyłączyć powiadomień' }, { status: 500 })
  }
}
