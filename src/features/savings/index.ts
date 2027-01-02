/**
 * Public surface of the savings feature — goals, and the amounts that add up
 * to them. Nothing outside `features/savings` should import from its
 * subfolders directly.
 */
export { DeleteSavingDialog } from './components/delete-saving-dialog'
export { SavingDetail } from './components/saving-detail'
export { SavingDrawer } from './components/saving-drawer'
export { SavingList } from './components/saving-list'
export { SavingsCard } from './components/savings-card'
export { useSavings } from './hooks/use-savings'
export type { Saving } from './types'
