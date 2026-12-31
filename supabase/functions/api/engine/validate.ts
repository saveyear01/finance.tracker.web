/**
 * Checking what a request carries, before any rule runs. Each check takes the
 * raw value and returns it in the shape the rules expect, or throws. The
 * messages are the ones the app already shows under its fields.
 */
import { isDate } from './dates.ts'
import { ApiError, type FieldError, invalid } from './errors.ts'
import { scaled, unscaled } from './money.ts'

class Refused extends Error {
  readonly errors: FieldError[]
  constructor(errors: FieldError[]) {
    super(errors[0]?.msg)
    this.errors = errors
  }
}

export type Check<T> = (value: unknown, loc: string[]) => T

function refuse(loc: string[], msg: string, type: string): never {
  throw new Refused([{ loc, msg, type }])
}

/** Run a check, turning a refusal into the 422 the app reads. */
export function parse<T>(check: Check<T>, value: unknown, where: 'body' | 'query' | 'path'): T {
  try {
    return check(value, [where])
  } catch (error) {
    throw error instanceof Refused ? invalid(error.errors) : error
  }
}

/** A rule across several fields failed. */
export function rule(loc: string[], message: string): never {
  refuse(loc, `Value error, ${message}`, 'value_error')
}

type Shape = Record<string, Check<unknown>>
type Parsed<S extends Shape> = { [K in keyof S]: ReturnType<S[K]> }

/** An object's fields, every one checked so all the problems come back at once. */
export function object<S extends Shape>(
  shape: S,
  then?: (parsed: Parsed<S>, loc: string[]) => void,
  { strict = false } = {},
): Check<Parsed<S>> {
  return (value, loc) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      refuse(loc, 'Input should be a valid dictionary or object', 'model_attributes_type')
    }
    const input = value as Record<string, unknown>
    const errors: FieldError[] = []
    const parsed: Record<string, unknown> = {}
    for (const [key, check] of Object.entries(shape)) {
      try {
        parsed[key] = check(input[key], [...loc, key])
      } catch (error) {
        if (!(error instanceof Refused)) throw error
        errors.push(...error.errors)
      }
    }
    if (strict) {
      for (const key of Object.keys(input)) {
        if (!(key in shape)) {
          errors.push({
            loc: [...loc, key],
            msg: 'Extra inputs are not permitted',
            type: 'extra_forbidden',
          })
        }
      }
    }
    if (errors.length) throw new Refused(errors)
    then?.(parsed as Parsed<S>, loc)
    return parsed as Parsed<S>
  }
}

function required(value: unknown, loc: string[]): void {
  if (value === undefined) refuse(loc, 'Field required', 'missing')
}

/** Left out or null reads as null. */
export function optional<T>(check: Check<T>): Check<T | null> {
  return (value, loc) => (value === undefined || value === null ? null : check(value, loc))
}

/** Left out reads as `fallback`; null is still an error. */
export function withDefault<T>(check: Check<T>, fallback: T): Check<T> {
  return (value, loc) => (value === undefined ? fallback : check(value, loc))
}

/** Left out stays undefined; null is still an error — for partial updates. */
export function ifSent<T>(check: Check<T>): Check<T | undefined> {
  return (value, loc) => {
    if (value === null) rule(loc.slice(0, -1), `${loc.at(-1)} cannot be null.`)
    return value === undefined ? undefined : check(value, loc)
  }
}

export function text({ min = 0, max }: { min?: number; max: number }): Check<string> {
  return (value, loc) => {
    required(value, loc)
    if (typeof value !== 'string') refuse(loc, 'Input should be a valid string', 'string_type')
    const trimmed = value.trim()
    // Characters, not UTF-16 units: an emoji is one, as Postgres counts it.
    const length = [...trimmed].length
    const plural = (n: number) => `${n} character${n === 1 ? '' : 's'}`
    if (length < min) {
      refuse(loc, `String should have at least ${plural(min)}`, 'string_too_short')
    }
    if (length > max) refuse(loc, `String should have at most ${plural(max)}`, 'string_too_long')
    return trimmed
  }
}

/** Not trimmed — for a search, where a space can be part of it. */
export function rawText(max: number): Check<string> {
  return (value, loc) => {
    required(value, loc)
    if (typeof value !== 'string') refuse(loc, 'Input should be a valid string', 'string_type')
    if ([...value].length > max) {
      refuse(loc, `String should have at most ${max} characters`, 'string_too_long')
    }
    return value
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export const uuid: Check<string> = (value, loc) => {
  required(value, loc)
  const id = typeof value === 'string' ? value.toLowerCase() : ''
  if (!UUID.test(id)) refuse(loc, 'Input should be a valid UUID', 'uuid_parsing')
  return id
}

export const date: Check<string> = (value, loc) => {
  required(value, loc)
  if (typeof value !== 'string' || !isDate(value)) {
    refuse(loc, 'Input should be a valid date', 'date_parsing')
  }
  return value
}

/** "14:30" or "14:30:00" → "14:30:00". */
export const time: Check<string> = (value, loc) => {
  required(value, loc)
  const match =
    typeof value === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(value) : null
  if (!match) refuse(loc, 'Input should be in a valid time format', 'time_parsing')
  return `${match[1]}:${match[2]}:${match[3] ?? '00'}`
}

export const month: Check<string> = (value, loc) => {
  required(value, loc)
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
    refuse(loc, 'Input should be a month like 2026-09', 'string_pattern_mismatch')
  }
  return value
}

const TRUE = ['true', '1', 'yes', 'on', 'y', 't']
const FALSE = ['false', '0', 'no', 'off', 'n', 'f']

export const bool: Check<boolean> = (value, loc) => {
  required(value, loc)
  const word = String(value).toLowerCase()
  if (value === true || value === 1 || (typeof value === 'string' && TRUE.includes(word))) {
    return true
  }
  if (value === false || value === 0 || (typeof value === 'string' && FALSE.includes(word))) {
    return false
  }
  return refuse(loc, 'Input should be a valid boolean', 'bool_parsing')
}

export function int({ min, max }: { min: number; max: number }): Check<number> {
  return (value, loc) => {
    required(value, loc)
    const number =
      typeof value === 'number'
        ? value
        : typeof value === 'string' && /^\s*[+-]?\d+(\.0+)?\s*$/.test(value)
          ? Number(value)
          : NaN
    if (!Number.isInteger(number)) {
      refuse(loc, 'Input should be a valid integer', 'int_parsing')
    }
    if (number < min) {
      refuse(loc, `Input should be greater than or equal to ${min}`, 'greater_than_equal')
    }
    if (number > max) {
      refuse(loc, `Input should be less than or equal to ${max}`, 'less_than_equal')
    }
    return number
  }
}

/** A decimal as a string with exactly `places` places. */
function decimal(
  { digits, places }: { digits: number; places: number },
  bounds: (value: bigint, loc: string[]) => void,
): Check<string> {
  return (value, loc) => {
    required(value, loc)
    const raw =
      typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : ''
    if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(raw)) {
      refuse(loc, 'Input should be a valid decimal', 'decimal_parsing')
    }
    const [whole, fraction = ''] = raw.replace(/^[+-]/, '').split('.')
    const kept = fraction.replace(/0+$/, '')
    const integer = whole.replace(/^0+/, '')
    const scaledValue = scaled(raw, places)
    // The bounds first, as the API checked them: "0" is too small, whatever its shape.
    if (kept.length <= places) bounds(scaledValue, loc)
    if (kept.length > places) {
      refuse(
        loc,
        `Decimal input should have no more than ${places} decimal places`,
        'decimal_max_places',
      )
    }
    if (integer.length > digits - places) {
      refuse(
        loc,
        `Decimal input should have no more than ${digits} digits in total`,
        'decimal_max_digits',
      )
    }
    return unscaled(scaledValue, places)
  }
}

/** Money a person sends: always positive, to the cent. */
export const amount: Check<string> = decimal({ digits: 18, places: 2 }, (value, loc) => {
  if (value <= 0n) refuse(loc, 'Input should be greater than 0', 'greater_than')
})

export const amountOrZero: Check<string> = decimal({ digits: 18, places: 2 }, (value, loc) => {
  if (value < 0n) refuse(loc, 'Input should be greater than or equal to 0', 'greater_than_equal')
})

/** A monthly percentage, 0–100 to three places. */
export const rate: Check<string> = decimal({ digits: 6, places: 3 }, (value, loc) => {
  if (value < 0n) refuse(loc, 'Input should be greater than or equal to 0', 'greater_than_equal')
  if (value > 100_000n) {
    refuse(loc, 'Input should be less than or equal to 100', 'less_than_equal')
  }
})

export function oneOf<const T extends string>(...options: T[]): Check<T> {
  return (value, loc) => {
    required(value, loc)
    if (!options.includes(value as T)) {
      const quoted = options.map((option) => `'${option}'`)
      const last = quoted.pop()
      refuse(
        loc,
        `Input should be ${quoted.length ? `${quoted.join(', ')} or ${last}` : last}`,
        'enum',
      )
    }
    return value as T
  }
}

export function list<T>(check: Check<T>): Check<T[]> {
  return (value, loc) => {
    required(value, loc)
    if (!Array.isArray(value)) refuse(loc, 'Input should be a valid list', 'list_type')
    return value.map((item, index) => check(item, [...loc, String(index)]))
  }
}

export const name = text({ min: 1, max: 100 })
export const note = optional(text({ max: 500 }))

export { ApiError }
