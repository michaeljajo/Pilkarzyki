import { describe, expect, it } from 'vitest'
import { buildReminder, isReminderDue } from './lineup-reminders'

const DEADLINE = '2026-12-18T19:30:00Z'
const before = (minutes: number) => new Date(new Date(DEADLINE).getTime() - minutes * 60_000)

describe('isReminderDue', () => {
  it.each([
    [61, false],
    [60, true],
    [12, true],
    [0.5, true],
    [0, false],
    [-1, false],
  ])('%s minutes before the deadline: %s', (minutes, due) => {
    expect(isReminderDue(DEADLINE, before(minutes))).toBe(due)
  })
})

describe('buildReminder', () => {
  const input = {
    leagueId: 'l',
    gameweek: { id: 'gw', week: 15 },
    deadline: { at: DEADLINE, club: 'Bayern Munchen' },
    now: before(59.5),
    onlyCup: false,
    defaultWillPlay: true,
  }

  it('gives the time in Warsaw and the club that sets it', () => {
    expect(buildReminder(input)).toEqual({
      title: '⏰ Ustaw skład na kolejkę 15',
      body: 'Zostało 60 min — skład zamyka się o 20:30 (Bayern Munchen). Jeśli nic nie zmienisz, zagra żelazko.',
      url: '/leagues/l/squad',
      tag: 'lineup_reminder:gw',
    })
  })

  it('leaves out the club and the default when there is none', () => {
    const { title, body } = buildReminder({
      ...input,
      deadline: { at: DEADLINE, club: null },
      onlyCup: true,
      defaultWillPlay: false,
    })
    expect(title).toBe('⏰ Ustaw skład pucharowy na kolejkę 15')
    expect(body).toBe('Zostało 60 min — skład zamyka się o 20:30.')
  })
})
