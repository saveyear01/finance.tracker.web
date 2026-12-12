import { transactionKeys } from '@/features/transactions'

/**
 * Query-key factory for the reminders feature.
 *
 * Under the transactions key on purpose, as Upcoming's due lists are: a date
 * that recorded an entry is done only while that entry stands, so anything
 * that changes the ledger — deleting the entry in the activity, say, which
 * invalidates `transactionKeys.all` — must refresh reminders too.
 */
export const reminderKeys = {
  all: [...transactionKeys.all, 'reminders'] as const,
  list: (today: string) => [...reminderKeys.all, 'list', today] as const,
  occurrences: (start: string, end: string, today: string) =>
    [...reminderKeys.all, 'occurrences', { start, end, today }] as const,
}
