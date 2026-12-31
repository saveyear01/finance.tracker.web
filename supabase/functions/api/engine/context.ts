import type { Draft } from './store.ts'
import type { UserRow } from './tables.ts'

/** What every rule gets: the data, who is asking, and when. */
export type Context = {
  db: Draft
  user: UserRow
  householdId: string
  /** The moment of the change, UTC ISO to the microsecond. */
  now: string
  /** The user's own calendar day. */
  today: string
  /** The next id for a new row. The same change always draws the same ids. */
  newId: () => string
}

/**
 * Ids drawn from a seed instead of at random. A change made offline is worked
 * out twice — in the browser at once, on the server when it syncs — and both
 * have to give the new wallet the same id, or a later offline change that uses
 * that wallet would point at nothing.
 *
 * sfc32 over the seed's 128 bits. Not secret, and nothing relies on it being:
 * every row is checked against its household.
 */
export function idsFrom(seed: string): () => string {
  const hex = seed.replaceAll('-', '')
  let [a, b, c, d] = [0, 8, 16, 24].map((at) => parseInt(hex.slice(at, at + 8), 16) | 0)
  const next = (): number => {
    const t = (((a + b) | 0) + d) | 0
    d = (d + 1) | 0
    a = b ^ (b >>> 9)
    b = (c + (c << 3)) | 0
    c = (c << 21) | (c >>> 11)
    c = (c + t) | 0
    return t >>> 0
  }
  for (let i = 0; i < 12; i++) next()

  return () => {
    const word = () => next().toString(16).padStart(8, '0')
    const id = word() + word() + word() + word()
    const variant = ((parseInt(id[16], 16) & 0x3) | 0x8).toString(16)
    return [
      id.slice(0, 8),
      id.slice(8, 12),
      `4${id.slice(13, 16)}`,
      `${variant}${id.slice(17, 20)}`,
      id.slice(20),
    ].join('-')
  }
}
