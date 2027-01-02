import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

import { useSavings } from '../hooks/use-savings'
import { formatWhole } from '../lib/saving-meta'
import { SavingDrawer } from './saving-drawer'
import { OnlyYouMark, SavingBar } from './saving-row'

/** Home's way into Savings: the two with the nearest dates, or how to start one. */
export function SavingsCard() {
  const navigate = useNavigate()
  const { savings, isLoading, isError } = useSavings()
  const [adding, setAdding] = useState(false)
  const going = savings.filter((saving) => !saving.reached)

  if (isLoading) return <Skeleton className="h-32 w-full rounded-xl" />

  return (
    <section className="card-surface text-card-foreground" aria-labelledby="savings-heading">
      <Link
        to="/savings"
        className="m-3 mb-0 flex items-center justify-between rounded-md p-1 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <h2 id="savings-heading">Savings</h2>
        <span className="flex items-center gap-1">
          {savings.length > 0 && 'See all'}
          <ChevronRight className="size-4" aria-hidden="true" />
        </span>
      </Link>

      {going.length > 0 ? (
        <ul className="pb-1">
          {going.slice(0, 2).map((saving) => (
            <li key={saving.id} className="border-border not-first:border-t">
              <Link
                to={`/savings/${saving.id}`}
                state={{ from: '/' }}
                className="block px-4 py-3 transition-colors outline-none hover:bg-muted/60 focus-visible:bg-muted/60"
              >
                <span className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 font-medium break-words">
                    {saving.purpose}
                    {saving.visibility === 'me' && <OnlyYouMark />}
                  </span>
                  <span className="whitespace-nowrap text-muted-foreground tabular-nums">
                    <b className="font-semibold text-foreground">{formatWhole(saving.saved)}</b> of{' '}
                    {formatWhole(saving.target)}
                  </span>
                </span>
                <SavingBar saving={saving} className="mt-2" />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="space-y-3 p-4 pt-1">
          <p className="text-sm text-muted-foreground">
            {isError
              ? 'Could not load your savings.'
              : 'Saving for something? Get a set of amounts to put in.'}
          </p>
          {!isError && (
            <Button variant="outline" className="h-11 w-full" onClick={() => setAdding(true)}>
              Start a saving
            </Button>
          )}
        </div>
      )}

      <SavingDrawer
        open={adding}
        saving={null}
        onOpenChange={setAdding}
        onSaved={(saving) => navigate(`/savings/${saving.id}`, { state: { from: '/' } })}
      />
    </section>
  )
}
