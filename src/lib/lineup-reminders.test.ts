import { describe, expect, it } from 'vitest'
import { buildReminder, isReminderDue, reminderTime } from './lineup-reminders'

/** Kolejka 15: Friday 18:00 Warsaw, in winter. */
const START = '2026-12-18T17:00:00Z'

describe('reminderTime', () => {
  it('is 16:00 in Warsaw on the first day, in winter and in summer', () => {
    expect(reminderTime(START)).toEqual(new Date('2026-12-18T15:00:00Z'))
    expect(reminderTime('2027-04-23T16:00:00Z')).toEqual(new Date('2027-04-23T14:00:00Z'))
  })

  it('follows a gameweek that starts on another day', () => {
    expect(reminderTime('2027-01-05T17:00:00Z')).toEqual(new Date('2027-01-05T15:00:00Z'))
  })
})

describe('isReminderDue', () => {
  const lock = '2026-12-18T23:01:00Z'
  it.each([
    ['2026-12-18T14:59:59Z', false],
    ['2026-12-18T15:00:00Z', true],
    ['2026-12-18T17:30:00Z', true],
    ['2026-12-18T23:01:00Z', false],
  ])('at %s: %s', (now, due) => {
    expect(isReminderDue(START, lock, new Date(now))).toBe(due)
  })

  it('stops at the manager’s own deadline', () => {
    expect(isReminderDue(START, START, new Date('2026-12-18T17:00:00Z'))).toBe(false)
  })
})

describe('buildReminder', () => {
  const input = {
    leagueId: 'l',
    gameweek: { id: 'gw', week: 15 },
    deadline: { at: '2026-12-18T19:30:00Z', club: 'Bayern Munchen' },
  }

  it('gives the time in Warsaw and the club that sets it', () => {
    expect(buildReminder(input)).toEqual({
      title: '⏰ Ustaw skład na kolejkę 15',
      body: 'Skład zamyka się o 20:30 (Bayern Munchen).',
      url: '/leagues/l/squad',
      tag: 'lineup_reminder:gw',
    })
  })

  it('leaves out the club when the deadline is the lock', () => {
    expect(buildReminder({ ...input, deadline: { at: '2026-12-18T23:01:00Z', club: null } }).body).toBe(
      'Skład zamyka się o 00:01.'
    )
  })
})
