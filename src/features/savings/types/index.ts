import type { Spread } from '@engine/savings-plan'

export type { Spread }
export type SavingVisibility = 'everyone' | 'me'

export type SavingAmount = { id: string; amount: string; is_in: boolean }

/** Amounts put in together: one line of the history. */
export type SavingPutIn = {
  id: string
  put_in_on: string
  by_id: string | null
  by_name: string | null
  amount: string
  count: number
}

/**
 * Something being saved for, and the amounts that add up to it. A tracker:
 * putting one in moves no money and shows nowhere else.
 */
export type Saving = {
  id: string
  purpose: string
  description: string | null
  target: string
  saved: string
  remaining: string
  use_on: string
  started_on: string
  /** Free text — "Envelope in my drawer" — not a wallet. */
  kept_in: string | null
  visibility: SavingVisibility
  smallest: string
  spread: Spread
  reached: boolean
  /** Amounts ahead of an even pace today; below zero is behind. */
  ahead: number
  count_in: number
  /** Smallest first. */
  amounts: SavingAmount[]
  /** Newest first. */
  history: SavingPutIn[]
  /** Whether you may delete it and change who sees it. */
  is_mine: boolean
  created_by_name: string | null
}

export type SavingPlanInput = { times: number; smallest: string; spread: Spread }

export type SavingInput = {
  purpose: string
  description: string | null
  target: string
  use_on: string
  kept_in: string | null
  visibility: SavingVisibility
  /** Null keeps the amounts as they are; only an edit may leave it out. */
  plan: SavingPlanInput | null
}
