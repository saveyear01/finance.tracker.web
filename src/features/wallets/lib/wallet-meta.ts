import { Banknote, Landmark, Smartphone, type LucideIcon } from 'lucide-react'

import type { Fund } from '@/features/funds'

import type { Wallet, WalletType } from '../types'

/**
 * Label and icon per type, shared by the cards, the table and the form so the
 * same wallet cannot be called different things depending on screen width.
 */
export const WALLET_TYPE_META: Record<WalletType, { label: string; icon: LucideIcon }> = {
  bank: { label: 'Bank', icon: Landmark },
  ewallet: { label: 'E-wallet', icon: Smartphone },
  cash: { label: 'Cash', icon: Banknote },
}

/**
 * Why a wallet can't be archived, or null if it can: it holds something
 * (`wallet_has_balance`) or an allocation lives in it (`wallet_has_funds`).
 * Mirrored here so the UI never offers an action that always fails; the API
 * remains the authority. `funds` are the active ones.
 */
export function archiveBlockedReason(wallet: Wallet, funds: Fund[]): string | null {
  const holds = funds.some((fund) => fund.holdings.some((held) => held.wallet_id === wallet.id))
  if (holds || Number(wallet.balance) !== 0) return 'only an empty wallet'
  const living = funds.filter((fund) => fund.wallet_id === wallet.id)
  if (living.length === 0) return null
  return `${living.map((fund) => fund.name).join(', ')} ${living.length === 1 ? 'uses' : 'use'} it`
}
