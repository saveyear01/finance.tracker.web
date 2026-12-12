import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { fundKeys } from '@/features/funds'
import { localToday, transactionKeys } from '@/features/transactions'
import { walletKeys } from '@/features/wallets'

import {
  createReminder,
  deleteReminder,
  listOccurrences,
  listReminders,
  markDone,
  snoozeReminder,
  undoDone,
  updateReminder,
} from '../api/reminders-api'
import { reminderKeys } from '../api/reminders-keys'
import type { Reminder } from '../types'

/** Every reminder still to do, soonest first, as of the user's today. */
export function useReminders() {
  const today = localToday()
  const query = useQuery({
    queryKey: reminderKeys.list(today),
    queryFn: () => listReminders(today),
  })
  return { ...query, reminders: query.data ?? [], today }
}

/** How many reminders are overdue — the nav's badge and Plan's dot. */
export function useRemindersOverdue(): number {
  const { reminders } = useReminders()
  return reminders.filter((reminder) => reminder.current?.status === 'overdue').length
}

/** Every date in a window, done or not — the calendar, "Done this month". */
export function useReminderOccurrences(start: string, end: string) {
  const today = localToday()
  const query = useQuery({
    queryKey: reminderKeys.occurrences(start, end, today),
    queryFn: () => listOccurrences({ start, end, today }),
  })
  return { ...query, occurrences: query.data ?? [] }
}

/** Changing a reminder changes reminders, nothing else. */
function useInvalidateReminders() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: reminderKeys.all })
}

export function useCreateReminder() {
  const invalidate = useInvalidateReminders()
  return useMutation({ mutationFn: createReminder, onSuccess: invalidate })
}

export function useUpdateReminder() {
  const invalidate = useInvalidateReminders()
  return useMutation({ mutationFn: updateReminder, onSuccess: invalidate })
}

export function useDeleteReminder() {
  const invalidate = useInvalidateReminders()
  return useMutation({ mutationFn: deleteReminder, onSuccess: invalidate })
}

export function useSnoozeReminder() {
  const invalidate = useInvalidateReminders()
  return useMutation({ mutationFn: snoozeReminder, onSuccess: invalidate })
}

export function useUndoDone() {
  const invalidate = useInvalidateReminders()
  return useMutation({ mutationFn: undoDone, onSuccess: invalidate })
}

/**
 * Marking done. With an action it records an entry, so every balance may
 * have changed: the ledger (which also refreshes reminders, debts and the
 * due lists — their keys sit under it), wallets and funds. Ticked off by
 * hand, only reminders change.
 */
export function useMarkDone() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: markDone,
    onSuccess: (_reminder: Reminder, { input }) =>
      input.action
        ? Promise.all([
            queryClient.invalidateQueries({ queryKey: transactionKeys.all }),
            queryClient.invalidateQueries({ queryKey: walletKeys.all }),
            queryClient.invalidateQueries({ queryKey: fundKeys.all }),
          ])
        : queryClient.invalidateQueries({ queryKey: reminderKeys.all }),
  })
}
