import { ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'

interface PlayerRowProps {
  /** Away rows are mirrored: name first, controls against the right edge. */
  side: 'home' | 'away'
  /** Player's name with his goal icons and own-goal label. */
  name: ReactNode
  nameClassName?: string
  /** Why his goals could not be filled in automatically, if they could not. */
  issue: string | undefined
  /** The row's controls: checkbox, goal stepper and own-goal toggle. */
  children: ReactNode
}

/**
 * One player's name and inputs in a two-column match card.
 *
 * The controls alone take up about three quarters of a column on a phone, so
 * there the name gets a line of its own above them; next to them, a long
 * surname would push the away column out of the card.
 *
 * When the player's goals could not be filled in automatically the row turns
 * red, with the reason underneath.
 */
export function PlayerRow({ side, name, nameClassName = '', issue, children }: PlayerRowProps) {
  const isHome = side === 'home'
  const nameLine = (
    <p
      className={`order-first sm:order-none w-full sm:w-auto min-w-0 mb-0 wrap-break-word text-[11px] sm:text-sm ${
        isHome ? 'text-left' : 'text-right'
      } ${nameClassName}`}
    >
      {name}
    </p>
  )

  return (
    <div
      className={
        // The outer edge is pulled out by its own padding, so the controls stay
        // in line with the rows that are not highlighted.
        issue
          ? `rounded-md bg-red-100 ring-1 ring-red-400 pt-1 sm:pt-0 ${isHome ? '-ml-1 pl-1' : '-mr-1 pr-1'}`
          : undefined
      }
    >
      <div
        className={`flex flex-wrap sm:flex-nowrap items-center gap-x-1 gap-y-0.5 sm:gap-2 sm:min-h-[32px] ${
          isHome ? '' : 'justify-end'
        }`}
      >
        {!isHome && nameLine}
        {children}
        {isHome && nameLine}
      </div>
      {issue && (
        <p
          className={`pb-1 font-semibold text-[10px] sm:text-xs text-red-700 ${isHome ? 'pr-1' : 'pl-1'}`}
        >
          <AlertTriangle size={12} className="inline-block align-text-bottom mr-1" aria-hidden />
          {issue}
        </p>
      )}
    </div>
  )
}
