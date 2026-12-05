import { Button } from '@/components/ui/button'
import { formatMoney } from '@/lib/money'
import { cn } from '@/lib/utils'

import { formatActivityDate } from '../lib/transaction-meta'
import type { Transaction } from '../types'

const centsOf = (amount: string) => Math.round(Number(amount) * 100)

/** "+₱1.00" / "−₱1.00" / "₱0.00", from integer cents. */
function signed(cents: number): string {
  const sign = cents > 0 ? '+' : cents < 0 ? '−' : ''
  return `${sign}${formatMoney(Math.abs(cents) / 100)}`
}

/**
 * The figures for a picked run of entries (`useRangeSelection`): In, Out and
 * net cash flow (in − out), over the dates it spans and how many entries.
 *
 * Summed here, in integer cents, from the rows themselves: both ends are rows
 * the list holds, and so is everything between, so nothing is missing. Each
 * row is one leg, signed for where the list is narrowed to (an allocation's
 * page lists that allocation's legs), so money in is simply the positive ones.
 *
 * Sticky to the foot of the screen — above the phone's nav pill — so the
 * figures stay in view while the range is scrolled through.
 */
export function RangeStatsBar({ entries, onClear }: { entries: Transaction[]; onClear: () => void }) {
  let inCents = 0
  let outCents = 0
  for (const entry of entries) {
    const cents = centsOf(entry.amount)
    if (cents > 0) inCents += cents
    else outCents -= cents
  }
  const net = inCents - outCents

  // The list is newest first.
  const newest = entries[0].date
  const oldest = entries[entries.length - 1].date
  const span =
    oldest === newest ? formatActivityDate(oldest) : `${formatActivityDate(oldest)} – ${formatActivityDate(newest)}`

  return (
    <div className="sticky bottom-[calc(env(safe-area-inset-bottom)+5rem)] z-30 lg:bottom-4">
      <section
        aria-label="Selected range"
        aria-live="polite"
        className="card-surface border-input px-4 py-3 text-card-foreground"
      >
        <div className="flex items-center justify-between gap-2">
          <p className="min-w-0 truncate text-xs text-muted-foreground">
            <span className="font-semibold text-foreground">{span}</span> · {entries.length}{' '}
            {entries.length === 1 ? 'entry' : 'entries'}
          </p>
          <Button variant="ghost" size="sm" className="-my-1 -mr-2 text-primary" onClick={onClear}>
            Clear
          </Button>
        </div>
        <dl className="mt-2 flex justify-between gap-2 tabular-nums">
          <div className="min-w-0">
            <dt className="text-xs font-semibold text-muted-foreground">In</dt>
            <dd className="text-[15px] font-bold whitespace-nowrap text-success sm:text-lg">{signed(inCents)}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs font-semibold text-muted-foreground">Out</dt>
            <dd className="text-[15px] font-bold whitespace-nowrap text-destructive sm:text-lg">
              {signed(-outCents)}
            </dd>
          </div>
          <div className="min-w-0 border-l border-border pl-2">
            <dt className="text-xs font-semibold text-muted-foreground">Net cash flow</dt>
            <dd
              className={cn(
                'text-[15px] font-bold whitespace-nowrap sm:text-lg',
                net > 0 && 'text-success',
                net < 0 && 'text-destructive',
              )}
            >
              {signed(net)}
            </dd>
          </div>
        </dl>
      </section>
    </div>
  )
}
