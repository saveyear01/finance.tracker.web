import { useMemo } from 'react'

import type { PickerOption } from '@/components/picker'

import { WalletAvatar } from '../components/wallet-avatar'
import { useWallets } from './use-wallets'

/**
 * The active wallets, ready for a `Picker`. Funds' drawers take them as a prop
 * (funds never imports wallets, which depends on it), so their callers read
 * them here.
 */
export function useWalletOptions(): PickerOption[] {
  const { wallets } = useWallets()
  return useMemo(
    () =>
      wallets
        .filter((wallet) => wallet.archived_at === null)
        .map((wallet) => ({
          value: wallet.id,
          label: wallet.name,
          icon: <WalletAvatar wallet={wallet} size="xs" />,
        })),
    [wallets],
  )
}
