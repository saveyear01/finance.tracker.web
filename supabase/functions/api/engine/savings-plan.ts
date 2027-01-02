/**
 * The amounts a saving is put together from. Pure, and the only place they are
 * worked out: the form previews with it, and the rules save what it says.
 */
export type Spread = 'equal' | 'climb' | 'small'
export const MAX_TIMES = 200
export const MAX_TARGET = 99_999_999

const UNITS = [1000, 500, 200, 100, 50, 20, 10, 5, 1]

/**
 * `times` whole amounts, none under `smallest`, adding up to EXACTLY `target`,
 * smallest first. Null when it can't be done: that many of the smallest is
 * already more than the target.
 *
 * - equal: as even as whole amounts allow;
 * - climb: a steady climb from small to large;
 * - small: mostly small ones, a few big ones.
 */
export function planAmounts(
  target: number,
  times: number,
  smallest: number,
  spread: Spread,
): number[] | null {
  if (![target, times, smallest].every((n) => Number.isSafeInteger(n) && n > 0)) return null
  if (times > MAX_TIMES || times * smallest > target) return null
  if (spread === 'equal' || times === 1) {
    const base = Math.floor(target / times)
    const over = target - base * times
    return Array.from({ length: times }, (_, i) => base + (i >= times - over ? 1 : 0))
  }

  const power = spread === 'small' ? 3 : 1
  const weights = Array.from({ length: times }, (_, i) => (i / (times - 1)) ** power)
  const total = weights.reduce((a, b) => a + b, 0)
  const extra = target - times * smallest
  const raw = weights.map((weight) => (extra * weight) / total)
  // Round steps, so the amounts are ones you'd really hand over.
  const step = raw[times - 1] / Math.min(times - 1, 24)
  const unit = UNITS.find((u) => u <= step) ?? 1
  const out = raw.map((value) => Math.floor(value / unit) * unit)
  let rest = extra - out.reduce((a, b) => a + b, 0)
  const order = raw
    .map((value, index) => ({ index, over: value % unit }))
    .sort((a, b) => b.over - a.over || b.index - a.index)
  for (let k = 0; rest >= unit; k = (k + 1) % times) {
    out[order[k].index] += unit
    rest -= unit
  }
  out.sort((a, b) => a - b)
  out[times - 1] += rest
  return out.map((value) => value + smallest)
}
