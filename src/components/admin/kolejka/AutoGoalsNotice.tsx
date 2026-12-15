import type { AutoGoalsStatus } from './useAutoGoals'

interface AutoGoalsNoticeProps {
  status: AutoGoalsStatus
  /** Players in the visible tab still waiting for the admin. */
  issueCount: number
}

/** One line telling the admin what the automatic lookup did and what is left. */
export function AutoGoalsNotice({ status, issueCount }: AutoGoalsNoticeProps) {
  if (status === 'idle') return null

  const { className, text } = describe(status, issueCount)
  return (
    <p role="status" className={`rounded-lg border px-3 py-2 text-xs sm:text-sm ${className}`}>
      {text}
    </p>
  )
}

function describe(status: Exclude<AutoGoalsStatus, 'idle'>, issueCount: number) {
  if (status === 'loading') {
    return { className: 'border-gray-200 bg-white text-gray-600', text: 'Pobieranie wyników…' }
  }
  if (status === 'unavailable') {
    return {
      className: 'border-amber-300 bg-amber-50 text-amber-800',
      text: 'Nie udało się pobrać wyników automatycznie. Wpisz gole ręcznie.',
    }
  }
  if (issueCount > 0) {
    return {
      className: 'border-red-300 bg-red-50 text-red-800 font-medium',
      text: `Do ręcznego wpisania (na czerwono): ${issueCount}. Zaznacz „rozegrał mecz”, gdy wpiszesz wynik.`,
    }
  }
  return {
    className: 'border-green-300 bg-green-50 text-green-800',
    text: 'Gole uzupełniają się automatycznie w trakcie meczów. Ręcznie poprawionych wyników automat już nie zmienia.',
  }
}
