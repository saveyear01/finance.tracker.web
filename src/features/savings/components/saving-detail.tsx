import { useState } from 'react'
import { Archive, Check, Loader2, Lock, Users } from 'lucide-react'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useCurrentUser } from '@/features/auth'
import { getApiErrorMessage } from '@/lib/api-client'
import { cn } from '@/lib/utils'

import { usePutIn, useSaving, useTakeOut } from '../hooks/use-savings'
import { formatWhole, plural, progressOf, shortDate, standingOf, timeLeft } from '../lib/saving-meta'
import type { Saving, SavingPutIn } from '../types'

const anyOf = <T,>(pool: T[]): T => pool[Math.floor(Math.random() * pool.length)]

/** The dark card: what's saved of the goal, and where it stands. */
function Hero({ saving }: { saving: Saving }) {
  const progress = progressOf(saving)
  const standing = standingOf(saving)
  const Who = saving.visibility === 'me' ? Lock : Users

  return (
    <section className="rounded-xl bg-secondary p-5 text-secondary-foreground">
      <div className="flex items-start justify-between gap-4">
        <h2 className="min-w-0 text-lg font-medium break-words">{saving.purpose}</h2>
        <span className="mt-1 flex shrink-0 items-center gap-1.5 text-xs font-semibold text-secondary-accent">
          <Who className="size-3.5" aria-hidden="true" />
          {saving.visibility === 'me' ? 'Only you' : 'Everyone'}
        </span>
      </div>
      {saving.description && (
        <p className="mt-1 text-sm break-words whitespace-pre-line opacity-80">
          {saving.description}
        </p>
      )}
      {saving.kept_in && (
        <p className="mt-2 flex gap-1.5 text-sm opacity-80">
          <Archive className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">
            <span className="sr-only">Kept in </span>
            {saving.kept_in}
          </span>
        </p>
      )}

      <p className="mt-4 figure-xl">{formatWhole(saving.saved)}</p>
      <p className="text-sm tabular-nums opacity-80">of {formatWhole(saving.target)}</p>
      <div
        className="mt-4 h-1.5 overflow-hidden rounded-full bg-secondary-foreground/15"
        role="progressbar"
        aria-valuenow={Math.round(progress)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Saved so far"
      >
        <div
          className="h-full rounded-full bg-secondary-accent transition-[width] duration-500 motion-reduce:transition-none"
          style={{ width: `${progress}%` }}
        />
      </div>
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
        <span className={cn('font-semibold', standing.late && 'text-secondary-negative')}>
          {standing.label}
        </span>
        <span className="opacity-80">
          {saving.reached ? 'For' : `${timeLeft(saving)} ·`} {shortDate(saving.use_on)}
        </span>
      </div>
    </section>
  )
}

/**
 * One saving: how far along it is, its amounts to pick from, and what went in
 * when (mockup `design/savings.html`). Tap one amount or several, in any
 * order, then Put in. Nothing here moves money.
 *
 * Mount it with the saving's id as `key`, so a pick never carries over to
 * another one.
 */
export function SavingDetail({
  id,
  onEdit,
  onDelete,
}: {
  id: string
  onEdit: (saving: Saving) => void
  onDelete: (saving: Saving) => void
}) {
  const { user } = useCurrentUser()
  const { saving, isLoading, isError, error } = useSaving(id)
  const put = usePutIn()
  const take = useTakeOut()
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [takingOut, setTakingOut] = useState<SavingPutIn | null>(null)

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-56 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    )
  }
  if (isError || !saving) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{getApiErrorMessage(error, "That saving doesn't exist.")}</AlertDescription>
      </Alert>
    )
  }

  const open = saving.amounts.filter((each) => !each.is_in)
  // Only what is still open: another device may have put one in meanwhile.
  const picks = open.filter((each) => picked.has(each.id))
  const toggle = (amountId: string) =>
    setPicked((now) => {
      const next = new Set(now)
      if (!next.delete(amountId)) next.add(amountId)
      return next
    })
  const pickForMe = () => {
    const others = open.filter((each) => !picked.has(each.id))
    const pool = others.length ? others : open
    setPicked(new Set([anyOf(pool).id]))
  }
  const pickedTotal = picks.reduce((total, each) => total + Number(each.amount), 0)

  const putPickedIn = () =>
    put.mutate(
      { id, amountIds: picks.map((each) => each.id) },
      {
        onSuccess: (now) => {
          setPicked(new Set())
          toast.success(
            now.reached
              ? `You reached ${formatWhole(now.target)}!`
              : `${formatWhole(pickedTotal)} in. ${formatWhole(now.remaining)} to go.`,
          )
        },
        onError: (failure) => toast.error(getApiErrorMessage(failure)),
      },
    )
  const closeTakeOut = () => {
    take.reset()
    setTakingOut(null)
  }

  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <Hero saving={saving} />
        {(!saving.reached || saving.is_mine) && (
          <div className="flex gap-2">
            {!saving.reached && (
              <Button variant="outline" className="h-11 flex-1" onClick={() => onEdit(saving)}>
                Change
              </Button>
            )}
            {saving.is_mine && (
              <Button variant="outline" className="h-11 flex-1" onClick={() => onDelete(saving)}>
                Delete
              </Button>
            )}
          </div>
        )}
      </div>

      <section className="space-y-2.5" aria-labelledby="amounts-heading">
        <div className="flex min-h-8 items-center justify-between gap-3 px-0.5">
          <h2 id="amounts-heading" className="font-semibold">
            {saving.reached ? (
              'Every amount is in'
            ) : (
              <>
                Pick an amount{' '}
                <span className="font-normal text-muted-foreground tabular-nums">
                  {saving.count_in} of {saving.amounts.length} in
                </span>
              </>
            )}
          </h2>
          {!saving.reached && (
            <Button variant="ghost" size="sm" className="-mr-2 text-primary" onClick={pickForMe}>
              Pick for me
            </Button>
          )}
        </div>
        <ul
          className={cn(
            'grid gap-2 text-sm font-semibold tabular-nums',
            // Four to a row on a phone, fewer when the amounts are long.
            saving.amounts.some((each) => Number(each.amount) >= 100_000)
              ? 'grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))]'
              : 'grid-cols-[repeat(auto-fill,minmax(5rem,1fr))]',
          )}
        >
          {saving.amounts.map((each) => {
            const shape = 'flex h-12 w-full items-center justify-center gap-1 rounded-lg border px-1'
            if (each.is_in) {
              return (
                <li key={each.id} className={cn(shape, 'border-transparent bg-accent text-accent-foreground')}>
                  <Check className="size-3.5 shrink-0" aria-hidden="true" />
                  {formatWhole(each.amount)}
                  <span className="sr-only">, in</span>
                </li>
              )
            }
            const isPicked = picked.has(each.id)
            return (
              <li key={each.id}>
                <button
                  type="button"
                  aria-pressed={isPicked}
                  disabled={put.isPending}
                  onClick={() => toggle(each.id)}
                  className={cn(
                    shape,
                    'transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                    isPicked
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-input bg-card hover:border-primary hover:bg-muted/60',
                  )}
                >
                  {formatWhole(each.amount)}
                </button>
              </li>
            )
          })}
        </ul>
      </section>

      <section className="space-y-2.5" aria-labelledby="history-heading">
        <h2 id="history-heading" className="px-0.5 font-semibold">
          History
        </h2>
        {saving.history.length === 0 ? (
          <p className="px-0.5 text-sm text-muted-foreground">
            Nothing in yet. Tap an amount above to start.
          </p>
        ) : (
          <ul className="overflow-hidden card-surface text-card-foreground">
            {saving.history.map((entry) => {
              const by = entry.by_id === user?.id ? 'you' : entry.by_name
              const detail = [by && `By ${by}`, entry.count > 1 && `${entry.count} amounts`]
              return (
                <li key={entry.id} className="border-border not-first:border-t">
                  <button
                    type="button"
                    onClick={() => setTakingOut(entry)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors outline-none hover:bg-muted/60 focus-visible:bg-muted/60"
                  >
                    <span className="min-w-0">
                      <span className="block font-medium">{shortDate(entry.put_in_on)}</span>
                      <span className="block text-xs text-muted-foreground">
                        {detail.filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <span className="font-semibold text-success tabular-nums">
                      +{formatWhole(entry.amount)}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {picks.length > 0 && (
        // Above the phone's nav pill, as the activity's range bar is.
        <div className="sticky bottom-[calc(env(safe-area-inset-bottom)+5rem)] z-30 lg:bottom-4">
          <section
            aria-label="Picked amounts"
            className="flex items-center gap-2 rounded-xl bg-nav p-2 pl-4 text-nav-foreground dark:border dark:border-border"
          >
            <p className="min-w-0 flex-1 leading-tight" aria-live="polite">
              <b className="block text-lg font-semibold tabular-nums">{formatWhole(pickedTotal)}</b>
              <span className="text-xs opacity-75">{plural(picks.length, 'amount')}</span>
            </p>
            <button
              type="button"
              disabled={put.isPending}
              onClick={() => setPicked(new Set())}
              className="h-11 rounded-lg px-3 text-sm font-medium outline-none hover:bg-nav-foreground/10 focus-visible:ring-2 focus-visible:ring-nav-foreground/60"
            >
              Clear
            </button>
            <button
              type="button"
              disabled={put.isPending}
              onClick={putPickedIn}
              className="flex h-11 items-center gap-2 rounded-lg bg-secondary-accent px-5 text-sm font-semibold text-secondary outline-none focus-visible:ring-2 focus-visible:ring-nav-foreground disabled:opacity-60 dark:text-black"
            >
              {put.isPending && <Loader2 className="size-4 animate-spin" />}
              Put in
            </button>
          </section>
        </div>
      )}

      <ConfirmDialog
        open={takingOut !== null}
        onOpenChange={(next) => !next && closeTakeOut()}
        title={takingOut && `Take out ${formatWhole(takingOut.amount)}?`}
        description={
          takingOut?.count === 1
            ? 'The amount is open to pick again.'
            : 'The amounts are open to pick again.'
        }
        confirmLabel="Take out"
        pendingLabel="Taking out…"
        pending={take.isPending}
        error={take.isError ? getApiErrorMessage(take.error) : null}
        onConfirm={() =>
          takingOut &&
          take.mutate(
            { id, putInId: takingOut.id },
            {
              onSuccess: () => {
                toast.success(`${formatWhole(takingOut.amount)} taken out.`)
                closeTakeOut()
              },
            },
          )
        }
      />
    </div>
  )
}
