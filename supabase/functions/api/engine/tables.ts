/**
 * The rows the rules work on: the database's own tables and column names, with
 * every value in a form that survives JSON — decimals as strings, dates as
 * "YYYY-MM-DD", timestamps as UTC ISO strings to the microsecond.
 */
import type { Recurrence } from './dates.ts'
import type { Spread } from './savings-plan.ts'

type Stamped = { created_at: string; updated_at: string }

export type UserRow = Stamped & {
  id: string
  household_id: string
  email: string
  first_name: string
  last_name: string
  is_active: boolean
  last_login: string | null
  theme: 'light' | 'dark'
}

export type WalletType = 'bank' | 'ewallet' | 'cash'
export type WalletRow = Stamped & {
  id: string
  household_id: string
  name: string
  type: WalletType
  archived_at: string | null
}

export type WalletLogoRow = Stamped & {
  wallet_id: string
  media_type: string
  /** Base64. Absent from a loaded copy: only a logo just uploaded carries it. */
  content?: string
}

export type FundRow = Stamped & {
  id: string
  household_id: string
  name: string
  /** The one wallet it lives in. Null: not chosen yet, or Unallocated (any wallet). */
  wallet_id: string | null
  is_unallocated: boolean
  in_total: boolean
  archived_at: string | null
}

export type AllocationRuleRow = Stamped & {
  id: string
  household_id: string
  fund_id: string
  percentage: number
  position: number
}

export type TransactionType =
  | 'income'
  | 'income_auto_split'
  | 'manual_adjustment'
  | 'expense'
  | 'reallocation'
  | 'transfer'
  | 'reversal'

export type TransactionRow = Stamped & {
  id: string
  wallet_id: string
  fund_id: string | null
  type: TransactionType
  /** Signed: positive is money in, negative money out. */
  amount: string
  date: string
  note: string | null
  group_id: string
  reverses_group_id: string | null
  created_by_user_id: string | null
}

export type BalanceRow = Stamped & { wallet_id: string; fund_id: string; balance: string }

export type UpcomingExpenseRow = Stamped & {
  id: string
  household_id: string
  created_by_user_id: string | null
  name: string
  amount: string
  due_date: string
  recurrence: Exclude<Recurrence, 'weekly'>
  whole_month: boolean
  note: string | null
}
export type UpcomingPaymentRow = Stamped & {
  id: string
  upcoming_expense_id: string
  due_date: string
  group_id: string
}
export type UpcomingSkipRow = Stamped & {
  id: string
  upcoming_expense_id: string
  due_date: string
}

export type DebtRow = Stamped & {
  id: string
  household_id: string
  created_by_user_id: string | null
  name: string
  lender: string | null
  principal: string
  minimum_payment: string | null
  opened_on: string
  tenure_months: number | null
  rate_kind: 'fixed' | 'variable'
  note: string | null
  position: number
}
export type DebtRateRow = Stamped & {
  id: string
  debt_id: string
  monthly_rate: string
  effective_from: string
}
export type DebtChargeRow = Stamped & {
  id: string
  debt_id: string
  amount: string
  charged_on: string
  note: string | null
}
export type DebtPaymentRow = Stamped & { id: string; debt_id: string; group_id: string }

export type ActionKind = 'expense' | 'income' | 'reallocation' | 'transfer' | 'debt_payment'
export type ReminderRow = Stamped & {
  id: string
  household_id: string
  created_by_user_id: string | null
  title: string
  due_date: string
  due_time: string | null
  recurrence: Recurrence
  amount: string | null
  notify: 'none' | 'on_day' | 'day_before'
  note: string | null
  action_kind: ActionKind | null
  wallet_id: string | null
  to_wallet_id: string | null
  fund_id: string | null
  to_fund_id: string | null
  debt_id: string | null
  auto_allocate: boolean
}
export type ReminderDoneRow = Stamped & {
  id: string
  reminder_id: string
  due_date: string
  done_by_user_id: string | null
  done_at: string
  group_id: string | null
}
export type ReminderSnoozeRow = Stamped & {
  id: string
  reminder_id: string
  due_date: string
  until: string
}

export type SavingRow = Stamped & {
  id: string
  household_id: string
  created_by_user_id: string | null
  purpose: string
  description: string | null
  target: string
  use_on: string
  /** Free text, for the reader: not a wallet. */
  kept_in: string | null
  visibility: 'everyone' | 'me'
  smallest: string
  spread: Spread
  started_on: string
}
export type SavingAmountRow = Stamped & {
  id: string
  saving_id: string
  amount: string
  /** Shared by what was put in together. Null: not in yet. */
  put_in_id: string | null
  put_in_on: string | null
  put_in_by_user_id: string | null
}

export type Tables = {
  users: UserRow
  wallets: WalletRow
  wallet_logos: WalletLogoRow
  funds: FundRow
  allocation_rules: AllocationRuleRow
  transactions: TransactionRow
  wallet_fund_balances: BalanceRow
  upcoming_expenses: UpcomingExpenseRow
  upcoming_payments: UpcomingPaymentRow
  upcoming_skips: UpcomingSkipRow
  debts: DebtRow
  debt_rates: DebtRateRow
  debt_charges: DebtChargeRow
  debt_payments: DebtPaymentRow
  reminders: ReminderRow
  reminder_dones: ReminderDoneRow
  reminder_snoozes: ReminderSnoozeRow
  savings: SavingRow
  saving_amounts: SavingAmountRow
}
export type TableName = keyof Tables

type Kind = 'uuid' | 'text' | 'bool' | 'int' | 'decimal' | 'date' | 'time' | 'timestamp'
export type TableDef = {
  key: string[]
  /** What ties a row to the household: its own column, or a parent's id. */
  scope: 'household_id' | { column: string; parent: TableName }
  columns: Record<string, Kind>
  /** Rows with visibility 'me' go only to who made them, children included. */
  personal?: true
  /** Written but never loaded: too heavy to carry with every copy. */
  heavy?: string[]
}

const stamps = { created_at: 'timestamp', updated_at: 'timestamp' } as const

/** Parents before children, which is the order rows are written in. */
export const TABLES: Record<TableName, TableDef> = {
  users: {
    key: ['id'],
    scope: 'household_id',
    columns: {
      id: 'uuid',
      household_id: 'uuid',
      email: 'text',
      first_name: 'text',
      last_name: 'text',
      is_active: 'bool',
      last_login: 'timestamp',
      theme: 'text',
      ...stamps,
    },
  },
  wallets: {
    key: ['id'],
    scope: 'household_id',
    columns: {
      id: 'uuid',
      household_id: 'uuid',
      name: 'text',
      type: 'text',
      archived_at: 'timestamp',
      ...stamps,
    },
  },
  wallet_logos: {
    key: ['wallet_id'],
    scope: { column: 'wallet_id', parent: 'wallets' },
    columns: { wallet_id: 'uuid', media_type: 'text', content: 'text', ...stamps },
    heavy: ['content'],
  },
  funds: {
    key: ['id'],
    scope: 'household_id',
    columns: {
      id: 'uuid',
      household_id: 'uuid',
      name: 'text',
      wallet_id: 'uuid',
      is_unallocated: 'bool',
      in_total: 'bool',
      archived_at: 'timestamp',
      ...stamps,
    },
  },
  allocation_rules: {
    key: ['id'],
    scope: 'household_id',
    columns: {
      id: 'uuid',
      household_id: 'uuid',
      fund_id: 'uuid',
      percentage: 'int',
      position: 'int',
      ...stamps,
    },
  },
  transactions: {
    key: ['id'],
    scope: { column: 'wallet_id', parent: 'wallets' },
    columns: {
      id: 'uuid',
      wallet_id: 'uuid',
      fund_id: 'uuid',
      type: 'text',
      amount: 'decimal',
      date: 'date',
      note: 'text',
      group_id: 'uuid',
      reverses_group_id: 'uuid',
      created_by_user_id: 'uuid',
      ...stamps,
    },
  },
  wallet_fund_balances: {
    key: ['wallet_id', 'fund_id'],
    scope: { column: 'wallet_id', parent: 'wallets' },
    columns: { wallet_id: 'uuid', fund_id: 'uuid', balance: 'decimal', ...stamps },
  },
  upcoming_expenses: {
    key: ['id'],
    scope: 'household_id',
    columns: {
      id: 'uuid',
      household_id: 'uuid',
      created_by_user_id: 'uuid',
      name: 'text',
      amount: 'decimal',
      due_date: 'date',
      recurrence: 'text',
      whole_month: 'bool',
      note: 'text',
      ...stamps,
    },
  },
  upcoming_payments: {
    key: ['id'],
    scope: { column: 'upcoming_expense_id', parent: 'upcoming_expenses' },
    columns: {
      id: 'uuid',
      upcoming_expense_id: 'uuid',
      due_date: 'date',
      group_id: 'uuid',
      ...stamps,
    },
  },
  upcoming_skips: {
    key: ['id'],
    scope: { column: 'upcoming_expense_id', parent: 'upcoming_expenses' },
    columns: { id: 'uuid', upcoming_expense_id: 'uuid', due_date: 'date', ...stamps },
  },
  debts: {
    key: ['id'],
    scope: 'household_id',
    columns: {
      id: 'uuid',
      household_id: 'uuid',
      created_by_user_id: 'uuid',
      name: 'text',
      lender: 'text',
      principal: 'decimal',
      minimum_payment: 'decimal',
      opened_on: 'date',
      tenure_months: 'int',
      rate_kind: 'text',
      note: 'text',
      position: 'int',
      ...stamps,
    },
  },
  debt_rates: {
    key: ['id'],
    scope: { column: 'debt_id', parent: 'debts' },
    columns: {
      id: 'uuid',
      debt_id: 'uuid',
      monthly_rate: 'decimal',
      effective_from: 'date',
      ...stamps,
    },
  },
  debt_charges: {
    key: ['id'],
    scope: { column: 'debt_id', parent: 'debts' },
    columns: {
      id: 'uuid',
      debt_id: 'uuid',
      amount: 'decimal',
      charged_on: 'date',
      note: 'text',
      ...stamps,
    },
  },
  debt_payments: {
    key: ['id'],
    scope: { column: 'debt_id', parent: 'debts' },
    columns: { id: 'uuid', debt_id: 'uuid', group_id: 'uuid', ...stamps },
  },
  reminders: {
    key: ['id'],
    scope: 'household_id',
    columns: {
      id: 'uuid',
      household_id: 'uuid',
      created_by_user_id: 'uuid',
      title: 'text',
      due_date: 'date',
      due_time: 'time',
      recurrence: 'text',
      amount: 'decimal',
      notify: 'text',
      note: 'text',
      action_kind: 'text',
      wallet_id: 'uuid',
      to_wallet_id: 'uuid',
      fund_id: 'uuid',
      to_fund_id: 'uuid',
      debt_id: 'uuid',
      auto_allocate: 'bool',
      ...stamps,
    },
  },
  reminder_dones: {
    key: ['id'],
    scope: { column: 'reminder_id', parent: 'reminders' },
    columns: {
      id: 'uuid',
      reminder_id: 'uuid',
      due_date: 'date',
      done_by_user_id: 'uuid',
      done_at: 'timestamp',
      group_id: 'uuid',
      ...stamps,
    },
  },
  reminder_snoozes: {
    key: ['id'],
    scope: { column: 'reminder_id', parent: 'reminders' },
    columns: { id: 'uuid', reminder_id: 'uuid', due_date: 'date', until: 'date', ...stamps },
  },
  savings: {
    key: ['id'],
    scope: 'household_id',
    personal: true,
    columns: {
      id: 'uuid',
      household_id: 'uuid',
      created_by_user_id: 'uuid',
      purpose: 'text',
      description: 'text',
      target: 'decimal',
      use_on: 'date',
      kept_in: 'text',
      visibility: 'text',
      smallest: 'decimal',
      spread: 'text',
      started_on: 'date',
      ...stamps,
    },
  },
  saving_amounts: {
    key: ['id'],
    scope: { column: 'saving_id', parent: 'savings' },
    columns: {
      id: 'uuid',
      saving_id: 'uuid',
      amount: 'decimal',
      put_in_id: 'uuid',
      put_in_on: 'date',
      put_in_by_user_id: 'uuid',
      ...stamps,
    },
  },
}

export const TABLE_NAMES = Object.keys(TABLES) as TableName[]
