import { useState } from 'react'

import { cn } from '@/lib/utils'

import { asDate, longDate, monthTitle, timeText } from '../lib/reminder-meta'
import type { ReminderOccurrence } from '../types'

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const pad = (n: number) => String(n).padStart(2, '0')

/**
 * The month beside the list, from lg: a dot per reminder on the day it
 * shows (red once late, grey once done), and the picked day's reminders
 * under the grid. Sunday first, as Upcoming's calendar is. Today is
 * outlined. A day is a button; the dots are decoration (the day's list and
 * its label say the same in words).
 */
export function RemindersCalendar({
  month,
  occurrences,
  today,
  onOpen,
}: {
  /** Any date in the month to draw, YYYY-MM-DD. */
  month: string
  occurrences: ReminderOccurrence[]
  today: string
  onOpen: (occurrence: ReminderOccurrence) => void
}) {
  const first = asDate(month.slice(0, 7) + '-01')
  const key = month.slice(0, 7)
  const lead = first.getDay()
  const length = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  const days = Array.from({ length }, (_, index) => `${key}-${pad(index + 1)}`)
  const [picked, setPicked] = useState(today.startsWith(key) ? today : days[0])

  const byDay = new Map<string, ReminderOccurrence[]>()
  for (const occurrence of occurrences) {
    const list = byDay.get(occurrence.shows_on)
    if (list) list.push(occurrence)
    else byDay.set(occurrence.shows_on, [occurrence])
  }
  const open = occurrences.filter((o) => o.status !== 'done').length
  const onPicked = byDay.get(picked) ?? []

  return (
    <section className="space-y-3 card-surface p-4" aria-label={`${monthTitle(`${key}-01`)} calendar`}>
      <h2 className="flex items-baseline justify-between gap-3 text-sm font-semibold">
        {monthTitle(`${key}-01`)}
        <span className="text-xs font-normal text-muted-foreground">{open} to do</span>
      </h2>

      <div className="grid grid-cols-7 gap-0.5 text-center">
        {WEEKDAYS.map((day, index) => (
          <span key={index} className="py-1 text-[10.5px] font-bold text-muted-foreground" aria-hidden="true">
            {day}
          </span>
        ))}
        {Array.from({ length: lead }, (_, index) => (
          <span key={`lead-${index}`} aria-hidden="true" />
        ))}
        {days.map((date) => {
          const items = byDay.get(date) ?? []
          const selected = date === picked
          return (
            <button
              key={date}
              type="button"
              onClick={() => setPicked(date)}
              aria-pressed={selected}
              aria-label={`${longDate(date, today)}, ${items.length} ${items.length === 1 ? 'reminder' : 'reminders'}`}
              className={cn(
                'flex aspect-square flex-col items-center justify-center gap-0.75 rounded-lg text-sm tabular-nums transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50',
                date === today && 'font-bold ring-[1.5px] ring-primary ring-inset',
                selected && 'bg-secondary text-secondary-foreground hover:bg-secondary',
              )}
            >
              <span>{Number(date.slice(8))}</span>
              <span className="flex h-1.5 gap-0.5" aria-hidden="true">
                {items.slice(0, 3).map((item) => (
                  <i
                    key={`${item.reminder.id}-${item.due_date}`}
                    className={cn(
                      'size-1.5 rounded-full',
                      item.status === 'done'
                        ? 'bg-input'
                        : item.status === 'overdue'
                          ? 'bg-destructive'
                          : selected
                            ? 'bg-secondary-accent'
                            : 'bg-primary',
                    )}
                  />
                ))}
              </span>
            </button>
          )
        })}
      </div>

      <div className="border-t border-border pt-3 text-sm">
        <p className="font-semibold">{longDate(picked, today)}</p>
        {onPicked.length === 0 ? (
          <p className="mt-1 text-muted-foreground">Nothing on this day.</p>
        ) : (
          <ul className="mt-1">
            {onPicked.map((item) => (
              <li key={`${item.reminder.id}-${item.due_date}`}>
                <button
                  type="button"
                  onClick={() => onOpen(item)}
                  className="flex w-full justify-between gap-3 rounded-md py-1 text-left outline-none hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <span className={cn(item.status === 'done' && 'text-muted-foreground line-through')}>
                    {item.reminder.title}
                  </span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {item.status === 'done' ? 'Done' : timeText(item.reminder.due_time)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
