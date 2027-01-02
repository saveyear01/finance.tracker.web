/**
 * Debts: an obligation, not money. What's left is never stored — it is the
 * principal, the term's flat interest and every charge, less what the ledger
 * expenses that paid it come to.
 */
import type { Context } from './context.ts'
import { addMonths } from './dates.ts'
import { conflict, notFound, unprocessable } from './errors.ts'
import { expenseCreate, recordExpense, standingGroups } from './ledger.ts'
import { cents, compare, dec, divideHalfUp, max, min, scaled, sum } from './money.ts'
import type { DebtRateRow, DebtRow } from './tables.ts'
import {
  amount,
  date,
  int,
  list,
  name,
  note,
  object,
  oneOf,
  optional,
  parse,
  rate,
  text,
  uuid,
  withDefault,
} from './validate.ts'

/**
 * The whole term's interest, add-on style: principal × monthly rate × months.
 * Zero unless the debt has both a rate and a term.
 */
export function flatInterest(
  principal: bigint,
  monthlyRate: string | null,
  months: number | null,
): bigint {
  if (monthlyRate === null || months === null) return 0n
  // The rate is thousandths of a percent, so 100 × 1000 to undo both.
  return divideHalfUp(principal * scaled(monthlyRate, 3) * BigInt(months), 100_000n)
}

function schedule(options: {
  openedOn: string
  months: number | null
  loanTotal: bigint
  monthlyPayment: bigint | null
  paid: bigint
  paidOff: boolean
  today: string
}) {
  const { openedOn, months, loanTotal, monthlyPayment, paid, paidOff, today } = options
  if (months === null || monthlyPayment === null) return null
  let dueCount = 0
  while (dueCount < months && addMonths(openedOn, dueCount + 1) <= today) dueCount++
  // The loan's total exactly once the term has run, so rounding the monthly
  // figure never leaves a centavo "behind" at the end.
  const dueSoFar =
    dueCount === months ? loanTotal : min(monthlyPayment * BigInt(dueCount), loanTotal)
  return {
    due_count: dueCount,
    due_so_far: dec(dueSoFar),
    behind: dec(max(dueSoFar - paid, 0n)),
    ahead: dec(max(paid - dueSoFar, 0n)),
    next_due: paidOff || dueCount === months ? null : addMonths(openedOn, dueCount + 1),
    ends_on: addMonths(openedOn, months),
  }
}

const ratesOf = (ctx: Context, debtId: string): DebtRateRow[] =>
  ctx.db
    .all('debt_rates')
    .filter((row) => row.debt_id === debtId)
    .sort((a, b) => compare(a.effective_from, b.effective_from))

/** The latest rate that has taken effect; before any has, the earliest. */
function rateInForce(rates: DebtRateRow[], on: string): DebtRateRow | undefined {
  return rates.filter((row) => row.effective_from <= on).at(-1) ?? rates[0]
}

export type DebtRead = ReturnType<typeof read>

function read(ctx: Context, debt: DebtRow, today: string) {
  const links = ctx.db.all('debt_payments').filter((row) => row.debt_id === debt.id)
  const groups = standingGroups(ctx, links.map((row) => row.group_id))
  const payments = links
    .flatMap((row) => {
      const legs = groups.get(row.group_id)
      if (!legs) return []
      return [
        {
          group_id: row.group_id,
          amount: dec(-sum(legs.map((leg) => cents(leg.amount)))),
          paid_on: legs[0].date,
        },
      ]
    })
    .sort((a, b) => compare(a.paid_on, b.paid_on))

  const rates = ratesOf(ctx, debt.id)
  const current = rateInForce(rates, today)?.monthly_rate ?? null
  const charges = ctx.db.all('debt_charges').filter((row) => row.debt_id === debt.id)
  const principal = cents(debt.principal)
  const interest = flatInterest(principal, current, debt.tenure_months)
  const charged = sum(charges.map((row) => cents(row.amount)))
  const owed = principal + interest + charged
  const paid = sum(payments.map((row) => cents(row.amount)))
  const remaining = max(owed - paid, 0n)
  // The LOAN over its term. Charges are owed on top, not part of the schedule.
  const monthlyPayment = debt.tenure_months
    ? divideHalfUp(principal + interest, BigInt(debt.tenure_months))
    : null
  const status = remaining === 0n ? ('paid_off' as const) : ('open' as const)

  return {
    id: debt.id,
    name: debt.name,
    lender: debt.lender,
    principal: debt.principal,
    minimum_payment: debt.minimum_payment,
    opened_on: debt.opened_on,
    tenure_months: debt.tenure_months,
    rate_kind: debt.rate_kind,
    note: debt.note,
    created_at: debt.created_at,
    position: debt.position,
    status,
    owed: dec(owed),
    interest: dec(interest),
    charged: dec(charged),
    paid: dec(paid),
    remaining: dec(remaining),
    monthly_payment: monthlyPayment === null ? null : dec(monthlyPayment),
    current_rate: current,
    schedule: schedule({
      openedOn: debt.opened_on,
      months: debt.tenure_months,
      loanTotal: principal + interest,
      monthlyPayment,
      paid,
      paidOff: status === 'paid_off',
      today,
    }),
    rates: rates.map((row) => ({
      id: row.id,
      monthly_rate: row.monthly_rate,
      effective_from: row.effective_from,
    })),
    charges: charges
      .sort((a, b) => compare(b.charged_on, a.charged_on))
      .map((row) => ({
        id: row.id,
        amount: row.amount,
        charged_on: row.charged_on,
        note: row.note,
      })),
    payments,
  }
}

function find(ctx: Context, id: string): DebtRow {
  const debt = ctx.db.get('debts', id)
  if (!debt) throw notFound("That debt doesn't exist.", 'debt_not_found')
  return debt
}

const todayFrom = (ctx: Context, query: unknown) =>
  parse(object({ today: optional(date) }), query, 'query').today ?? ctx.today

/** In priority order, still-owed ones first. */
export function allDebts(ctx: Context, today: string): DebtRead[] {
  return ctx.db
    .all('debts')
    .sort(
      (a, b) =>
        a.position - b.position || compare(a.opened_on, b.opened_on) || compare(a.name, b.name),
    )
    .map((debt) => read(ctx, debt, today))
    .sort((a, b) => Number(a.status === 'paid_off') - Number(b.status === 'paid_off'))
}

export const listDebts = (ctx: Context, query: unknown) => allDebts(ctx, todayFrom(ctx, query))
export const getDebt = (ctx: Context, id: string, query: unknown) =>
  read(ctx, find(ctx, id), todayFrom(ctx, query))

// --- writes -----------------------------------------------------------------

const details = {
  name,
  lender: optional(text({ max: 100 })),
  principal: amount,
  minimum_payment: optional(amount),
  opened_on: date,
  tenure_months: optional(int({ min: 1, max: 1200 })),
  note,
}
const rateKind = oneOf('fixed', 'variable')

/** Records what is owed; no money moves. It goes last in the priority. */
export function createDebt(ctx: Context, body: unknown) {
  const { monthly_rate, ...data } = parse(
    object({
      ...details,
      rate_kind: withDefault(rateKind, 'fixed' as const),
      monthly_rate: optional(rate),
    }),
    body,
    'body',
  )
  const last = Math.max(-1, ...ctx.db.all('debts').map((debt) => debt.position))
  const debt = ctx.db.insert('debts', {
    id: ctx.newId(),
    household_id: ctx.householdId,
    created_by_user_id: ctx.user.id,
    ...data,
    lender: data.lender || null,
    note: data.note || null,
    position: last + 1,
  })
  // Interest-free debt gets no rate row at all, rather than a zero one.
  if (monthly_rate !== null) {
    ctx.db.insert('debt_rates', {
      id: ctx.newId(),
      debt_id: debt.id,
      monthly_rate,
      effective_from: data.opened_on,
    })
  }
  return read(ctx, debt, ctx.today)
}

/** The rates are left alone — except that turning fixed keeps only the one in force. */
export function updateDebt(ctx: Context, id: string, body: unknown) {
  const data = parse(object({ ...details, rate_kind: rateKind }), body, 'body')
  const debt = find(ctx, id)
  if (data.rate_kind === 'fixed') {
    const rates = ratesOf(ctx, id)
    const keep = rateInForce(rates, ctx.today)
    for (const row of rates) if (row !== keep) ctx.db.delete('debt_rates', row)
  }
  const changed = ctx.db.update('debts', debt, {
    ...data,
    lender: data.lender || null,
    note: data.note || null,
  })
  return read(ctx, changed, ctx.today)
}

/** The expenses that paid it were real money and stay in the activity. */
export function deleteDebt(ctx: Context, id: string): void {
  const debt = find(ctx, id)
  for (const table of ['debt_rates', 'debt_charges', 'debt_payments'] as const) {
    for (const row of ctx.db.all(table)) if (row.debt_id === id) ctx.db.delete(table, row)
  }
  for (const reminder of ctx.db.all('reminders')) {
    if (reminder.debt_id === id) ctx.db.update('reminders', reminder, { debt_id: null })
  }
  ctx.db.delete('debts', debt)
}

/** The whole order at once: every debt named exactly once, or nothing changes. */
export function reorderDebts(ctx: Context, query: unknown, body: unknown) {
  const today = todayFrom(ctx, query)
  const { debt_ids } = parse(object({ debt_ids: list(uuid) }), body, 'body')
  const debts = ctx.db.all('debts')
  const named = new Set(debt_ids)
  if (
    named.size !== debt_ids.length ||
    named.size !== debts.length ||
    debts.some((debt) => !named.has(debt.id))
  ) {
    throw unprocessable(
      'The order must list every debt exactly once. Reload and try again.',
      'debt_order_mismatch',
    )
  }
  debt_ids.forEach((id, position) => {
    const debt = ctx.db.get('debts', id)!
    if (debt.position !== position) ctx.db.update('debts', debt, { position })
  })
  return allDebts(ctx, today)
}

// --- rates ------------------------------------------------------------------

const rateWrite = object({ monthly_rate: rate, effective_from: date })

function refuseSameDay(ctx: Context, debtId: string, day: string, except?: string): void {
  if (ratesOf(ctx, debtId).some((row) => row.effective_from === day && row.id !== except)) {
    throw conflict('This debt already has a rate starting that day.', 'debt_rate_duplicate')
  }
}

function findRate(ctx: Context, debtId: string, rateId: string): DebtRateRow {
  const row = ctx.db.get('debt_rates', rateId)
  if (row?.debt_id !== debtId) throw notFound("That rate doesn't exist.", 'debt_rate_not_found')
  return row
}

export function addRate(ctx: Context, id: string, body: unknown) {
  const data = parse(rateWrite, body, 'body')
  const debt = find(ctx, id)
  if (debt.rate_kind === 'fixed' && ratesOf(ctx, id).length) {
    throw conflict(
      'A fixed-rate debt keeps one rate. Edit that rate, or make the debt variable.',
      'debt_rate_fixed',
    )
  }
  refuseSameDay(ctx, id, data.effective_from)
  ctx.db.insert('debt_rates', { id: ctx.newId(), debt_id: id, ...data })
  return read(ctx, debt, ctx.today)
}

export function updateRate(ctx: Context, id: string, rateId: string, body: unknown) {
  const data = parse(rateWrite, body, 'body')
  const debt = find(ctx, id)
  const row = findRate(ctx, id, rateId)
  refuseSameDay(ctx, id, data.effective_from, rateId)
  ctx.db.update('debt_rates', row, data)
  return read(ctx, debt, ctx.today)
}

export function deleteRate(ctx: Context, id: string, rateId: string) {
  const debt = find(ctx, id)
  ctx.db.delete('debt_rates', findRate(ctx, id, rateId))
  return read(ctx, debt, ctx.today)
}

// --- charges ----------------------------------------------------------------

const chargeWrite = object({ amount, charged_on: date, note })

function findCharge(ctx: Context, debtId: string, chargeId: string) {
  const row = ctx.db.get('debt_charges', chargeId)
  if (row?.debt_id !== debtId) {
    throw notFound("That charge doesn't exist.", 'debt_charge_not_found')
  }
  return row
}

export function addCharge(ctx: Context, id: string, body: unknown) {
  const data = parse(chargeWrite, body, 'body')
  const debt = find(ctx, id)
  ctx.db.insert('debt_charges', {
    id: ctx.newId(),
    debt_id: id,
    ...data,
    note: data.note || null,
  })
  return read(ctx, debt, ctx.today)
}

export function updateCharge(ctx: Context, id: string, chargeId: string, body: unknown) {
  const data = parse(chargeWrite, body, 'body')
  const debt = find(ctx, id)
  const row = findCharge(ctx, id, chargeId)
  ctx.db.update('debt_charges', row, { ...data, note: data.note || null })
  return read(ctx, debt, ctx.today)
}

export function deleteCharge(ctx: Context, id: string, chargeId: string) {
  const debt = find(ctx, id)
  ctx.db.delete('debt_charges', findCharge(ctx, id, chargeId))
  return read(ctx, debt, ctx.today)
}

// --- paying -----------------------------------------------------------------

export const debtPaymentFields = {
  wallet_id: optional(uuid),
  fund_id: uuid,
  amount,
  date: optional(date),
  note,
}

type PaymentInput = {
  wallet_id: string | null
  fund_id: string
  amount: string
  date: string | null
  note: string | null
}

/** A real expense, linked to the debt. Returns the entry's group too. */
export function payDebt(ctx: Context, id: string, data: PaymentInput) {
  const debt = find(ctx, id)
  if (read(ctx, debt, ctx.today).status === 'paid_off') {
    throw conflict('That debt is already paid off.', 'debt_paid_off')
  }
  const expense = parse(expenseCreate, { ...data, note: data.note || debt.name }, 'body')
  const [leg] = recordExpense(ctx, expense)
  ctx.db.insert('debt_payments', { id: ctx.newId(), debt_id: id, group_id: leg.group_id })
  return { debt: read(ctx, debt, ctx.today), groupId: leg.group_id }
}

export const pay = (ctx: Context, id: string, body: unknown) =>
  payDebt(ctx, id, parse(object(debtPaymentFields), body, 'body')).debt
