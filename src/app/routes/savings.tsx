import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'

import { PlanSwitch } from '@/components/layouts/plan-switch'
import { SplitView } from '@/components/layouts/split-view'
import { SavingDrawer, SavingList, useSavings } from '@/features/savings'
import { useIsCompact } from '@/hooks/use-compact'

/**
 * Savings: what you're saving for. As with Debts, a big screen shows the list
 * and one saving side by side, so this opens the first; with none there is one
 * empty state. A phone keeps the list.
 */
export function SavingsRoute() {
  const compact = useIsCompact()
  const navigate = useNavigate()
  const { savings, isSuccess } = useSavings()
  const [adding, setAdding] = useState(false)

  if (!compact && savings.length > 0) return <Navigate to={`/savings/${savings[0].id}`} replace />

  const list = <SavingList onAdd={() => setAdding(true)} />
  return (
    <>
      {compact ? (
        <div className="mx-auto w-full max-w-xl space-y-4">
          <PlanSwitch />
          {list}
        </div>
      ) : isSuccess ? (
        <div className="grid min-h-[60vh] place-items-center">
          <div className="w-full max-w-140">{list}</div>
        </div>
      ) : (
        <SplitView list={list} />
      )}
      <SavingDrawer
        open={adding}
        saving={null}
        onOpenChange={setAdding}
        onSaved={(saving) => navigate(`/savings/${saving.id}`)}
      />
    </>
  )
}
