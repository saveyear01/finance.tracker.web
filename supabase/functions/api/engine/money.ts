/**
 * Money, exactly. Amounts travel and are stored as decimal strings
 * ("1500.00") and are only ever added up as whole cents in a BigInt — never a
 * float, which is the rule the API kept with `Decimal`.
 */

/** "1500.00" → 150000n */
export function cents(value: string): bigint {
  return scaled(value, 2)
}

/** 150000n → "1500.00" */
export function dec(value: bigint): string {
  return unscaled(value, 2)
}

/** A decimal string as a whole number of 10^-places. */
export function scaled(value: string, places: number): bigint {
  const negative = value.startsWith('-')
  const [whole, fraction = ''] = value.replace(/^[+-]/, '').split('.')
  const digits = BigInt((whole || '0') + fraction.slice(0, places).padEnd(places, '0'))
  return negative ? -digits : digits
}

export function unscaled(value: bigint, places: number): string {
  const digits = abs(value).toString().padStart(places + 1, '0')
  return `${value < 0n ? '-' : ''}${digits.slice(0, -places)}.${digits.slice(-places)}`
}

/** 150000n → "1,500.00", for messages. */
export function pretty(value: bigint): string {
  const [whole, fraction] = dec(value).split('.')
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fraction}`
}

export const abs = (value: bigint): bigint => (value < 0n ? -value : value)
export const max = (a: bigint, b: bigint): bigint => (a > b ? a : b)
export const min = (a: bigint, b: bigint): bigint => (a < b ? a : b)
export const sum = (values: Iterable<bigint>): bigint => {
  let total = 0n
  for (const value of values) total += value
  return total
}

/** Divide two non-negative numbers, rounding half up. */
export function divideHalfUp(numerator: bigint, denominator: bigint): bigint {
  return (numerator * 2n + denominator) / (denominator * 2n)
}

/** For sorting: -1, 0 or 1. */
export function compare<T extends string | number | bigint>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0
}
