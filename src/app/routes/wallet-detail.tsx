import { useState } from 'react'
import { useParams } from 'react-router-dom'

import { SplitView } from '@/components/layouts/split-view'
import { ActionDrawer, QuickActions, TransactionFeed, type LedgerAction } from '@/features/transactions'
import { useFunds } from '@/features/funds'
import { ArchiveWalletDrawer, WalletDetail, WalletDrawer, type Wallet } from '@/features/wallets'

import { WalletsList } from './wallets-list'

/**
 * One wallet's page: its balance and quick actions — each opening with this
 * wallet picked — what it holds, and its own entries, transfers left out
 * (2026-12-05, the user's call, as on an allocation's page).
 *
 * Composed here because the pieces come from three features: the page from
 * wallets, and recording and the activity from transactions, which already
 * depends on wallets.
 *
 * On a big screen it opens beside the Wallets list (this row marked); on a
 * phone it is a page of its own. Same URL either way.
 */
export function WalletDetailRoute() {
  const { walletId } = useParams()
  const { funds } = useFunds()
  const loose = funds
    .find((fund) => fund.is_unallocated)
    ?.holdings.some((held) => held.wallet_id === walletId && Number(held.balance) > 0)
  const [action, setAction] = useState<LedgerAction | null>(null)
  // Each doubles as its drawer's open state.
  const [editing, setEditing] = useState<Wallet | null>(null)
  const [archiving, setArchiving] = useState<Wallet | null>(null)

  return (
    <>
      <SplitView
        list={<WalletsList selectedId={walletId} />}
        detail={
          <WalletDetail
            id={walletId}
            onEdit={setEditing}
            onArchive={setArchiving}
            actions={<QuickActions onAction={setAction} transfer={loose} />}
            activity={
              <TransactionFeed
                filter={{ walletId, excludeType: 'transfer' }}
                empty={{
                  title: 'Nothing here yet',
                  description: 'Income, expenses and moves in this wallet show up here.',
                }}
              />
            }
          />
        }
      />

      <ActionDrawer
        action={action}
        preset={walletId ? { walletId } : null}
        onOpenChange={(open) => {
          if (!open) setAction(null)
        }}
      />
      <WalletDrawer
        open={editing !== null}
        wallet={editing}
        onOpenChange={(open) => {
          if (!open) setEditing(null)
        }}
      />
      <ArchiveWalletDrawer
        wallet={archiving}
        onOpenChange={(open) => {
          if (!open) setArchiving(null)
        }}
      />
    </>
  )
}
