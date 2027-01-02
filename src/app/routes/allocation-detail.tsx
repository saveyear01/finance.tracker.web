import { useState } from 'react'
import { useParams } from 'react-router-dom'

import { SplitView } from '@/components/layouts/split-view'
import { ArchiveFundDrawer, FundDetail, FundDrawer, FundWalletDrawer, type Fund } from '@/features/funds'
import { useWalletOptions, WalletAvatar } from '@/features/wallets'
import { Button } from '@/components/ui/button'
import { TransactionFeed, useRangeSelection } from '@/features/transactions'

import { AllocationsList } from './allocations-list'

/**
 * One allocation's page: its balance, where it sits, whether Home counts it,
 * and its own entries — transfers left out (2026-12-05, the user's call): a
 * transfer keeps the allocation on both legs, so it never changes what the
 * allocation holds. Composed here because the activity comes from
 * transactions, which already depends on funds.
 *
 * "Select range" (2026-12-05, design/allocation-range-stats.html, variant B):
 * tap the first and last entry of a run to see its In, Out and net cash flow.
 *
 * On a big screen it opens beside the Allocations list (this row marked);
 * on a phone it is a page of its own. Same URL either way.
 */
export function AllocationDetailRoute() {
  const { fundId } = useParams()
  // Each doubles as its drawer's open state.
  const [editing, setEditing] = useState<Fund | null>(null)
  const range = useRangeSelection(fundId)
  const [choosing, setChoosing] = useState<Fund | null>(null)
  const walletOptions = useWalletOptions()
  const [archiving, setArchiving] = useState<Fund | null>(null)

  return (
    <>
      <SplitView
        list={<AllocationsList selectedId={fundId} />}
        detail={
          <FundDetail
            id={fundId}
            onEdit={setEditing}
            onArchive={setArchiving}
            onChooseWallet={setChoosing}
            walletIcon={(walletId) => <WalletAvatar walletId={walletId} size="xs" />}
            activityAction={
              <Button variant="ghost" size="sm" className="-mr-2 text-primary" onClick={range.toggle}>
                {range.selecting ? 'Done' : 'Select range'}
              </Button>
            }
            activity={
              <TransactionFeed
                range={range}
                filter={{ fundId, excludeType: 'transfer' }}
                empty={{
                  title: 'Nothing here yet',
                  description: 'Income, expenses and moves into or out of this allocation show up here.',
                }}
              />
            }
          />
        }
      />

      <FundWalletDrawer
        fund={choosing}
        walletOptions={walletOptions}
        onOpenChange={(open) => {
          if (!open) setChoosing(null)
        }}
      />
      <FundDrawer
        walletOptions={walletOptions}
        open={editing !== null}
        fund={editing}
        onOpenChange={(open) => {
          if (!open) setEditing(null)
        }}
      />
      <ArchiveFundDrawer
        fund={archiving}
        onOpenChange={(open) => {
          if (!open) setArchiving(null)
        }}
      />
    </>
  )
}
