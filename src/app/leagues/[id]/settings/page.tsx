import { auth } from '@clerk/nextjs/server'
import { NotificationSettings } from '@/components/notifications/NotificationSettings'
import { verifyLeagueAdmin } from '@/lib/auth-helpers'
import { TeamNameSettings } from './TeamNameSettings'

export default async function LeagueSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: leagueId } = await params
  const { userId } = await auth()
  const isAdmin = userId ? (await verifyLeagueAdmin(userId, leagueId)).isAdmin : false

  return (
    <div className="flex flex-col gap-6">
      <TeamNameSettings leagueId={leagueId} />
      <NotificationSettings isAdmin={isAdmin} />
    </div>
  )
}
