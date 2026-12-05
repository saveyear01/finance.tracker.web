import { format } from 'date-fns'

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

/**
 * Money in against money out, month by month, with net cash flow (in − out)
 * as a line over the bars, and the period's net under the chart. A month is a
 * button: tapping it opens that month.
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
    return <Skeleton className="h-56 w-full rounded-xl" />
  }

  const today = localToday()
  const thisMonth = today.slice(0, 7)
  const inMonths = byMonth(income.data.days)
  const outMonths = byMonth(expense.data.days)
  const months = [...new Set([...inMonths.keys(), ...outMonths.keys()])].sort().map((key) => {
    const inc = inMonths.get(key) ?? 0
    const out = outMonths.get(key) ?? 0
    return { key, inc, out, net: inc - out, date: fromIso(`${key}-01`), ongoing: key === thisMonth }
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
  const keptShare = received > 0 ? Math.round((kept / received) * 100) : null
  const ongoing = range.window.start <= today && today <= range.window.end

  return (
    <section className="space-y-3 card-surface p-4 text-card-foreground">
      <h2 className="flex items-baseline justify-between gap-2 text-sm font-semibold">
        Cash flow
        <span className="text-xs font-normal text-muted-foreground">
          {range.unit === 'month' ? `last ${MONTHS_BACK} months` : 'by month'}
        </span>
      </h2>

      <div className="flex gap-1.5">
        <div className="min-w-0 flex-1">
          <div className="relative h-36">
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
                  aria-label={`${format(m.date, 'MMMM yyyy')}${m.ongoing ? ' so far' : ''}: in ${formatMoney(m.inc / 100)}, out ${formatMoney(m.out / 100)}, net ${signed(m.net)}`}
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
        </div>

        {/* The shared scale, right. */}
        <div className="relative h-36 w-9 shrink-0 text-[10px] text-muted-foreground tabular-nums" aria-hidden="true">
          {ticks.map((tick) => (
            <span key={tick} className="absolute right-0 -translate-y-1/2" style={{ top: `${y(tick)}%` }}>
              {axisLabel(tick)}
            </span>
          ))}
        </div>
      </div>

      <div className="flex gap-4 text-xs text-muted-foreground" aria-hidden="true">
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
      </div>

      {received === 0 && kept === 0 ? (
        <p className="border-t border-border pt-3 text-sm text-muted-foreground">
          Nothing came in or went out {range.unit === 'month' ? 'this month' : 'in this period'}.
        </p>
      ) : (
        <div className="flex items-baseline justify-between gap-3 border-t border-border pt-3 text-sm">
          <span className="text-muted-foreground">Net cash flow{ongoing && ' so far'}</span>
          <span className={cn('font-semibold tabular-nums', kept >= 0 ? 'text-success' : 'text-destructive')}>
            {signed(kept)}
            {keptShare !== null && kept >= 0 && ` · ${keptShare}%`}
          </span>
        </div>
      )}
    </section>
  )
}

/** One bar, its height a share of the scale's top (its wrapper runs from the top down to ₱0). */
function Bar({ cents, top, className }: { cents: number; top: number; className: string }) {
  return (
    <span
      className={cn('w-2 max-w-[40%] rounded-t-[3px]', cents > 0 ? className : 'bg-border')}
      style={{ height: cents > 0 && top > 0 ? `${Math.max(2, (cents / top) * 100)}%` : '2px' }}
    />
  )
}
