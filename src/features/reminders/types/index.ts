import type {
  ExpenseInput,
  IncomeInput,
  ReallocationInput,
  TransferInput,
} from '@/features/transactions'

export type Recurrence = 'none' | 'weekly' | 'monthly' | 'yearly'
export type Notify = 'none' | 'on_day' | 'day_before'
/** What a reminder records when it's done — a move is a `reallocation`. */
export type ReminderActionKind = 'expense' | 'income' | 'reallocation' | 'transfer' | 'debt_payment'
export type ReminderStatus = 'done' | 'overdue' | 'today' | 'upcoming'

/** The stored action with names resolved. `complete` is false when
 * something it needs is gone or archived — left to choose in the drawer. */
export type ReminderAction = {
  kind: ReminderActionKind
  wallet_id: string | null
  wallet_name: string | null
  fund_id: string | null
  fund_name: string | null
  to_wallet_id: string | null
  to_wallet_name: string | null
  to_fund_id: string | null
  to_fund_name: string | null
  debt_id: string | null
  debt_name: string | null
  auto_allocate: boolean
  complete: boolean
}

/** The ledger action a done date recorded, read live. `amount` positive. */
export type Recorded = {
  group_id: string
  type: string
  amount: string
  date: string
}

export type ReminderDone = {
  due_date: string
  done_at: string
  done_by_id: string | null
  done_by_name: string | null
  recorded: Recorded | null
}

export type ReminderBase = {
  id: string
  title: string
  /** The FIRST date. */
  due_date: string
  /** "14:00:00", or null for any time that day. */
  due_time: string | null
  recurrence: Recurrence
  /** A note, never owed and never counted. */
  amount: string | null
  notify: Notify
  note: string | null
  action: ReminderAction | null
  created_by_id: string | null
  created_by_name: string | null
  created_at: string
}

/** The date to do now: its oldest not done. */
export type ReminderCurrent = {
  due_date: string
  /** Where it sits — its snooze's day if snoozed. */
  shows_on: string
  snoozed: boolean
  status: Exclude<ReminderStatus, 'done'>
}

export type Reminder = ReminderBase & {
  /** Null once a one-off is done. */
  current: ReminderCurrent | null
  recent_done: ReminderDone[]
}

/** One date of one reminder in a window. */
export type ReminderOccurrence = {
  reminder: ReminderBase
  due_date: string
  shows_on: string
  status: ReminderStatus
  done: ReminderDone | null
}

export type ReminderActionInput = {
  kind: ReminderActionKind
  /** A transfer's source, or which wallet's Unallocated. */
  wallet_id?: string | null
  fund_id?: string | null
  to_wallet_id?: string | null
  to_fund_id?: string | null
  debt_id?: string | null
  auto_allocate?: boolean
}

export type ReminderInput = {
  title: string
  due_date: string
  due_time?: string | null
  recurrence: Recurrence
  amount?: string | null
  notify: Notify
  note?: string
  action?: ReminderActionInput | null
}

/** The action recorded with a done date: the ledger endpoint's own body. */
export type DoneAction =
  | ({ kind: 'expense' } & ExpenseInput)
  | ({ kind: 'income' } & IncomeInput)
  | ({ kind: 'reallocation' } & ReallocationInput)
  | ({ kind: 'transfer' } & TransferInput)
  | ({ kind: 'debt_payment'; debt_id: string } & ExpenseInput)

export type DoneInput = { due_date: string; action?: DoneAction }
