import { formatMoney } from '@/lib/money'

import type {
  Notify,
  Recorded,
  Recurrence,
  Reminder,
  ReminderAction,
  ReminderActionKind,
  ReminderBase,
} from '../types'

const pad = (n: number) => String(n).padStart(2, '0')

/** A YYYY-MM-DD as a local date — never through `new Date(iso)`, which
 * reads it as UTC and can land on the day before. */
export function asDate(iso: string): Date {
  const [year, month, day] = iso.split('-').map(Number)
  return new Date(year, month - 1, day)
}

export function isoOf(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function addDays(iso: string, days: number): string {
  const date = asDate(iso)
  date.setDate(date.getDate() + days)
  return isoOf(date)
}

export function daysBetween(from: string, to: string): number {
  return Math.round((asDate(to).getTime() - asDate(from).getTime()) / 86_400_000)
}

/** "Dec 10". */
export function shortDate(iso: string): string {
  return asDate(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

/** "Thu, Dec 10" — with the year when it isn't this one. */
export function longDate(iso: string, today: string): string {
  return asDate(iso).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(iso.slice(0, 4) !== today.slice(0, 4) && { year: 'numeric' }),
  })
}

/** "14:00:00" → "2:00 PM". */
export function timeText(time: string | null): string {
  if (!time) return ''
  const [hours, minutes] = time.split(':').map(Number)
  return `${hours % 12 || 12}:${pad(minutes)} ${hours < 12 ? 'AM' : 'PM'}`
}

/** Where a date stands in words: "2 days late", "Today, 2:00 PM",
 * "Tomorrow", "Mon, Dec 14", "Sun, Jan 3, 2027". */
export function whenText(showsOn: string, time: string | null, today: string): string {
  const days = daysBetween(today, showsOn)
  const at = time ? `, ${timeText(time)}` : ''
  if (days < 0) return `${-days} ${days === -1 ? 'day' : 'days'} late`
  if (days === 0) return `Today${at}`
  if (days === 1) return `Tomorrow${at}`
  return `${longDate(showsOn, today)}${at}`
}

const ordinal = (n: number) => {
  const tens = n % 100
  if (tens >= 11 && tens <= 13) return `${n}th`
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
}

export const REPEAT_SHORT: Record<Recurrence, string> = {
  none: 'Once',
  weekly: 'Weekly',
  monthly: 'Monthly',
  yearly: 'Yearly',
}

/** "Every month on the 3rd" — read from the FIRST date, the anchor. */
export function repeatText(reminder: Pick<ReminderBase, 'recurrence' | 'due_date'>): string {
  const first = asDate(reminder.due_date)
  switch (reminder.recurrence) {
    case 'none':
      return 'Once'
    case 'weekly':
      return `Every week on ${first.toLocaleDateString('en-US', { weekday: 'long' })}`
    case 'monthly':
      return `Every month on the ${ordinal(first.getDate())}`
    case 'yearly':
      return `Every year on ${first.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}`
  }
}

export const NOTIFY_TEXT: Record<Notify, string> = {
  none: 'No notification',
  on_day: 'On the day',
  day_before: 'The day before',
}

export const ACTION_LABEL: Record<ReminderActionKind, string> = {
  expense: 'Expense',
  income: 'Income',
  reallocation: 'Move',
  transfer: 'Transfer',
  debt_payment: 'Pay debt',
}

/** The drawer's primary button: "Record the move", "Pay BPI Mastercard". */
export function actionButton(action: ReminderAction): string {
  switch (action.kind) {
    case 'debt_payment':
      return action.debt_name ? `Pay ${action.debt_name}` : 'Pay the debt'
    case 'reallocation':
      return 'Record the move'
    default:
      return `Record the ${action.kind}`
  }
}

/** "From Savings · BPI" — what it records, from where. */
export function actionText(action: ReminderAction): string {
  const wallet = action.wallet_name ?? 'a wallet'
  const fund = action.fund_name ?? 'an allocation'
  const place = action.wallet_name ? `${fund} · ${action.wallet_name}` : fund
  switch (action.kind) {
    case 'expense':
      return `From ${place}`
    case 'income':
      return action.auto_allocate ? 'Split by Income split' : `Into ${place}`
    case 'reallocation':
      return `${fund} → ${action.to_fund_name ?? 'an allocation'}`
    case 'transfer':
      return `${wallet} → ${action.to_wallet_name ?? 'a wallet'} · ${fund}`
    case 'debt_payment':
      return `Pay ${action.debt_name ?? 'a debt'} from ${place}`
  }
}

/** What a done date recorded: "Moved ₱5,000.00". */
export function recordedText(recorded: Recorded): string {
  const amount = formatMoney(recorded.amount)
  switch (recorded.type) {
    case 'income':
    case 'income_auto_split':
      return `Income ${amount}`
    case 'reallocation':
      return `Moved ${amount}`
    case 'transfer':
      return `Transferred ${amount}`
    default:
      return `Paid ${amount}`
  }
}

export type ReminderSection = {
  id: 'overdue' | 'today' | 'week' | 'later'
  title: string
  reminders: Reminder[]
}

/** Overdue, Today, Next 7 days, Later — each by the day it shows on. */
export function sectionsOf(reminders: Reminder[], today: string): ReminderSection[] {
  const week = addDays(today, 7)
  const open = reminders.filter((reminder) => reminder.current)
  const on = (reminder: Reminder) => reminder.current?.shows_on ?? ''
  return [
    { id: 'overdue' as const, title: 'Overdue', reminders: open.filter((r) => on(r) < today) },
    { id: 'today' as const, title: 'Today', reminders: open.filter((r) => on(r) === today) },
    {
      id: 'week' as const,
      title: 'Next 7 days',
      reminders: open.filter((r) => on(r) > today && on(r) <= week),
    },
    { id: 'later' as const, title: 'Later', reminders: open.filter((r) => on(r) > week) },
  ].filter((section) => section.reminders.length > 0)
}

/** First and last day of the month `iso` falls in. */
export function monthBounds(iso: string): { start: string; end: string } {
  const date = asDate(iso)
  return {
    start: isoOf(new Date(date.getFullYear(), date.getMonth(), 1)),
    end: isoOf(new Date(date.getFullYear(), date.getMonth() + 1, 0)),
  }
}

/** "December 2026". */
export function monthTitle(iso: string): string {
  return asDate(iso).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
}
