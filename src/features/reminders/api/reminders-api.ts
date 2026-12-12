import { apiClient, unwrap } from '@/lib/api-client'

import type { DoneInput, Reminder, ReminderInput, ReminderOccurrence } from '../types'

/** `GET /reminders/` — every reminder still to do, each with its date to do
 * now, soonest first. `today` is the user's own date. */
export function listReminders(today: string): Promise<Reminder[]> {
  return unwrap(apiClient.get<Reminder[]>('/reminders/', { params: { today } }))
}

/** `GET /reminders/occurrences/` — every date in the window (inclusive, a
 * year at most), done or not: the calendar and "Done this month". */
export function listOccurrences({
  start,
  end,
  today,
}: {
  start: string
  end: string
  today: string
}): Promise<ReminderOccurrence[]> {
  return unwrap(
    apiClient.get<ReminderOccurrence[]>('/reminders/occurrences/', {
      params: { start, end, today },
    }),
  )
}

export function createReminder({
  input,
  today,
}: {
  input: ReminderInput
  today: string
}): Promise<Reminder> {
  return unwrap(apiClient.post<Reminder>('/reminders/', input, { params: { today } }))
}

export function updateReminder({
  id,
  input,
  today,
}: {
  id: string
  input: ReminderInput
  today: string
}): Promise<Reminder> {
  return unwrap(apiClient.put<Reminder>(`/reminders/${id}/`, input, { params: { today } }))
}

export function deleteReminder(id: string): Promise<void> {
  return unwrap(apiClient.delete<void>(`/reminders/${id}/`))
}

/**
 * Mark one date done — with `action`, recording it in the ledger in the same
 * commit. Ledger refusals come back as they are (409 `insufficient_funds`,
 * `debt_paid_off`…) and leave the date not done.
 */
export function markDone({
  id,
  input,
  today,
}: {
  id: string
  input: DoneInput
  today: string
}): Promise<Reminder> {
  return unwrap(apiClient.post<Reminder>(`/reminders/${id}/done/`, input, { params: { today } }))
}

/** To do again. An entry it recorded stays in the activity. */
export function undoDone({ id, dueDate }: { id: string; dueDate: string }): Promise<void> {
  return unwrap(apiClient.delete<void>(`/reminders/${id}/done/${dueDate}/`))
}

/** Move one date to `until` (today or later). */
export function snoozeReminder({
  id,
  dueDate,
  until,
  today,
}: {
  id: string
  dueDate: string
  until: string
  today: string
}): Promise<Reminder> {
  return unwrap(
    apiClient.post<Reminder>(`/reminders/${id}/snoozes/`, {
      due_date: dueDate,
      until,
      today,
    }),
  )
}
