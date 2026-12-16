import { NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { getUserIdByClerkId, userAdminsAnyLeague } from '@/lib/auth-helpers'
import { sendToDevices } from '@/lib/push'

/** Sends a test notification to the calling admin's own devices. */
export async function POST() {
  try {
    const { userId: clerkId } = await auth()
    if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!(await userAdminsAnyLeague(clerkId))) {
      return NextResponse.json({ error: 'Forbidden - Admin only' }, { status: 403 })
    }
    const userId = await getUserIdByClerkId(clerkId)
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const delivered = await sendToDevices(
      userId,
      { title: '⚽ Test powiadomień', body: 'Działa! Tak będą wyglądać powiadomienia.', url: '/leagues', tag: 'test' },
      60
    )
    return NextResponse.json({ delivered })
  } catch (error) {
    console.error('Error sending test notification:', error)
    return NextResponse.json({ error: 'Nie udało się wysłać powiadomienia' }, { status: 500 })
  }
}
