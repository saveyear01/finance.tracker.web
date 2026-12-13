import { format } from 'date-fns'
import { ArrowDown, ArrowUp } from 'lucide-react'
import type { ReactNode } from 'react'

import { Skeleton } from '@/components/ui/skeleton'
import { env } from '@/config/env'
import { localToday } from '@/features/transactions'
import { formatMoney } from '@/lib/money'
import { cn } from '@/lib/utils'

import { useSummary } from '../hooks/use-analytics'
import { fromIso, iso, monthOf, type AnalyticsRange } from '../lib/ranges'
import type { DateWindow, DayTotal } from '../types'

/** How far back the cash flow looks from a month. */
const MONTHS_BACK = 6

const compact = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: env.CURRENCY,
  notation: 'compact',
  maximumFractionDigits: 1,
})

/** An axis label from cents: "₱70K", "−₱6K" (the app's minus sign, not a hyphen). */
const axisLabel = (cents: number) => compact.format(cents / 100).replace('-', '−')

/**
 * The months the cash flow charts: the six ending at a picked month, the
 * picked year's twelve, or the custom window's own months.
 */
function cashFlowWindow(range: AnalyticsRange): DateWindow {
  if (range.unit !== 'month') return range.window
  const start = fromIso(range.window.start)
  return {
    start: iso(new Date(start.getFullYear(), start.getMonth() - (MONTHS_BACK - 1), 1)),
    end: range.window.end,
  }
}

/** Cents per month (YYYY-MM), from per-day totals. */
function byMonth(days: DayTotal[] | undefined): Map<string, number> {
  const months = new Map<string, number>()
  for (const day of days ?? []) {
    const key = day.date.slice(0, 7)
    months.set(key, (months.get(key) ?? 0) + Math.round(Number(day.total) * 100))
  }
  return months
}

/** Cents within the window, from per-day totals. */
function within(days: DayTotal[] | undefined, window: DateWindow): number {
  return (days ?? [])
    .filter((day) => day.date >= window.start && day.date <= window.end)
    .reduce((sum, day) => sum + Math.round(Number(day.total) * 100), 0)
}

/** The smallest round amount at or above `cents` (₱66,500 → ₱70,000): the axis's top, or its floor. */
function niceCeil(cents: number): number {
  if (cents <= 0) return 0
  const magnitude = 10 ** Math.floor(Math.log10(cents))
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 10].find((s) => s * magnitude >= cents) ?? 10
  return step * magnitude
}

const signed = (cents: number) => `${cents > 0 ? '+' : cents < 0 ? '−' : ''}${formatMoney(Math.abs(cents) / 100)}`

/** A net % ("19%", "−4%"), the app's minus sign. */
const percent = (rate: number) => `${rate < 0 ? '−' : ''}${Math.abs(rate)}%`

/** Net as a whole % of what came in, rounded once so every difference is between the numbers on screen; null with no income. */
const netRate = (net: number, income: number) => (income > 0 ? Math.round((net / income) * 100) : null)

/**
 * Money in against money out, month by month, with net cash flow (in − out)
 * as a line over the bars and each month's net % (net ÷ income) under its
 * name. A month is a button: tapping it opens that month. The lower half of
 * the page's first card, under the hero (merged 2026-12-13).
 *
 * Under the chart (added 2026-12-13, mockup
 * `design/analytics-cash-flow-combined.html`): the period's net; for a month,
 * how its net % moved from the month before, in percentage points; and the
 * AVERAGE over the months on screen that are over — net over income, so a
 * month with no income can't break it — also drawn as a dashed line at the
 * average net amount.
 *
 * Bars and line share ONE scale, labelled on the right, so every number on
 * the axis is true for both (decided 2026-12-05 over a separate scale for the
 * line, which made the bars read against the line's numbers). ₱0 is the
 * baseline; it rises to make room below only when a month's net went
 * negative. The month in progress joins the line dashed, as a hollow point.
 *
 * Plain elements rather than a chart library: each month needs to be a
 * labelled control. The line is an SVG stretched over the plot
 * (non-scaling stroke); its points are elements, so they stay round.
 */
export function CashFlowCard({
  range,
  onPickMonth,
}: {
  range: AnalyticsRange
  onPickMonth: (range: AnalyticsRange) => void
}) {
  const window = cashFlowWindow(range)
  const income = useSummary('income', window)
  const expense = useSummary('expense', window)

  if (!income.data || !expense.data) {
    return (
      <div className="p-4">
        <Skeleton className="h-72 w-full rounded-xl" />
      </div>
    )
  }

  const today = localToday()
  const thisMonth = today.slice(0, 7)
  const inMonths = byMonth(income.data.days)
  const outMonths = byMonth(expense.data.days)
  const months = [...new Set([...inMonths.keys(), ...outMonths.keys()])].sort().map((key) => {
    const inc = inMonths.get(key) ?? 0
    const out = outMonths.get(key) ?? 0
    const net = inc - out
    return { key, inc, out, net, rate: netRate(net, inc), date: fromIso(`${key}-01`), ongoing: key === thisMonth }
  })
  const picked = range.unit === 'month' ? range.window.start.slice(0, 7) : null

  // The shared scale, in cents: a round top over the biggest bar or net, and
  // a round floor under the lowest net when one went below zero — at least
  // 15% of the top, so a small dip has room and its label clears ₱0's.
  const top = niceCeil(Math.max(0, ...months.flatMap((m) => [m.inc, m.out, m.net])))
  const lowest = Math.max(0, ...months.map((m) => -m.net))
  const floor = lowest > 0 ? -niceCeil(Math.max(lowest, top * 0.15)) : 0
  const span = top - floor || 1
  const y = (cents: number) => ((top - cents) / span) * 100 // % from the plot's top
  const ticks = top === 0 && floor === 0 ? [0] : [...new Set([top, top / 2, 0, floor])]
  const x = (index: number) => ((index + 0.5) / months.length) * 100
  const done = months.flatMap((m, index) => (m.ongoing ? [] : [{ ...m, index }]))
  const ongoingIndex = months.findIndex((m) => m.ongoing)
  const last = done[done.length - 1]

  const kept = within(income.data.days, range.window) - within(expense.data.days, range.window)
  const received = within(income.data.days, range.window)
  const keptShare = netRate(kept, received)
  const ongoing = range.window.start <= today && today <= range.window.end

  // A picked month against the one before it (always on screen: the six end at the pick).
  const pickedIndex = months.findIndex((m) => m.key === picked)
  const pickedMonth = pickedIndex >= 0 ? months[pickedIndex] : undefined
  const before = pickedIndex > 0 ? months[pickedIndex - 1] : undefined
  const compared = pickedMonth && before ? { from: before, to: pickedMonth } : null

  // The average of the months on screen that are over: the one in progress
  // would drag it down, and later ones have nothing yet.
  const full = months.filter((m) => m.key < thisMonth)
  const fullNet = full.reduce((sum, m) => sum + m.net, 0)
  const average =
    full.length > 0
      ? { net: Math.round(fullNet / full.length), rate: netRate(fullNet, full.reduce((sum, m) => sum + m.inc, 0)) }
      : null
  // Its "avg" label on the scale, unless it would sit on another label.
  const averageLabel = average !== null && ticks.every((tick) => Math.abs(y(tick) - y(average.net)) >= 8)
  // Twelve months' net % don't fit across a phone; they're in each month's label.
  const ratesFit = months.length <= 6

  return (
    <section className="space-y-3 p-4">
      <h2 className="flex items-baseline justify-between gap-2 text-sm font-semibold">
        Cash flow
        <span className="text-xs font-normal text-muted-foreground">
          {range.unit === 'month' ? `last ${MONTHS_BACK} months` : 'by month'}
        </span>
      </h2>

      <div className="flex gap-1.5">
        <div className="min-w-0 flex-1">
          <div className="relative h-52 lg:h-60">
            {/* The axis, under the columns. */}
            {ticks.map((tick) => (
              <span
                key={tick}
                aria-hidden="true"
                className={cn('absolute inset-x-0 border-t border-border', tick !== 0 && 'border-dashed')}
                style={{ top: `${y(tick)}%` }}
              />
            ))}

            {/* One button per month; no gap between them, so each centre is where the line's point is. */}
            <div className="absolute inset-0 flex">
              {months.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => onPickMonth(monthOf(m.date))}
                  aria-label={`${format(m.date, 'MMMM yyyy')}${m.ongoing ? ' so far' : ''}: in ${formatMoney(m.inc / 100)}, out ${formatMoney(m.out / 100)}, net ${signed(m.net)}${m.rate !== null ? `, ${percent(m.rate)} of income` : ''}`}
                  aria-current={m.key === picked ? 'true' : undefined}
                  className={cn(
                    'relative h-full min-w-0 flex-1 rounded-lg transition-colors outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50',
                    m.key === picked && 'bg-muted/70',
                  )}
                >
                  <span
                    className="absolute inset-x-0 top-0 flex items-end justify-center gap-[3px]"
                    style={{ bottom: `${100 - y(0)}%` }}
                  >
                    <Bar cents={m.inc} top={top} className={cn('bg-success', m.ongoing && 'opacity-45')} />
                    <Bar cents={m.out} top={top} className={cn('bg-(--series-1)', m.ongoing && 'opacity-45')} />
                  </span>
                </button>
              ))}
            </div>

            {average !== null && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 border-t-[1.5px] border-dashed border-muted-foreground/80"
                style={{ top: `${y(average.net)}%` }}
              />
            )}

            {/* Net: every full month joined, then a dashed step into the month in progress. */}
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 size-full overflow-visible"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
            >
              {done.length > 1 && (
                <>
                  <polyline
                    points={done.map((m) => `${x(m.index)},${y(m.net)}`).join(' ')}
                    fill="none"
                    stroke="var(--card)"
                    strokeWidth={5}
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                  <polyline
                    points={done.map((m) => `${x(m.index)},${y(m.net)}`).join(' ')}
                    fill="none"
                    stroke="var(--foreground)"
                    strokeWidth={2}
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                </>
              )}
              {ongoingIndex >= 0 && last && (
                <line
                  x1={x(last.index)}
                  y1={y(last.net)}
                  x2={x(ongoingIndex)}
                  y2={y(months[ongoingIndex].net)}
                  stroke="var(--foreground)"
                  strokeWidth={1.5}
                  strokeDasharray="3 3"
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </svg>

            {months.map((m, index) => (
              <span
                key={m.key}
                aria-hidden="true"
                className={cn(
                  'pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full',
                  m.key === picked ? 'size-2.5' : 'size-2',
                  m.ongoing
                    ? cn('border-2 bg-card', m.net < 0 ? 'border-destructive' : 'border-foreground')
                    : cn('ring-[1.5px] ring-card', m.net < 0 ? 'bg-destructive' : 'bg-foreground'),
                )}
                style={{ left: `${x(index)}%`, top: `${y(m.net)}%` }}
              />
            ))}
            {months.map(
              (m, index) =>
                m.key === picked && (
                  <span
                    key={m.key}
                    aria-hidden="true"
                    className={cn(
                      'pointer-events-none absolute -translate-x-1/2 rounded-md bg-muted px-1 text-[10.5px] leading-4 font-bold tabular-nums',
                      m.net < 0 && 'text-destructive',
                    )}
                    style={{ left: `${x(index)}%`, top: `max(0px, calc(${y(m.net)}% - 22px))` }}
                  >
                    {axisLabel(m.net)}
                  </span>
                ),
            )}
          </div>

          <div className="mt-1 flex text-[10.5px] text-muted-foreground" aria-hidden="true">
            {months.map((m) => (
              <span
                key={m.key}
                className={cn('min-w-0 flex-1 text-center', m.key === picked && 'font-bold text-foreground')}
              >
                {format(m.date, months.length > 6 ? 'MMMMM' : 'MMM')}
              </span>
            ))}
          </div>
          <div
            className={cn('flex text-[10.5px] text-muted-foreground tabular-nums', !ratesFit && 'hidden lg:flex')}
            aria-hidden="true"
          >
            {months.map((m) => (
              <span
                key={m.key}
                className={cn(
                  'min-w-0 flex-1 text-center',
                  m.key === picked && 'font-bold text-foreground',
                  m.rate !== null && m.rate < 0 && 'text-destructive',
                  m.ongoing && 'italic',
                )}
              >
                {m.rate === null ? '—' : percent(m.rate)}
              </span>
            ))}
          </div>
        </div>

        {/* The shared scale, right. */}
        <div
          className="relative h-52 w-9 shrink-0 text-[10px] text-muted-foreground tabular-nums lg:h-60"
          aria-hidden="true"
        >
          {ticks.map((tick) => (
            <span key={tick} className="absolute right-0 -translate-y-1/2" style={{ top: `${y(tick)}%` }}>
              {axisLabel(tick)}
            </span>
          ))}
          {averageLabel && (
            <span
              className="absolute right-0 -translate-y-1/2 bg-card pl-0.5 font-bold"
              style={{ top: `${y(average.net)}%` }}
            >
              avg
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs whitespace-nowrap text-muted-foreground" aria-hidden="true">
        <span className="inline-flex items-center gap-1.5">
          <i className="size-2.5 rounded-[3px] bg-success" />
          In
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="size-2.5 rounded-[3px] bg-(--series-1)" />
          Out
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="relative h-0.5 w-4 rounded-full bg-foreground">
            <i className="absolute top-1/2 left-1/2 size-1.5 -translate-1/2 rounded-full bg-foreground" />
          </i>
          Net
        </span>
        {average !== null && (
          <span className="inline-flex items-center gap-1.5">
            <i className="w-4 border-t-[1.5px] border-dashed border-muted-foreground" />
            Average net
          </span>
        )}
        <span className={cn(!ratesFit && 'hidden lg:inline')}>% · net of income</span>
      </div>

      <div className={cn('grid grid-cols-2 gap-2 pt-1', compared ? 'lg:grid-cols-3' : 'lg:grid-cols-2')}>
        <Stat
          className="col-span-2 lg:col-span-1"
          label={`Net cash flow${ongoing ? ' so far' : ''}`}
          value={signed(kept)}
          tone={kept > 0 ? 'up' : kept < 0 ? 'down' : undefined}
          note={
            received === 0 && kept === 0
              ? `Nothing came in or went out ${range.unit === 'month' ? 'this month' : 'in this period'}`
              : keptShare === null
                ? 'Nothing came in'
                : keptShare >= 0
                  ? `${keptShare}% of income kept`
                  : `${percent(keptShare)} of income`
          }
        />
        {compared && (
          <Stat
            label={`vs ${format(compared.from.date, 'MMMM')}`}
            {...pointsChange(compared.from, compared.to)}
          />
        )}
        {average !== null && (
          <Stat
            className={cn(!compared && 'col-span-2 lg:col-span-1')}
            label={`${full.length}-month average`}
            value={average.rate === null ? '—' : percent(average.rate)}
            note={`${signed(average.net)} net a month`}
          />
        )}
      </div>
    </section>
  )
}

type MonthFlow = { date: Date; rate: number | null }

/** How the net % moved from one month to the next, in percentage points. */
function pointsChange(from: MonthFlow, to: MonthFlow): { value: ReactNode; tone?: 'up' | 'down'; note: string } {
  if (from.rate === null || to.rate === null) {
    return { value: '—', note: `${format(from.rate === null ? from.date : to.date, 'MMMM')} had no income` }
  }
  const points = to.rate - from.rate
  const note = `${percent(from.rate)} → ${percent(to.rate)} net`
  if (points === 0) return { value: 'Same', note }
  return {
    value: (
      <>
        {points > 0 ? <ArrowUp className="size-4" aria-hidden="true" /> : <ArrowDown className="size-4" aria-hidden="true" />}
        <span className="sr-only">{points > 0 ? 'Up' : 'Down'}</span>
        {Math.abs(points)} {Math.abs(points) === 1 ? 'pt' : 'pts'}
      </>
    ),
    tone: points > 0 ? 'up' : 'down',
    note,
  }
}

/**
 * One figure under the chart. Its value is 20px bold — large text — so the
 * green and red on the muted tile clear 3:1 (green alone is 4.3:1 there).
 */
function Stat({
  label,
  value,
  note,
  tone,
  className,
}: {
  label: string
  value: ReactNode
  note: string
  tone?: 'up' | 'down'
  className?: string
}) {
  return (
    <div className={cn('min-w-0 rounded-xl bg-muted px-3 py-2.5', className)}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p
        className={cn(
          'mt-0.5 flex items-center gap-1 text-xl font-bold tabular-nums',
          tone === 'up' && 'text-success',
          tone === 'down' && 'text-destructive',
        )}
      >
        {value}
      </p>
      <p className="text-xs text-muted-foreground tabular-nums">{note}</p>
    </div>
  )
}

/** One bar, its height a share of the scale's top (its wrapper runs from the top down to ₱0). */
function Bar({ cents, top, className }: { cents: number; top: number; className: string }) {
  return (
    <span
      className={cn('w-3 max-w-[40%] rounded-t-[3px] lg:w-4', cents > 0 ? className : 'bg-border')}
      style={{ height: cents > 0 && top > 0 ? `${Math.max(2, (cents / top) * 100)}%` : '2px' }}
    />
  )
}
