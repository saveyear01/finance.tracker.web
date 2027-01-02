/**
 * Upcoming expenses: bills you know are coming, and budgets for a whole month.
 *
 * Only the first due date and how it repeats are stored; every later one is
 * worked out. A due date's standing comes from the ledger expenses that paid
 * it, read live — delete one in the activity and that amount is owed again.
 */
import type { Context } from './context.ts'
import { dates, isOccurrence, lastOfMonth } from './dates.ts'
import { conflict, notFound, unprocessable } from './errors.ts'
import { expenseCreate, recordExpense, standingGroups } from './ledger.ts'
import { cents, compare, dec, sum } from './money.ts'
import type { UpcomingExpenseRow, UpcomingPaymentRow } from './tables.ts'
import {
  amount,
  bool,
  date,
  month,
  name,
  note,
  object,
  oneOf,
  optional,
  parse,
  uuid,
  withDefault,
} from './validate.ts'

function read(row: UpcomingExpenseRow) {
  return {
    id: row.id,
    name: row.name,
    amount: row.amount,
    due_date: row.due_date,
    recurrence: row.recurrence,
    whole_month: row.whole_month,
    note: row.note,
    created_at: row.created_at,
  }
}

type PaymentRead = { group_id: string; amount: string; paid_on: string }

/** The payments that still count, by bill and due date, oldest first. */
function standingPayments(ctx: Context, payments: UpcomingPaymentRow[]) {
  const groups = standingGroups(ctx, payments.map((payment) => payment.group_id))
  const standing = new Map<string, PaymentRead[]>()
  for (const payment of payments) {
    const legs = groups.get(payment.group_id)
    if (!legs) continue
    const key = `${payment.upcoming_expense_id}/${payment.due_date}`
    const paid = standing.get(key) ?? []
    paid.push({
      group_id: payment.group_id,
      amount: dec(-sum(legs.map((leg) => cents(leg.amount)))),
      paid_on: legs[0].date,
    })
    standing.set(key, paid)
  }
  for (const paid of standing.values()) paid.sort((a, b) => compare(a.paid_on, b.paid_on))
  return standing
}

/**
 * One due date's standing. `remaining` keeps going past zero: a paid bill can
 * still take payments, and a negative figure is how far over it went. Zero
 * once skipped.
 */
function occurrence(
  row: UpcomingExpenseRow,
  day: string,
  payments: PaymentRead[],
  skipped: boolean,
) {
  const paid = sum(payments.map((payment) => cents(payment.amount)))
  const owed = cents(row.amount)
  const status = skipped ? 'skipped' : paid >= owed ? 'paid' : paid > 0n ? 'partial' : 'unpaid'
  return {
    expense: read(row),
    due_date: day,
    status: status as 'skipped' | 'paid' | 'partial' | 'unpaid',
    paid: dec(paid),
    remaining: skipped ? '0.00' : dec(owed - paid),
    payments,
  }
}

const skipOf = (ctx: Context, id: string, day: string) =>
  ctx.db
    .all('upcoming_skips')
    .find((skip) => skip.upcoming_expense_id === id && skip.due_date === day)

function occurrenceNow(ctx: Context, row: UpcomingExpenseRow, day: string) {
  const payments = ctx.db
    .all('upcoming_payments')
    .filter((payment) => payment.upcoming_expense_id === row.id && payment.due_date === day)
  const standing = standingPayments(ctx, payments).get(`${row.id}/${day}`) ?? []
  return occurrence(row, day, standing, Boolean(skipOf(ctx, row.id, day)))
}

function find(ctx: Context, id: string): UpcomingExpenseRow {
  const row = ctx.db.get('upcoming_expenses', id)
  if (!row) throw notFound("That upcoming expense doesn't exist.", 'upcoming_not_found')
  return row
}

const ordered = (ctx: Context) =>
  ctx.db
    .all('upcoming_expenses')
    .sort((a, b) => compare(a.due_date, b.due_date) || compare(a.name, b.name))

export const listExpenses = (ctx: Context) => ordered(ctx).map(read)
export const getExpense = (ctx: Context, id: string) => read(find(ctx, id))

export function getOccurrence(ctx: Context, id: string, day: string) {
  const row = find(ctx, id)
  if (!isOccurrence(row.due_date, row.recurrence, day)) {
    throw notFound("That isn't one of this bill's due dates.", 'occurrence_not_found')
  }
  return occurrenceNow(ctx, row, day)
}

export function listDue(ctx: Context, query: unknown) {
  return dueBetween(
    ctx,
    parse(
      object({
        month,
        through: optional(month),
        carry_overdue: withDefault(bool, false),
        exclude_monthly: withDefault(bool, false),
      }),
      query,
      'query',
    ),
  )
}

/**
 * Every bill due from `month` through `through`, whatever its status, soonest
 * first. `carry_overdue` adds earlier ones still owed, and ones skipped during
 * this month so the skip can be undone; never a budget, which has just ended.
 */
export function dueBetween(
  ctx: Context,
  options: {
    month: string
    through: string | null
    carry_overdue: boolean
    exclude_monthly: boolean
  },
) {
  const first = `${options.month}-01`
  const last = lastOfMonth(`${options.through ?? options.month}-01`)
  if (last < first) return []
  const payments = standingPayments(ctx, ctx.db.all('upcoming_payments'))
  const skippedOn = new Map(
    ctx.db
      .all('upcoming_skips')
      .map((skip) => [
        `${skip.upcoming_expense_id}/${skip.due_date}`,
        skip.created_at.slice(0, 10),
      ]),
  )

  const rows: ReturnType<typeof occurrence>[] = []
  for (const expense of ordered(ctx)) {
    if (options.exclude_monthly && expense.recurrence === 'monthly') continue
    for (const day of dates(expense.due_date, expense.recurrence, last)) {
      const key = `${expense.id}/${day}`
      const row = occurrence(expense, day, payments.get(key) ?? [], skippedOn.has(key))
      const carried =
        !expense.whole_month &&
        (cents(row.remaining) > 0n || (skippedOn.get(key) ?? '') >= first)
      if (day >= first || (options.carry_overdue && carried)) rows.push(row)
    }
  }
  return rows.sort(
    (a, b) =>
      compare(a.due_date, b.due_date) ||
      compare(a.expense.name.toLowerCase(), b.expense.name.toLowerCase()),
  )
}

// --- writes -----------------------------------------------------------------

const expenseWrite = object({
  name,
  amount,
  due_date: date,
  recurrence: withDefault(oneOf('none', 'monthly', 'yearly'), 'none' as const),
  whole_month: withDefault(bool, false),
  note,
})

function valuesFrom(body: unknown) {
  const data = parse(expenseWrite, body, 'body')
  return {
    ...data,
    // A budget is the month's: whatever day was sent, it is kept as the 1st.
    due_date: data.whole_month ? `${data.due_date.slice(0, 8)}01` : data.due_date,
    note: data.note || null,
  }
}

export function createExpense(ctx: Context, body: unknown) {
  return read(
    ctx.db.insert('upcoming_expenses', {
      id: ctx.newId(),
      household_id: ctx.householdId,
      created_by_user_id: ctx.user.id,
      ...valuesFrom(body),
    }),
  )
}

export function updateExpense(ctx: Context, id: string, body: unknown) {
  const values = valuesFrom(body)
  const before = find(ctx, id)
  const row = ctx.db.update('upcoming_expenses', before, values)
  if (before.whole_month !== values.whole_month) refile(ctx, row)
  return read(row)
}

/**
 * A bill became a budget, or the other way round: each payment moves to its
 * own month's new due date, so what was paid towards November still counts
 * towards November. Skips are dropped — a budget can't be skipped.
 */
function refile(ctx: Context, row: UpcomingExpenseRow): void {
  const payments = ctx.db
    .all('upcoming_payments')
    .filter((payment) => payment.upcoming_expense_id === row.id)
  if (payments.length) {
    const latest = payments.map((payment) => payment.due_date).sort().at(-1)!
    const inMonth = new Map(
      [...dates(row.due_date, row.recurrence, lastOfMonth(latest))].map((day) => [
        day.slice(0, 7),
        day,
      ]),
    )
    for (const payment of payments) {
      const day = inMonth.get(payment.due_date.slice(0, 7))
      if (day) ctx.db.update('upcoming_payments', payment, { due_date: day })
    }
  }
  for (const skip of ctx.db.all('upcoming_skips')) {
    if (skip.upcoming_expense_id === row.id) ctx.db.delete('upcoming_skips', skip)
  }
}

/** A plan, not money: the expenses that paid it stay in the activity. */
export function deleteExpense(ctx: Context, id: string): void {
  const row = find(ctx, id)
  for (const table of ['upcoming_payments', 'upcoming_skips'] as const) {
    for (const child of ctx.db.all(table)) {
      if (child.upcoming_expense_id === id) ctx.db.delete(table, child)
    }
  }
  ctx.db.delete('upcoming_expenses', row)
}

function dueOr422(ctx: Context, id: string, day: string): UpcomingExpenseRow {
  const row = find(ctx, id)
  if (!isOccurrence(row.due_date, row.recurrence, day)) {
    throw unprocessable("That isn't one of this bill's due dates.", 'not_a_due_date')
  }
  return row
}

const paymentCreate = object({
  due_date: date,
  wallet_id: optional(uuid),
  fund_id: uuid,
  amount,
  date: optional(date),
  note,
})

/** A real expense, linked to the due date it pays. */
export function pay(ctx: Context, id: string, body: unknown) {
  const { due_date, ...data } = parse(paymentCreate, body, 'body')
  const row = dueOr422(ctx, id, due_date)
  if (occurrenceNow(ctx, row, due_date).status === 'skipped') {
    throw conflict('You skipped this one. Undo the skip to pay it.', 'occurrence_skipped')
  }
  const expense = parse(expenseCreate, { ...data, note: data.note || row.name }, 'body')
  const [leg] = recordExpense(ctx, expense)
  ctx.db.insert('upcoming_payments', {
    id: ctx.newId(),
    upcoming_expense_id: id,
    due_date,
    group_id: leg.group_id,
  })
  return occurrenceNow(ctx, row, due_date)
}

/** Only an overdue one, and never a budget. No money moves. */
export function skip(ctx: Context, id: string, body: unknown) {
  const { due_date, today } = parse(object({ due_date: date, today: date }), body, 'body')
  const row = dueOr422(ctx, id, due_date)
  if (row.whole_month) {
    throw conflict(
      "A budget can't be skipped — it just ends with its month.",
      'occurrence_not_skippable',
    )
  }
  if (due_date >= today) {
    throw unprocessable('Only overdue bills can be skipped.', 'not_overdue')
  }
  const { status } = occurrenceNow(ctx, row, due_date)
  if (status === 'paid') throw conflict('That one is already paid.', 'already_paid')
  if (status === 'skipped') throw conflict('That one is already skipped.', 'already_skipped')
  ctx.db.insert('upcoming_skips', { id: ctx.newId(), upcoming_expense_id: id, due_date })
  return occurrenceNow(ctx, row, due_date)
}

export function undoSkip(ctx: Context, id: string, day: string): void {
  find(ctx, id)
  const skipped = skipOf(ctx, id, day)
  if (!skipped) throw notFound("That one isn't skipped.", 'skip_not_found')
  ctx.db.delete('upcoming_skips', skipped)
}
