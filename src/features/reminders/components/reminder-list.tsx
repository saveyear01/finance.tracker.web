import { useState } from 'react'
import { BellRing, Plus } from 'lucide-react'
import { toast } from 'sonner'

import { AddCard } from '@/components/add-card'
import { EmptyState } from '@/components/layouts/empty-state'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useCurrentUser } from '@/features/auth'
import { getApiErrorMessage } from '@/lib/api-client'
import { cn } from '@/lib/utils'

import { useMarkDone, useReminderOccurrences, useReminders, useUndoDone } from '../hooks/use-reminders'
import { monthBounds, sectionsOf, shortDate } from '../lib/reminder-meta'
import type { ReminderOccurrence } from '../types'
import { ReminderOverlays, type DoneOpen } from './reminder-overlays'
import { DoneRow, ReminderRow } from './reminder-row'
import { RemindersCalendar } from './reminders-calendar'

/**
 * Reminders (design/reminders.html): what's to do, in sections — Overdue
 * (red), Today, Next 7 days, Later — each by the day it shows on, then this
 * month's done ones behind "Show N done". A row's check ticks it off; the
 * rest of the row opens its drawer. A repeating reminder is one row, its
 * oldest date not done.
 *
 * From lg the month's calendar sits beside the list.
 */
export function ReminderList({ onAdd }: { onAdd: () => void }) {
  const { reminders, today, isPending, isError, error } = useReminders()
  const { start, end } = monthBounds(today)
  const { occurrences } = useReminderOccurrences(start, end)
  const { user } = useCurrentUser()
  const youId = user?.id

  const markDone = useMarkDone()
  const undo = useUndoDone()
  const [ticking, setTicking] = useState<Set<string>>(new Set())
  const [openId, setOpenId] = useState<string | null>(null)
  const [doneOpen, setDoneOpen] = useState<DoneOpen | null>(null)
  const [showDone, setShowDone] = useState(false)

  const sections = sectionsOf(reminders, today)
  const overdue = sections.find((s) => s.id === 'overdue')?.reminders.length ?? 0
  const todayCount = sections.find((s) => s.id === 'today')?.reminders.length ?? 0
  const weekCount = sections.find((s) => s.id === 'week')?.reminders.length ?? 0
  const doneThisMonth = occurrences
    .filter((o): o is ReminderOccurrence & { done: NonNullable<ReminderOccurrence['done']> } =>
      Boolean(o.done),
    )
    .sort((a, b) => b.done.done_at.localeCompare(a.done.done_at))
  const open = reminders.find((r) => r.id === openId) ?? null

  const tick = (id: string, dueDate: string) => {
    setTicking((now) => new Set(now).add(id))
    markDone.mutate(
      { id, input: { due_date: dueDate }, today },
      {
        onSuccess: (next) =>
          toast.success(next.current ? `Done · next on ${shortDate(next.current.shows_on)}.` : 'Done.'),
        onError: (err) => toast.error(getApiErrorMessage(err)),
        onSettled: () =>
          setTicking((now) => {
            const rest = new Set(now)
            rest.delete(id)
            return rest
          }),
      },
    )
  }

  const openOccurrence = (occurrence: ReminderOccurrence) => {
    if (occurrence.done) setDoneOpen({ reminder: occurrence.reminder, done: occurrence.done })
    else setOpenId(occurrence.reminder.id)
  }

  if (isPending) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-12 rounded-xl" />
        <Skeleton className="h-40 rounded-xl" />
      </div>
    )
  }
  if (isError) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{getApiErrorMessage(error)}</AlertDescription>
      </Alert>
    )
  }

  const nothing = reminders.length === 0 && doneThisMonth.length === 0

  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start lg:gap-6">
      <div className="space-y-4">
        {nothing ? (
          <EmptyState
            icon={BellRing}
            title="Nothing to remember"
            description="Add a reminder for anything about money you don't want to forget — paying a card, moving savings, calling the bank."
            action={
              <Button onClick={onAdd}>
                <Plus />
                Add a reminder
              </Button>
            }
          />
        ) : (
          <>
            <div className="flex flex-wrap gap-2" aria-label="At a glance">
              {overdue > 0 && (
                <span className="rounded-full border border-destructive/35 bg-card px-3 py-1 text-sm font-semibold text-destructive">
                  {overdue} overdue
                </span>
              )}
              <span className="rounded-full border border-border bg-card px-3 py-1 text-sm font-semibold">
                {todayCount} today
              </span>
              <span className="rounded-full border border-border bg-card px-3 py-1 text-sm font-semibold">
                {weekCount} this week
              </span>
            </div>

            <AddCard label="Add new reminder" onClick={onAdd} />

            {sections.map((section) => (
              <section key={section.id} aria-labelledby={`reminders-${section.id}`} className="space-y-2">
                <h2
                  id={`reminders-${section.id}`}
                  className={cn(
                    'px-1 text-sm font-semibold text-muted-foreground',
                    section.id === 'overdue' && 'text-destructive',
                  )}
                >
                  {section.title} · {section.reminders.length}
                </h2>
                <ul className="divide-y divide-border overflow-hidden card-surface">
                  {section.reminders.map((reminder) => (
                    <ReminderRow
                      key={reminder.id}
                      reminder={reminder}
                      today={today}
                      youId={youId}
                      pending={ticking.has(reminder.id)}
                      onCheck={() => reminder.current && tick(reminder.id, reminder.current.due_date)}
                      onOpen={() => setOpenId(reminder.id)}
                    />
                  ))}
                </ul>
              </section>
            ))}

            {reminders.length === 0 && (
              <p className="px-1 text-sm text-muted-foreground">All done for now.</p>
            )}

            {doneThisMonth.length > 0 && (
              <section aria-labelledby="reminders-done" className="space-y-2">
                <h2 id="reminders-done" className="px-1 text-sm font-semibold text-muted-foreground">
                  Done this month · {doneThisMonth.length}
                </h2>
                {showDone && (
                  <ul className="divide-y divide-border overflow-hidden card-surface">
                    {doneThisMonth.map((occurrence) => (
                      <DoneRow
                        key={`${occurrence.reminder.id}-${occurrence.due_date}`}
                        reminder={occurrence.reminder}
                        done={occurrence.done}
                        youId={youId}
                        pending={undo.isPending && undo.variables?.id === occurrence.reminder.id}
                        onUndo={() =>
                          undo.mutate(
                            { id: occurrence.reminder.id, dueDate: occurrence.due_date },
                            {
                              onSuccess: () => toast.success('Marked not done.'),
                              onError: (err) => toast.error(getApiErrorMessage(err)),
                            },
                          )
                        }
                        onOpen={() => openOccurrence(occurrence)}
                      />
                    ))}
                  </ul>
                )}
                <Button variant="ghost" className="w-full text-primary" onClick={() => setShowDone((v) => !v)}>
                  {showDone ? 'Hide done' : `Show ${doneThisMonth.length} done`}
                </Button>
              </section>
            )}
          </>
        )}
      </div>

      <aside className="hidden lg:sticky lg:top-20 lg:block">
        <RemindersCalendar month={today} occurrences={occurrences} today={today} onOpen={openOccurrence} />
      </aside>

      <ReminderOverlays
        reminder={open}
        done={doneOpen}
        today={today}
        youId={youId}
        onClose={() => {
          setOpenId(null)
          setDoneOpen(null)
        }}
      />
    </div>
  )
}
