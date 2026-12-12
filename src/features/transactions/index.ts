/**
 * Public surface of the transactions feature — recording money moving, and
 * showing what moved. Nothing outside `features/transactions` should import
 * from its subfolders directly.
 */
export {
  ActionDrawer,
  type ActionVia,
  type ViaInput,
} from './components/action-drawer'
export { BalanceCard, type BalanceAllocation } from './components/balance-card'
export type { PocketsBurst } from './components/pockets-canvas'
export { QuickActions } from './components/quick-actions'
export { TransactionDrawer } from './components/transaction-drawer'
export { TransactionFeed } from './components/transaction-feed'
export { NoteSearch } from './components/note-search'
export { TransactionTable } from './components/transaction-table'
export { TransactionRow } from './components/transaction-row'
export { useTransactionGroup, useTransactionPages } from './hooks/use-transactions'
export { useListFilters } from './hooks/use-list-filters'
export { useRangeSelection, type RangeSelection } from './hooks/use-range-selection'
export { transactionKeys } from './api/transactions-keys'
export { ACTION_META, localToday } from './lib/transaction-meta'
export type {
  ActionKind,
  ExpenseInput,
  IncomeInput,
  ReallocationInput,
  TransferInput,
  LedgerAction, Transaction, TransactionFilter, TransactionPage } from './types'
