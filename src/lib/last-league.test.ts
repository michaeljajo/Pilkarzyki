import { describe, expect, it } from 'vitest'
import { lastLeagueHref, leagueIdFromPath, parseLeagueId } from './last-league'

const ID = '3f1c2a9e-7b4d-4e2a-9c1f-0a1b2c3d4e5f'

describe('leagueIdFromPath', () => {
  it('reads the league from its pages', () => {
    expect(leagueIdFromPath(`/leagues/${ID}`)).toBe(ID)
    expect(leagueIdFromPath(`/leagues/${ID}/`)).toBe(ID)
    expect(leagueIdFromPath(`/leagues/${ID}/squad`)).toBe(ID)
    expect(leagueIdFromPath(`/leagues/${ID}/league/table`)).toBe(ID)
  })

  it('normalises the case of the id', () => {
    expect(leagueIdFromPath(`/leagues/${ID.toUpperCase()}/squad`)).toBe(ID)
  })

  it('ignores paths that are not a league', () => {
    expect(leagueIdFromPath('/leagues')).toBeNull()
    expect(leagueIdFromPath('/leagues/')).toBeNull()
    expect(leagueIdFromPath('/leagues/new')).toBeNull()
    expect(leagueIdFromPath('/')).toBeNull()
    expect(leagueIdFromPath(`/api/leagues/${ID}`)).toBeNull()
    expect(leagueIdFromPath(`/leagues/${ID}x/squad`)).toBeNull()
  })
})

describe('parseLeagueId', () => {
  it('accepts a UUID and rejects anything else', () => {
    expect(parseLeagueId(ID)).toBe(ID)
    expect(parseLeagueId(undefined)).toBeNull()
    expect(parseLeagueId('')).toBeNull()
    expect(parseLeagueId('new')).toBeNull()
    expect(parseLeagueId(`${ID}/../x`)).toBeNull()
  })
})

describe('lastLeagueHref', () => {
  it('goes straight to Skład', () => {
    expect(lastLeagueHref(ID)).toBe(`/leagues/${ID}/squad`)
  })
})
