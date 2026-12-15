import { foldText } from '@/lib/draft-players'

// Letters Unicode decomposition leaves alone, so "Łukasz" still folds to ASCII.
const UNDECOMPOSED: Record<string, string> = {
  ł: 'l', ø: 'o', đ: 'd', ð: 'd', ı: 'i', ß: 'ss', æ: 'ae', œ: 'oe', þ: 'th',
}

/** Players ESPN lists under another name than ours, folded: ours -> ESPN's. */
const ALIASES: Record<string, string> = {
  'anastasios douvikas': 'tasos douvikas',
}

function nameTokens(name: string): string[] {
  return foldText(name)
    .replace(/[łøđðıßæœþ]/g, (letter) => UNDECOMPOSED[letter])
    .replace(/['’`]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

const containsAll = (inner: string[], outer: string[]) =>
  inner.length > 0 && inner.every((token) => outer.includes(token))

/**
 * Finds a player in his club's squad by name, from the strictest rule to the
 * loosest: same name, same words in any order, one name containing the other
 * ("Igor Thiago" / "Igor Thiago Nascimento"), then same surname and first
 * initial ("Abde Ezzalzouli" / "Abdessamad Ezzalzouli").
 *
 * Returns null when nobody fits or several do: the caller flags the player for
 * the admin, which beats crediting goals to a namesake.
 */
export function findInSquad<T extends { name: string }>(fullName: string, squad: T[]): T | null {
  const ours = nameTokens(fullName)
  if (ours.length === 0) return null
  const wanted = ALIASES[ours.join(' ')]?.split(' ') ?? ours
  const ordered = wanted.join(' ')
  const sorted = [...wanted].sort().join(' ')

  const rules: Array<(tokens: string[]) => boolean> = [
    (tokens) => tokens.join(' ') === ordered,
    (tokens) => [...tokens].sort().join(' ') === sorted,
    (tokens) => containsAll(wanted, tokens) || containsAll(tokens, wanted),
    (tokens) =>
      wanted.length > 1 &&
      tokens.length > 1 &&
      tokens.at(-1) === wanted.at(-1) &&
      tokens[0][0] === wanted[0][0],
  ]

  const candidates = squad.map((player) => ({ player, tokens: nameTokens(player.name) }))
  for (const rule of rules) {
    const hits = candidates.filter(({ tokens }) => rule(tokens))
    if (hits.length === 1) return hits[0].player
    if (hits.length > 1) return null
  }
  return null
}
