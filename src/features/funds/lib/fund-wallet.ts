import type { Fund, FundHolding } from '../types'

/** An allocation nothing can be recorded to until its wallet is chosen. */
export const needsWallet = (fund: Fund): boolean =>
  !fund.is_unallocated && fund.archived_at === null && !fund.wallet_id

/** What it holds outside its own wallet. Unallocated has none of its own. */
export const strayHoldings = (fund: Fund): FundHolding[] =>
  fund.is_unallocated ? [] : fund.holdings.filter((held) => held.wallet_id !== fund.wallet_id)
