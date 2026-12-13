import { ArrowDown, ArrowUp } from 'lucide-react'

import { localToday } from '@/features/transactions'
import { formatMoney } from '@/lib/money'

import { countOf, KIND_WORDS } from '../lib/kinds'
import { elapsedDays, previousPhrase, rangePhrase, type AnalyticsRange } from '../lib/ranges'
import type { Kind } from '../types'

/**
 * The period at a glance, the dark top of the page's first card (Cash flow
 * is the rest of it): the total with its centavos dimmed, the change against
 * the previous period, and the count and (for a month) the average per day
 * so far. Its bar for every day was dropped on 2026-12-13 when it joined Cash
 * flow (the user's call); the calendar and each note's page have the days.
 *
 * The change is a neutral chip, not red or green: more spending isn't always
 * bad (a yearly bill), and colour alone would say otherwise.
 */
export function SummaryHero({
  kind,
  range,
  total,
  count,
  previousTotal,
}: {
  kind: Kind
  range: AnalyticsRange
  /** Decimal strings, or undefined while loading. */
  total: string | undefined
  count: number | undefined
  previousTotal: string | undefined
}) {
  const words = KIND_WORDS[kind]
  const today = localToday()
  const formatted = formatMoney(total ?? 0)
  const point = formatted.lastIndexOf('.')
  const [whole, cents] =
    point === -1 ? [formatted, ''] : [formatted.slice(0, point), formatted.slice(point)]

  const totalCents = Math.round(Number(total ?? 0) * 100)
  const prevCents = previousTotal === undefined ? null : Math.round(Number(previousTotal) * 100)
  const elapsed = elapsedDays(range.window, today)
  const ongoing = range.window.start <= today && today < range.window.end
  const perDay = range.unit === 'month' && elapsed > 0 && totalCents > 0 ? totalCents / elapsed : null

  return (
    <div className="bg-secondary p-5 pb-4 text-secondary-foreground">
      <p className="text-sm opacity-80">
        {words.verb} {rangePhrase(range)}
        {ongoing && ' · so far'}
      </p>
      <p className="mt-1 figure-xl">
        {whole}
        <span className="text-secondary-foreground/50">{cents}</span>
      </p>

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
        {prevCents !== null && (
          <span className="inline-flex items-center gap-1 rounded-full bg-secondary-foreground/12 px-2 py-0.5 font-semibold">
            {prevCents === 0 ? (
              `Nothing ${kind === 'income' ? 'received' : 'spent'} in ${previousPhrase(range)}`
            ) : totalCents === prevCents ? (
              `Same as ${previousPhrase(range)}`
            ) : (
              <>
                {totalCents > prevCents ? (
                  <ArrowUp className="size-3" aria-hidden="true" />
                ) : (
                  <ArrowDown className="size-3" aria-hidden="true" />
                )}
                <span className="sr-only">{totalCents > prevCents ? 'Up' : 'Down'}</span>
                {formatMoney(Math.abs(totalCents - prevCents) / 100)} vs {previousPhrase(range)}
              </>
            )}
          </span>
        )}
        {count !== undefined && (
          <span className="opacity-85">
            {countOf(kind, count)}
            {perDay !== null && ` · ${formatMoney(Math.round(perDay) / 100)} a day`}
          </span>
        )}
      </div>
    </div>
  )
}
