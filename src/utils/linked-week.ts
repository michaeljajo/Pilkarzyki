/** The gameweek a link asks for with `?kolejka=15`, or null. Browser only. */
export function readLinkedWeek(): number | null {
  const week = Number(new URLSearchParams(window.location.search).get('kolejka'))
  return Number.isInteger(week) && week > 0 ? week : null
}
