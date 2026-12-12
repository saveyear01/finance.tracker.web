import { Check, Repeat } from 'lucide-react'

import { formatMoney } from '@/lib/money'
import { cn } from '@/lib/utils'

import {
  ACTION_LABEL,
  isoOf,
  REPEAT_SHORT,
  recordedText,
  shortDate,
  whenText,
} from '../lib/reminder-meta'
import type { Reminder, ReminderBase, ReminderDone } from '../types'

const Dot = () => <span aria-hidden="true">·</span>

/**
 * One reminder to do. The check circle on the row ticks it off in one tap —
 * the one exception to "rows carry no action buttons" (option A of
 * design/reminders.html, the user's call 2026-12-12): a to-do list is where
 * it earns it. Ticking off this way never records the action; the rest of
 * the row opens the reminder's drawer, which can.
 *
 * Ring red once late; the status line says it in words too, so colour is
 * never the only cue.
 */
export function ReminderRow({
  reminder,
  today,
  youId,
  pending,
  onCheck,
  onOpen,
}: {
  reminder: Reminder
  today: string
  /** The signed-in user — their own reminders don't say "by". */
  youId: string | undefined
  pending: boolean
  onCheck: () => void
  onOpen: () => void
}) {
  const current = reminder.current
  if (!current) return null
  const late = current.status === 'overdue'
  const by = reminder.created_by_id && reminder.created_by_id !== youId ? reminder.created_by_name : null

  return (
    <li className="flex min-h-16 items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/60">
      <button
        type="button"
        onClick={onCheck}
        disabled={pending}
        aria-label={`Mark “${reminder.title}” done`}
        className={cn(
          // A 26px circle with a 44px target around it.
          'relative grid size-6.5 shrink-0 place-items-center rounded-full border-2 transition-colors outline-none before:absolute before:-inset-2.5 hover:border-primary focus-visible:ring-3 focus-visible:ring-ring/50',
          pending
            ? 'border-primary bg-primary text-primary-foreground'
            : late
              ? 'border-destructive'
              : 'border-input',
        )}
      >
        {pending && <Check className="size-3.5" strokeWidth={3} />}
      </button>

      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{reminder.title}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            <span
              className={cn(
                late && 'font-semibold text-destructive',
                current.status === 'today' && 'font-semibold text-primary',
              )}
            >
              {whenText(current.shows_on, reminder.due_time, today)}
              {current.snoozed && ' · snoozed'}
            </span>
            {reminder.recurrence !== 'none' && (
              <>
                <Dot />
                <span className="inline-flex items-center gap-1">
                  <Repeat className="size-3" aria-hidden="true" />
                  {REPEAT_SHORT[reminder.recurrence]}
                </span>
              </>
            )}
            {reminder.action && (
              <>
                <Dot />
                <span>{ACTION_LABEL[reminder.action.kind]}</span>
              </>
            )}
            {by && (
              <>
                <Dot />
                <span>by {by}</span>
              </>
            )}
          </span>
        </span>
        {reminder.amount && (
          <span className="shrink-0 font-semibold tabular-nums">{formatMoney(reminder.amount)}</span>
        )}
      </button>
    </li>
  )
}

/** A date already done, this month: struck through, its check filled — tap
 * the check to make it to do again. */
export function DoneRow({
  reminder,
  done,
  youId,
  pending,
  onUndo,
  onOpen,
}: {
  reminder: ReminderBase
  done: ReminderDone
  youId: string | undefined
  pending: boolean
  onUndo: () => void
  onOpen: () => void
}) {
  const by = done.done_by_id && done.done_by_id !== youId ? done.done_by_name : null
  return (
    <li className="flex min-h-16 items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/60">
      <button
        type="button"
        onClick={onUndo}
        disabled={pending}
        aria-label={`Mark “${reminder.title}” not done`}
        className="relative grid size-6.5 shrink-0 place-items-center rounded-full border-2 border-primary bg-primary text-primary-foreground outline-none before:absolute before:-inset-2.5 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
      >
        <Check className="size-3.5" strokeWidth={3} />
      </button>
      <button
        type="button"
        onClick={onOpen}
        className="min-w-0 flex-1 rounded-lg text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="block font-semibold text-muted-foreground line-through decoration-input">
          {reminder.title}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span>
            Done {shortDate(isoOf(new Date(done.done_at)))}
            {by && ` by ${by}`}
          </span>
          {done.recorded && (
            <>
              <Dot />
              <span>{recordedText(done.recorded)}</span>
            </>
          )}
        </span>
      </button>
    </li>
  )
}
