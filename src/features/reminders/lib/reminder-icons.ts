import { ArrowDown, ArrowLeftRight, ArrowUp, BellRing, CreditCard, Shuffle } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

import type { ReminderActionKind, ReminderBase } from '../types'

export const ACTION_ICON: Record<ReminderActionKind, LucideIcon> = {
  expense: ArrowDown,
  income: ArrowUp,
  reallocation: Shuffle,
  transfer: ArrowLeftRight,
  debt_payment: CreditCard,
}

/** A reminder's icon: what it records, or a bell for a plain one. */
export function kindIcon(reminder: ReminderBase): LucideIcon {
  return reminder.action ? ACTION_ICON[reminder.action.kind] : BellRing
}
