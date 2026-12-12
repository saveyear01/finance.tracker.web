import { createElement, useState, type ReactNode } from 'react'
import { Check, Clock, Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer'
import { getApiErrorMessage } from '@/lib/api-client'
import { formatMoney } from '@/lib/money'
import { cn } from '@/lib/utils'

import { useMarkDone, useSnoozeReminder, useUndoDone } from '../hooks/use-reminders'
import {
  ACTION_LABEL,
  actionButton,
  actionText,
  addDays,
  isoOf,
  longDate,
  NOTIFY_TEXT,
  recordedText,
  repeatText,
  shortDate,
  timeText,
  whenText,
} from '../lib/reminder-meta'
import type { Reminder, ReminderBase, ReminderDone } from '../types'
import { kindIcon } from '../lib/reminder-icons'

const SNOOZES = [
  { days: 1, label: 'Tomorrow' },
  { days: 3, label: 'In 3 days' },
  { days: 7, label: 'Next week' },
]

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3 border-t border-border px-3.5 py-3 first:border-t-0">
      <dt className="w-20 shrink-0 text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 text-sm font-medium">{children}</dd>
    </div>
  )
}

function Heading({ reminder }: { reminder: ReminderBase }) {
  return (
    <span
      className={cn(
        'inline-flex w-fit items-center gap-1.5 self-center rounded-full px-2.5 py-0.5 text-xs font-semibold md:self-start',
        reminder.action ? 'bg-accent text-accent-foreground' : 'bg-muted text-muted-foreground',
      )}
    >
      {createElement(kindIcon(reminder), { className: 'size-3.5', 'aria-hidden': true })}
      {reminder.action ? ACTION_LABEL[reminder.action.kind] : 'Note'}
    </span>
  )
}

/**
 * One reminder to do, in full: when, how it repeats, what it records, the
 * note — then what to do with it. With an action, the primary button opens
 * that action filled in (`onDo`) and recording it marks the date done;
 * "Mark done" alone stays for things done outside the app. Snooze moves only
 * this date. Delete is quiet red text and asks first.
 */
export function ReminderDrawer({
  reminder,
  today,
  youId,
  onOpenChange,
  onDo,
  onEdit,
  onDelete,
}: {
  /** The reminder open, or null when the drawer is shut. */
  reminder: Reminder | null
  today: string
  youId: string | undefined
  onOpenChange: (open: boolean) => void
  onDo: (reminder: Reminder) => void
  onEdit: (reminder: Reminder) => void
  onDelete: (reminder: Reminder) => void
}) {
  const markDone = useMarkDone()
  const snooze = useSnoozeReminder()
  const [snoozing, setSnoozing] = useState(false)
  const current = reminder?.current
  const error = markDone.error ?? snooze.error

  const close = (next: boolean) => {
    if (!next) {
      markDone.reset()
      snooze.reset()
      setSnoozing(false)
    }
    onOpenChange(next)
  }

  const tick = () => {
    if (!reminder || !current) return
    markDone.mutate(
      { id: reminder.id, input: { due_date: current.due_date }, today },
      {
        onSuccess: (next) => {
          toast.success(
            next.current ? `Done · next on ${shortDate(next.current.shows_on)}.` : 'Done.',
          )
          close(false)
        },
      },
    )
  }

  const snoozeTo = (days: number) => {
    if (!reminder || !current) return
    const until = addDays(today, days)
    snooze.mutate(
      { id: reminder.id, dueDate: current.due_date, until, today },
      {
        onSuccess: () => {
          toast.success(`Snoozed to ${shortDate(until)}.`)
          close(false)
        },
      },
    )
  }

  const by =
    reminder?.created_by_id && reminder.created_by_id !== youId
      ? (reminder.created_by_name ?? 'Someone')
      : 'You'

  return (
    <Drawer open={reminder !== null && current != null} onOpenChange={close} showSwipeHandle>
      <DrawerContent>
        {reminder && current && (
          <>
            <DrawerHeader>
              <Heading reminder={reminder} />
              <DrawerTitle className="text-xl">{reminder.title}</DrawerTitle>
              <DrawerDescription>
                {longDate(current.shows_on, today)}
                {reminder.due_time && `, ${timeText(reminder.due_time)}`}
                {current.status === 'overdue' && (
                  <span className="font-semibold text-destructive">
                    {' · '}
                    {whenText(current.shows_on, null, today)}
                  </span>
                )}
                {current.snoozed && ` · snoozed from ${shortDate(current.due_date)}`}
              </DrawerDescription>
            </DrawerHeader>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
              {error && (
                <Alert variant="destructive">
                  <AlertDescription>{getApiErrorMessage(error)}</AlertDescription>
                </Alert>
              )}

              <dl className="card-surface">
                <Fact label="Repeats">{repeatText(reminder)}</Fact>
                {reminder.amount && (
                  <Fact label="Amount">
                    <span className="tabular-nums">{formatMoney(reminder.amount)}</span>
                    <span className="font-normal text-muted-foreground"> · a note, nothing is owed</span>
                  </Fact>
                )}
                {reminder.action && (
                  <Fact label="Records">
                    {actionText(reminder.action)}
                    {!reminder.action.complete && (
                      <span className="block text-xs font-normal text-muted-foreground">
                        Something it uses is gone or archived — you'll choose it when recording.
                      </span>
                    )}
                  </Fact>
                )}
                <Fact label="Notify">
                  {NOTIFY_TEXT[reminder.notify]}
                  {reminder.notify !== 'none' && (
                    <span className="block text-xs font-normal text-muted-foreground">
                      Saved for when notifications arrive — nothing is sent yet.
                    </span>
                  )}
                </Fact>
                {reminder.note && (
                  <Fact label="Note">
                    <span className="font-normal whitespace-pre-line">{reminder.note}</span>
                  </Fact>
                )}
                <Fact label="Added by">{by}</Fact>
              </dl>

              {reminder.recent_done.length > 0 && (
                <section aria-labelledby="reminder-history" className="space-y-1">
                  <h3 id="reminder-history" className="px-1 text-sm font-semibold text-muted-foreground">
                    Done before
                  </h3>
                  <ul className="divide-y divide-border text-sm">
                    {reminder.recent_done.map((done) => (
                      <li key={done.due_date} className="flex items-center gap-2.5 px-1 py-2">
                        <Check className="size-4 text-primary" aria-hidden="true" />
                        <span>
                          {shortDate(done.due_date)} ·{' '}
                          {done.recorded ? recordedText(done.recorded) : 'Marked done'}
                          {done.done_by_id && done.done_by_id !== youId && ` · ${done.done_by_name}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {snoozing && (
                <div className="flex flex-wrap gap-2" role="group" aria-label="Snooze until">
                  {SNOOZES.map((choice) => (
                    <Button
                      key={choice.days}
                      variant="outline"
                      className="h-10 rounded-full px-4"
                      disabled={snooze.isPending}
                      onClick={() => snoozeTo(choice.days)}
                    >
                      {choice.label}
                    </Button>
                  ))}
                </div>
              )}
            </div>

            <DrawerFooter className="pt-2 group-data-[swipe-axis=x]/drawer-popup:flex-wrap">
              {/* A debt payment whose debt was deleted has nothing to pay. */}
              {reminder.action && !(reminder.action.kind === 'debt_payment' && !reminder.action.debt_id) && (
                <Button size="lg" className="h-11" onClick={() => onDo(reminder)}>
                  {actionButton(reminder.action)}
                </Button>
              )}
              <Button
                size="lg"
                variant={
                  reminder.action && !(reminder.action.kind === 'debt_payment' && !reminder.action.debt_id)
                    ? 'outline'
                    : 'default'
                }
                className="h-11"
                disabled={markDone.isPending}
                onClick={tick}
              >
                {markDone.isPending ? <Loader2 className="animate-spin" /> : <Check />}
                Mark done
              </Button>
              <div className="grid grid-cols-2 gap-2 group-data-[swipe-axis=x]/drawer-popup:basis-full">
                <Button
                  size="lg"
                  variant="outline"
                  className="h-11"
                  aria-expanded={snoozing}
                  onClick={() => setSnoozing((open) => !open)}
                >
                  <Clock />
                  Snooze
                </Button>
                <Button size="lg" variant="outline" className="h-11" onClick={() => onEdit(reminder)}>
                  Edit
                </Button>
              </div>
              <Button
                variant="ghost"
                className="text-destructive hover:text-destructive group-data-[swipe-axis=x]/drawer-popup:basis-full"
                onClick={() => onDelete(reminder)}
              >
                Delete reminder
              </Button>
            </DrawerFooter>
          </>
        )}
      </DrawerContent>
    </Drawer>
  )
}

/** A date already done: when, by whom, what it recorded — and undoing it. */
export function DoneDrawer({
  done,
  today,
  youId,
  onOpenChange,
}: {
  done: { reminder: ReminderBase; done: ReminderDone } | null
  today: string
  youId: string | undefined
  onOpenChange: (open: boolean) => void
}) {
  const undo = useUndoDone()

  const close = (next: boolean) => {
    if (!next) undo.reset()
    onOpenChange(next)
  }

  const by =
    done?.done.done_by_id && done.done.done_by_id !== youId ? ` by ${done.done.done_by_name}` : ''

  return (
    <Drawer open={done !== null} onOpenChange={close} showSwipeHandle>
      <DrawerContent>
        {done && (
          <>
            <DrawerHeader>
              <span className="inline-flex w-fit items-center gap-1.5 self-center rounded-full bg-accent md:self-start px-2.5 py-0.5 text-xs font-semibold text-accent-foreground">
                <Check className="size-3.5" aria-hidden="true" />
                Done
              </span>
              <DrawerTitle className="text-xl">{done.reminder.title}</DrawerTitle>
              <DrawerDescription>
                Due {longDate(done.done.due_date, today)} · done{' '}
                {shortDate(isoOf(new Date(done.done.done_at)))}
                {by}
              </DrawerDescription>
            </DrawerHeader>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
              {undo.isError && (
                <Alert variant="destructive">
                  <AlertDescription>{getApiErrorMessage(undo.error)}</AlertDescription>
                </Alert>
              )}
              <dl className="card-surface">
                <Fact label="Recorded">
                  {done.done.recorded ? (
                    recordedText(done.done.recorded)
                  ) : (
                    <span className="font-normal text-muted-foreground">
                      Nothing — ticked off by hand
                    </span>
                  )}
                </Fact>
              </dl>
              {done.done.recorded && (
                <p className="text-xs text-muted-foreground">
                  Marking it not done leaves the entry in your activity. Delete it there if it
                  shouldn't have happened.
                </p>
              )}
            </div>
            <DrawerFooter className="pt-2">
              <Button
                size="lg"
                variant="outline"
                className="h-11"
                disabled={undo.isPending}
                onClick={() =>
                  undo.mutate(
                    { id: done.reminder.id, dueDate: done.done.due_date },
                    {
                      onSuccess: () => {
                        toast.success('Marked not done.')
                        close(false)
                      },
                    },
                  )
                }
              >
                {undo.isPending && <Loader2 className="animate-spin" />}
                Mark not done
              </Button>
            </DrawerFooter>
          </>
        )}
      </DrawerContent>
    </Drawer>
  )
}
