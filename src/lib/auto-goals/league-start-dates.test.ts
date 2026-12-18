import { describe, expect, it } from 'vitest'
import { keepCountingFixtures, parseLeagueStartDates } from './league-start-dates'
import type { Fixture } from './types'

const fixture = (id: string, league: string, kickoff: string): Fixture => ({
  id,
  league,
  state: 'scheduled',
  kickoff: new Date(kickoff),
  teamIds: [],
})

describe('parseLeagueStartDates', () => {
  it('reads dates by league', () => {
    expect(parseLeagueStartDates({ 'ita.1': '2027-01-08T17:00:00Z' })).toEqual({
      'ita.1': new Date('2027-01-08T17:00:00Z'),
    })
  })

  it('treats nothing as no later starts', () => {
    expect(parseLeagueStartDates({})).toEqual({})
    expect(parseLeagueStartDates(null)).toEqual({})
  })

  it.each([[[]], ['2027-01-08'], [{ 'ita.1': 'piątek' }], [{ 'ita.1': 5 }]])('refuses %j', (raw) => {
    expect(() => parseLeagueStartDates(raw)).toThrow('league_start_dates')
  })
})

describe('keepCountingFixtures', () => {
  const fixtures = [
    fixture('midweek', 'ita.1', '2027-01-06T19:45:00Z'),
    fixture('weekend', 'ita.1', '2027-01-10T14:00:00Z'),
    fixture('friday', 'ita.1', '2027-01-08T17:00:00Z'),
    fixture('england', 'eng.1', '2027-01-06T19:45:00Z'),
  ]

  it('drops only the matches of a later-starting league played before it starts', () => {
    const kept = keepCountingFixtures(fixtures, { 'ita.1': new Date('2027-01-08T17:00:00Z') })
    expect(kept.map(({ id }) => id)).toEqual(['weekend', 'friday', 'england'])
  })

  it('keeps everything without later starts', () => {
    expect(keepCountingFixtures(fixtures, {})).toEqual(fixtures)
  })
})
