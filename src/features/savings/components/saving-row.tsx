import { Lock } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'

import { cn } from '@/lib/utils'

import { formatWhole, progressOf, shortDate, standingOf } from '../lib/saving-meta'
import type { Saving } from '../types'

/** The mark of a saving only you can see. */
export function OnlyYouMark({ className }: { className?: string }) {
  return (
    <>
      <Lock
        className={cn('ml-1.5 inline size-3.5 align-[-0.125rem] text-muted-foreground', className)}
        aria-hidden="true"
      />
      <span className="sr-only"> (only you can see this)</span>
    </>
  )
}

export function SavingBar({ saving, className }: { saving: Saving; className?: string }) {
  const progress = progressOf(saving)
  return (
    <span
      className={cn('block h-1 overflow-hidden rounded-full bg-muted', className)}
      role="progressbar"
      aria-valuenow={Math.round(progress)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={`${saving.purpose}: ${Math.round(progress)}% saved`}
    >
      <span className="block h-full rounded-full bg-primary" style={{ width: `${progress}%` }} />
    </span>
  )
}

/** One saving in the list. `selected` marks the one open beside it on a big screen. */
export function SavingRow({ saving, selected = false }: { saving: Saving; selected?: boolean }) {
  const { pathname } = useLocation()
  const standing = standingOf(saving)

  return (
    <li className="border-border not-first:border-t">
      <Link
        to={`/savings/${saving.id}`}
        // From beside another saving, Back still goes to the list.
        state={{ from: pathname.startsWith('/savings/') ? '/savings' : pathname }}
        aria-current={selected ? 'page' : undefined}
        className={cn(
          'block px-4 py-3 transition-colors outline-none hover:bg-muted/60 focus-visible:bg-muted/60 active:bg-muted',
          selected &&
            'bg-accent shadow-[inset_3px_0_0_var(--color-primary)] hover:bg-accent focus-visible:bg-accent',
        )}
      >
        <span className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 font-medium break-words">
            {saving.purpose}
            {saving.visibility === 'me' && <OnlyYouMark />}
          </span>
          <span className="font-semibold tabular-nums">{formatWhole(saving.saved)}</span>
        </span>
        <span className="mt-0.5 flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
          <span>
            <span className={cn(standing.late && 'font-semibold text-destructive')}>
              {standing.label}
            </span>
            {!saving.reached && ` · by ${shortDate(saving.use_on)}`}
          </span>
          <span className="whitespace-nowrap tabular-nums">of {formatWhole(saving.target)}</span>
        </span>
        <SavingBar saving={saving} className="mt-2" />
      </Link>
    </li>
  )
}
