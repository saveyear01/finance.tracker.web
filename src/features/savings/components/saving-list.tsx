import { useState } from 'react'
import { PiggyBank } from 'lucide-react'

import { AddCard } from '@/components/add-card'
import { EmptyState } from '@/components/layouts/empty-state'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { getApiErrorMessage } from '@/lib/api-client'

import { useSavings } from '../hooks/use-savings'
import { formatWhole } from '../lib/saving-meta'
import { SavingRow } from './saving-row'

/**
 * What you're saving for (mockup `design/savings.html`), the nearest date
 * first, closed by what's saved across them. Reached ones are a record,
 * behind "Show N reached" — shown when the one open beside the list is one.
 */
export function SavingList({ onAdd, selectedId }: { onAdd: () => void; selectedId?: string }) {
  const { savings, isLoading, isError, error } = useSavings()
  const [expanded, setExpanded] = useState(false)
  const going = savings.filter((saving) => !saving.reached)
  const reached = savings.filter((saving) => saving.reached)
  const showReached = expanded || reached.some((saving) => saving.id === selectedId)

  if (isError) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{getApiErrorMessage(error)}</AlertDescription>
      </Alert>
    )
  }
  if (isLoading) return <Skeleton className="h-56 w-full rounded-xl" />

  if (savings.length === 0) {
    return (
      <EmptyState
        icon={PiggyBank}
        title="Nothing to save for yet"
        description="Say what it's for, how much and by when. You'll get a set of amounts to put in."
        action={<Button onClick={onAdd}>Start a saving</Button>}
      />
    )
  }

  const list = 'overflow-hidden card-surface text-card-foreground'
  return (
    <div className="space-y-3">
      <AddCard label="Add new saving" onClick={onAdd} />

      {going.length > 0 && (
        <ul className={list}>
          {going.map((saving) => (
            <SavingRow key={saving.id} saving={saving} selected={saving.id === selectedId} />
          ))}
          <li className="flex items-center justify-between gap-3 border-t border-border bg-muted/40 px-4 py-2.5 text-sm text-muted-foreground">
            <span>Total saved</span>
            <span className="font-medium tabular-nums">
              {formatWhole(going.reduce((total, saving) => total + Number(saving.saved), 0))}
            </span>
          </li>
        </ul>
      )}

      {reached.length > 0 &&
        (showReached ? (
          <section className="space-y-2 pt-2">
            <h2 className="px-0.5 text-sm font-semibold text-muted-foreground">
              Reached · {reached.length}
            </h2>
            <ul className={list}>
              {reached.map((saving) => (
                <SavingRow key={saving.id} saving={saving} selected={saving.id === selectedId} />
              ))}
            </ul>
          </section>
        ) : (
          <Button
            variant="ghost"
            className="w-full text-muted-foreground"
            onClick={() => setExpanded(true)}
          >
            Show {reached.length} reached
          </Button>
        ))}
    </div>
  )
}
