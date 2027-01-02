import { daysBetween } from '@engine/dates'

import { env } from '@/config/env'
import { localToday } from '@/features/transactions'

import type { Saving } from '../types'

const whole = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: env.CURRENCY,
  maximumFractionDigits: 0,
})

/** "₱1,500" — a saving is always in whole amounts, so cents would be noise. */
export const formatWhole = (amount: string | number) => whole.format(Number(amount))

/** "Mar 20, 2027" */
export function shortDate(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

export const progressOf = (saving: Saving) =>
  Math.min(100, (Number(saving.saved) / Number(saving.target)) * 100)

/** Where it stands against an even pace: "3 ahead", "2 behind", "On track". */
export function standingOf(saving: Saving): { label: string; late: boolean } {
  if (saving.reached) return { label: 'Reached', late: false }
  if (saving.use_on < localToday()) return { label: 'Date passed', late: true }
  if (saving.ahead < 0) return { label: `${-saving.ahead} behind`, late: true }
  return { label: saving.ahead > 0 ? `${saving.ahead} ahead` : 'On track', late: false }
}

/** "350 days left", "Today", or "Was for" once the day is gone. */
export function timeLeft(saving: Saving): string {
  const days = daysBetween(localToday(), saving.use_on)
  if (days < 0) return 'Was for'
  return days === 0 ? 'Today' : `${plural(days, 'day')} left`
}

/** How often `times` comes to between today and `useOn`: "about once a week". */
export function howOften(useOn: string, times: number): string {
  const every = daysBetween(localToday(), useOn) / times
  if (every < 0.75) return 'more than once a day'
  if (every < 1.5) return 'about every day'
  if (every >= 6.5 && every < 8) return 'about once a week'
  if (every >= 27 && every < 33) return 'about once a month'
  return `about every ${Math.round(every)} days`
}

/** Ready answers to "how many times?", counted from today to the day. */
export function quickTimes(useOn: string): { label: string; times: number }[] {
  const days = daysBetween(localToday(), useOn)
  return [
    { label: 'Every week', times: Math.floor(days / 7) },
    { label: 'Twice a month', times: Math.floor(days / 15.2) },
    { label: 'Every month', times: Math.floor(days / 30.4) },
  ].filter(
    ({ times }, index, all) =>
      times >= 1 && times <= 200 && all.findIndex((other) => other.times === times) === index,
  )
}

