/**
 * Public surface of the funds feature. Nothing outside `features/funds`
 * should import from its subfolders directly.
 */
export { ArchiveFundDrawer } from './components/archive-fund-drawer'
export { FundDrawer } from './components/fund-drawer'
export { FundWalletDrawer } from './components/fund-wallet-drawer'
export { FundDetail } from './components/fund-detail'
export { FundRows } from './components/fund-rows'
export { needsWallet, strayHoldings } from './lib/fund-wallet'
export { fundColors, OTHER_FUND_COLOR } from './lib/fund-colors'
export { allocationGroups } from './lib/fund-order'
export { OverdrawnNotice } from './components/overdrawn-notice'
export { useFunds } from './hooks/use-funds'
export { fundKeys } from './api/funds-keys'
export type { Fund, FundHolding } from './types'
