import { ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'

/**
 * Wraps one player's inputs. When his goals could not be filled in
 * automatically the row turns red, with the reason on a line of its own: the
 * name column is far too narrow for it on a phone.
 */
export function PlayerRow({ issue, children }: { issue: string | undefined; children: ReactNode }) {
  if (!issue) return <>{children}</>
  return (
    <div className="rounded-md bg-red-100 ring-1 ring-red-400">
      {children}
      <p className="px-1 pb-1 font-semibold text-[10px] sm:text-xs text-red-700">
        <AlertTriangle size={12} className="inline-block align-text-bottom mr-1" aria-hidden />
        {issue}
      </p>
    </div>
  )
}
