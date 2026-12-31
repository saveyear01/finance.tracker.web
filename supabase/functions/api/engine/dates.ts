/**
 * Calendar arithmetic on "YYYY-MM-DD" strings, which compare in date order as
 * they are. Worked out in UTC so no time zone can move a day.
 */

const DAY = 86_400_000

function utc(year: number, month: number, day: number): Date {
  const date = new Date(0)
  // Not Date.UTC: it reads years 0–99 as 1900–1999.
  date.setUTCFullYear(year, month - 1, day)
  return date
}

function parts(day: string): [number, number, number] {
  return day.split('-').map(Number) as [number, number, number]
}

function format(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(4, '0')
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  return `${year}-${month}-${String(date.getUTCDate()).padStart(2, '0')}`
}

export function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false
  return format(utc(...parts(value))) === value
}

export function addDays(day: string, n: number): string {
  return format(new Date(utc(...parts(day)).getTime() + n * DAY))
}

/** Days from `start` to `end`. */
export function daysBetween(start: string, end: string): number {
  return Math.round((utc(...parts(end)).getTime() - utc(...parts(start)).getTime()) / DAY)
}

/** Every day from `start` to `end`, both included. */
export function eachDay(start: string, end: string): string[] {
  return Array.from({ length: daysBetween(start, end) + 1 }, (_, n) => addDays(start, n))
}

export function lastOfMonth(day: string): string {
  const [year, month] = parts(day)
  return format(utc(year, month + 1, 0))
}

/**
 * `first` moved `n` months on, keeping its day where the month has it. Always
 * counted from `first`, never from the previous step: the 31st lands on the
 * 30th in September and the 31st again in October.
 */
export function addMonths(first: string, n: number): string {
  const [year, month, day] = parts(first)
  const index = month - 1 + n
  const target = format(utc(year + Math.floor(index / 12), (((index % 12) + 12) % 12) + 1, 1))
  const last = Number(lastOfMonth(target).slice(8))
  return `${target.slice(0, 8)}${String(Math.min(day, last)).padStart(2, '0')}`
}

// --- repeating dates, shared by upcoming expenses and reminders -------------

export type Recurrence = 'none' | 'weekly' | 'monthly' | 'yearly'

/** The `n`th date (0 is the first) of something that repeats. */
export function nth(first: string, recurrence: Recurrence, n: number): string {
  if (recurrence === 'weekly') return addDays(first, 7 * n)
  if (recurrence === 'monthly') return addMonths(first, n)
  if (recurrence === 'yearly') return addMonths(first, 12 * n)
  if (n === 0) return first
  throw new Error('A one-off date has no later dates.')
}

/** Every date, oldest first, up to and including `until`. */
export function* dates(first: string, recurrence: Recurrence, until: string): Generator<string> {
  if (recurrence === 'none') {
    if (first <= until) yield first
    return
  }
  for (let n = 0, day = first; day <= until; day = nth(first, recurrence, ++n)) yield day
}

export function isOccurrence(first: string, recurrence: Recurrence, day: string): boolean {
  for (const due of dates(first, recurrence, day)) if (due === day) return true
  return false
}
