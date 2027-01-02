/**
 * Reminders: dated notes about money, done or not. One may record an action
 * (an expense, income, move, transfer or debt payment) when it is done; the
 * entry and the done date land together, or neither does. A date counts as
 * done only while the entry it recorded still stands.
 */
import type { Context } from './context.ts'
import { dates, daysBetween, isOccurrence, nth } from './dates.ts'
import { debtPaymentFields, payDebt } from './debts.ts'
import { conflict, notFound, unprocessable } from './errors.ts'
import {
  activeFund,
  activeWallet,
  expenseFields,
  firstName,
  incomeCreate,
  incomeFields,
  reallocate,
  reallocationCreate,
  reallocationFields,
  recordExpense,
  recordIncome,
  standingGroups,
  transfer,
  transferCreate,
  transferFields,
} from './ledger.ts'
import { cents, compare, dec, sum } from './money.ts'
import type {
  ReminderDoneRow,
  ReminderRow,
  ReminderSnoozeRow,
  TransactionRow,
  TransactionType,
} from './tables.ts'
import {
  amount,
  bool,
  type Check,
  date,
  name,
  note,
  object,
  oneOf,
  optional,
  parse,
  rule,
  time,
  uuid,
  withDefault,
} from './validate.ts'

const RECENT_DONE = 3
const MAX_WINDOW_DAYS = 366

type Recorded = { group_id: string; type: TransactionType; amount: string; date: string }

/** What an action came to, positive: money in where there is any, else out. */
function recordedFrom(legs: TransactionRow[]): Recorded {
  const values = legs.map((leg) => cents(leg.amount))
  const moneyIn = sum(values.filter((value) => value > 0n))
  return {
    group_id: legs[0].group_id,
    type: legs[0].type,
    amount: dec(moneyIn > 0n ? moneyIn : -sum(values)),
    date: legs[0].date,
  }
}

type Reading = {
  dones: Map<string, Map<string, ReminderDoneRow>>
  snoozes: Map<string, Map<string, string>>
  recorded: Map<string, Recorded>
}

/** Every standing done date, snooze and recorded entry, gathered once. */
function gather(ctx: Context): Reading {
  const all = ctx.db.all('reminder_dones')
  const groups = standingGroups(ctx, all.flatMap((done) => done.group_id ?? []))
  const dones: Reading['dones'] = new Map()
  for (const done of all) {
    if (done.group_id && !groups.has(done.group_id)) continue
    if (!dones.has(done.reminder_id)) dones.set(done.reminder_id, new Map())
    dones.get(done.reminder_id)!.set(done.due_date, done)
  }
  const snoozes: Reading['snoozes'] = new Map()
  for (const row of ctx.db.all('reminder_snoozes')) {
    if (!snoozes.has(row.reminder_id)) snoozes.set(row.reminder_id, new Map())
    snoozes.get(row.reminder_id)!.set(row.due_date, row.until)
  }
  return {
    dones,
    snoozes,
    recorded: new Map([...groups].map(([id, legs]) => [id, recordedFrom(legs)])),
  }
}

/** `complete` is false when something it needs is gone or archived. */
function readAction(ctx: Context, row: ReminderRow) {
  if (!row.action_kind) return null
  const kind = row.action_kind
  const toWallet = row.to_wallet_id ? ctx.db.get('wallets', row.to_wallet_id) : undefined
  const fund = row.fund_id ? ctx.db.get('funds', row.fund_id) : undefined
  const toFund = row.to_fund_id ? ctx.db.get('funds', row.to_fund_id) : undefined
  const debt = row.debt_id ? ctx.db.get('debts', row.debt_id) : undefined
  // An allocation brings its own wallet; the stored one is for Unallocated.
  const ownWallet = kind !== 'transfer' && fund && !fund.is_unallocated
  const walletId = (ownWallet ? fund.wallet_id : row.wallet_id) ?? null
  const wallet = walletId ? ctx.db.get('wallets', walletId) : undefined
  const split = kind === 'income' && row.auto_allocate

  const usable = (thing?: { archived_at: string | null }) => Boolean(thing && !thing.archived_at)
  const complete =
    (split || (usable(wallet) && usable(fund))) &&
    (kind !== 'reallocation' || usable(toFund)) &&
    (kind !== 'transfer' || usable(toWallet)) &&
    (kind !== 'debt_payment' || Boolean(debt))

  return {
    kind,
    wallet_id: split ? null : walletId,
    wallet_name: split ? null : (wallet?.name ?? null),
    fund_id: row.fund_id,
    fund_name: fund?.name ?? null,
    to_wallet_id: row.to_wallet_id,
    to_wallet_name: toWallet?.name ?? null,
    to_fund_id: row.to_fund_id,
    to_fund_name: toFund?.name ?? null,
    debt_id: row.debt_id,
    debt_name: debt?.name ?? null,
    auto_allocate: row.auto_allocate,
    complete,
  }
}

function readBase(ctx: Context, row: ReminderRow) {
  return {
    id: row.id,
    title: row.title,
    due_date: row.due_date,
    due_time: row.due_time,
    recurrence: row.recurrence,
    amount: row.amount,
    notify: row.notify,
    note: row.note,
    action: readAction(ctx, row),
    created_by_id: row.created_by_user_id,
    created_by_name: firstName(ctx, row.created_by_user_id),
    created_at: row.created_at,
  }
}

const readDone = (ctx: Context, done: ReminderDoneRow, reading: Reading) => ({
  due_date: done.due_date,
  done_at: done.done_at,
  done_by_id: done.done_by_user_id,
  done_by_name: firstName(ctx, done.done_by_user_id),
  recorded: done.group_id ? (reading.recorded.get(done.group_id) ?? null) : null,
})

const statusOn = (showsOn: string, today: string) =>
  showsOn < today
    ? ('overdue' as const)
    : showsOn === today
      ? ('today' as const)
      : ('upcoming' as const)

/** The date to do now: the oldest not done. Null once a one-off is. */
function currentDate(row: ReminderRow, dones: ReadonlyMap<string, unknown>): string | null {
  if (row.recurrence === 'none') return dones.has(row.due_date) ? null : row.due_date
  let n = 0
  while (dones.has(nth(row.due_date, row.recurrence, n))) n++
  return nth(row.due_date, row.recurrence, n)
}

function read(ctx: Context, row: ReminderRow, reading: Reading, today: string) {
  const dones = reading.dones.get(row.id) ?? new Map<string, ReminderDoneRow>()
  const snoozes = reading.snoozes.get(row.id) ?? new Map<string, string>()
  const day = currentDate(row, dones)
  const showsOn = day && (snoozes.get(day) ?? day)
  return {
    ...readBase(ctx, row),
    current:
      day && showsOn
        ? {
            due_date: day,
            shows_on: showsOn,
            snoozed: snoozes.has(day),
            status: statusOn(showsOn, today),
          }
        : null,
    recent_done: [...dones.values()]
      .sort((a, b) => compare(b.due_date, a.due_date))
      .slice(0, RECENT_DONE)
      .map((done) => readDone(ctx, done, reading)),
  }
}

function find(ctx: Context, id: string): ReminderRow {
  const row = ctx.db.get('reminders', id)
  if (!row) throw notFound("That reminder doesn't exist.", 'reminder_not_found')
  return row
}

const todayFrom = (ctx: Context, query: unknown) =>
  parse(object({ today: optional(date) }), query, 'query').today ?? ctx.today

const readNow = (ctx: Context, id: string, today: string) =>
  read(ctx, find(ctx, id), gather(ctx), today)

const ordered = (ctx: Context) =>
  ctx.db
    .all('reminders')
    .sort((a, b) => compare(a.due_date, b.due_date) || compare(a.title, b.title))

type Placed = { shows_on: string; due_time: string | null; title: string }
const byPlace = (a: Placed, b: Placed) =>
  compare(a.shows_on, b.shows_on) ||
  compare(a.due_time ?? '00:00:00', b.due_time ?? '00:00:00') ||
  compare(a.title.toLowerCase(), b.title.toLowerCase())

/** Every reminder still to do, by the day it shows on. */
export function listReminders(ctx: Context, query: unknown) {
  const today = todayFrom(ctx, query)
  const reading = gather(ctx)
  return ordered(ctx)
    .map((row) => read(ctx, row, reading, today))
    .filter((row) => row.current !== null)
    .sort((a, b) =>
      byPlace(
        { ...a, shows_on: a.current!.shows_on },
        { ...b, shows_on: b.current!.shows_on },
      ),
    )
}

export const getReminder = (ctx: Context, id: string, query: unknown) =>
  readNow(ctx, id, todayFrom(ctx, query))

/** Every date in the window: a done one on its own day, an open one where it shows. */
export function listOccurrences(ctx: Context, query: unknown) {
  const parsed = parse(object({ start: date, end: date, today: optional(date) }), query, 'query')
  const { start, end } = parsed
  if (start > end) return []
  if (daysBetween(start, end) >= MAX_WINDOW_DAYS) {
    throw unprocessable('Choose a window of a year or less.', 'reminders_window_too_long')
  }
  const today = parsed.today ?? ctx.today
  const reading = gather(ctx)

  const rows = ordered(ctx).flatMap((row) => {
    const dones = reading.dones.get(row.id)
    const snoozes = reading.snoozes.get(row.id)
    const days = new Set(snoozes?.keys())
    for (const day of dates(row.due_date, row.recurrence, end)) if (day >= start) days.add(day)
    const reminder = readBase(ctx, row)
    return [...days].flatMap((day) => {
      const done = dones?.get(day)
      const showsOn = done ? day : (snoozes?.get(day) ?? day)
      if (showsOn < start || showsOn > end) return []
      return [
        {
          reminder,
          due_date: day,
          shows_on: showsOn,
          status: done ? ('done' as const) : statusOn(showsOn, today),
          done: done ? readDone(ctx, done, reading) : null,
        },
      ]
    })
  })
  return rows.sort((a, b) =>
    byPlace(
      { shows_on: a.shows_on, due_time: a.reminder.due_time, title: a.reminder.title },
      { shows_on: b.shows_on, due_time: b.reminder.due_time, title: b.reminder.title },
    ),
  )
}

// --- writing ----------------------------------------------------------------

const actionFields = object(
  {
    kind: oneOf('expense', 'income', 'reallocation', 'transfer', 'debt_payment'),
    wallet_id: optional(uuid),
    fund_id: optional(uuid),
    to_wallet_id: optional(uuid),
    to_fund_id: optional(uuid),
    debt_id: optional(uuid),
    auto_allocate: withDefault(bool, false),
  },
  (data, loc) => {
    const { kind } = data
    if (kind === 'income') {
      if (data.auto_allocate === (data.fund_id !== null)) {
        rule(loc, 'Choose an allocation, or auto-allocate — one of the two.')
      }
    } else if (!data.fund_id) rule(loc, 'Choose an allocation.')
    if (kind === 'reallocation') {
      if (!data.to_fund_id) rule(loc, 'Choose the allocation to move it to.')
      if (data.to_fund_id === data.fund_id) rule(loc, 'Choose two different allocations.')
    }
    if (kind === 'transfer') {
      if (!data.wallet_id) rule(loc, 'Choose the wallet to transfer it from.')
      if (!data.to_wallet_id) rule(loc, 'Choose the wallet to transfer it to.')
      if (data.to_wallet_id === data.wallet_id) rule(loc, 'Choose two different wallets.')
    }
    if (kind === 'debt_payment' && !data.debt_id) rule(loc, 'Choose the debt.')

    // Drop what this kind doesn't use, so a stored action says only what it means.
    if (kind !== 'income') data.auto_allocate = false
    if (data.auto_allocate) data.fund_id = null
    if (kind !== 'reallocation') data.to_fund_id = null
    if (kind !== 'transfer') data.to_wallet_id = null
    if (kind !== 'debt_payment') data.debt_id = null
  },
)

const reminderWrite = object({
  title: name,
  due_date: date,
  due_time: optional(time),
  recurrence: withDefault(oneOf('none', 'weekly', 'monthly', 'yearly'), 'none' as const),
  amount: optional(amount),
  notify: withDefault(oneOf('none', 'on_day', 'day_before'), 'on_day' as const),
  note,
  action: optional(actionFields),
})

/** The columns a reminder's body fills in, once every id it names checks out. */
function valuesFrom(ctx: Context, body: unknown, exists: () => void) {
  const { action, ...data } = parse(reminderWrite, body, 'body')
  exists()
  if (action) {
    // Kept only where it says something: a transfer's source, or which
    // wallet's Unallocated.
    const needed =
      action.kind === 'transfer' ||
      [action.fund_id, action.to_fund_id].some(
        (id) => id && (ctx.db.get('funds', id)?.is_unallocated ?? true),
      )
    if (!needed) action.wallet_id = null
    for (const id of [action.wallet_id, action.to_wallet_id]) if (id) activeWallet(ctx, id)
    for (const id of [action.fund_id, action.to_fund_id]) if (id) activeFund(ctx, id)
    if (action.debt_id && !ctx.db.get('debts', action.debt_id)) {
      throw unprocessable("That debt doesn't exist.", 'debt_not_found')
    }
  }
  return {
    ...data,
    note: data.note || null,
    action_kind: action?.kind ?? null,
    wallet_id: action?.wallet_id ?? null,
    fund_id: action?.fund_id ?? null,
    to_wallet_id: action?.to_wallet_id ?? null,
    to_fund_id: action?.to_fund_id ?? null,
    debt_id: action?.debt_id ?? null,
    auto_allocate: action?.auto_allocate ?? false,
  }
}

export function createReminder(ctx: Context, query: unknown, body: unknown) {
  const today = todayFrom(ctx, query)
  const row = ctx.db.insert('reminders', {
    id: ctx.newId(),
    household_id: ctx.householdId,
    created_by_user_id: ctx.user.id,
    ...valuesFrom(ctx, body, () => undefined),
  })
  return readNow(ctx, row.id, today)
}

/** Snoozes on dates the new schedule no longer has go; done dates stay. */
export function updateReminder(ctx: Context, id: string, query: unknown, body: unknown) {
  const today = todayFrom(ctx, query)
  const values = valuesFrom(ctx, body, () => find(ctx, id))
  const row = ctx.db.update('reminders', find(ctx, id), values)
  for (const snooze of ctx.db.all('reminder_snoozes')) {
    if (snooze.reminder_id !== id) continue
    if (!isOccurrence(row.due_date, row.recurrence, snooze.due_date)) {
      ctx.db.delete('reminder_snoozes', snooze)
    }
  }
  return readNow(ctx, id, today)
}

/** Entries it recorded were real money and stay in the activity. */
export function deleteReminder(ctx: Context, id: string): void {
  const row = find(ctx, id)
  for (const table of ['reminder_dones', 'reminder_snoozes'] as const) {
    for (const child of ctx.db.all(table)) {
      if (child.reminder_id === id) ctx.db.delete(table, child)
    }
  }
  ctx.db.delete('reminders', row)
}

function requireDate(row: ReminderRow, day: string): void {
  if (!isOccurrence(row.due_date, row.recurrence, day)) {
    throw unprocessable("That isn't one of this reminder's dates.", 'not_a_reminder_date')
  }
}

const doneOf = (ctx: Context, id: string, day: string): ReminderDoneRow | undefined =>
  ctx.db.all('reminder_dones').find((done) => done.reminder_id === id && done.due_date === day)

const stands = (ctx: Context, done: ReminderDoneRow | undefined): boolean =>
  Boolean(done && (!done.group_id || standingGroups(ctx, [done.group_id]).size))

const ACTIONS: Record<string, Check<Record<string, unknown>>> = {
  expense: object(expenseFields),
  income: object(incomeFields),
  reallocation: object(reallocationFields),
  transfer: object(transferFields),
  debt_payment: object({ ...debtPaymentFields, debt_id: uuid }),
}
const actionKind = oneOf('expense', 'income', 'reallocation', 'transfer', 'debt_payment')

/** The ledger body to record, whose fields depend on its kind. */
const doneAction: Check<Record<string, unknown> & { kind: ReminderRow['action_kind'] }> = (
  value,
  loc,
) => {
  const { kind } = object({ kind: actionKind })(value, loc)
  return { ...ACTIONS[kind](value, loc), kind }
}

/** Record what the reminder is for; the entry's group ties it to the done date. */
function recordAction(ctx: Context, action: Record<string, unknown>, title: string): string {
  const data = { ...action, note: action.note || title }
  switch (action.kind) {
    case 'expense':
      return recordExpense(ctx, parse(object(expenseFields), data, 'body'))[0].group_id
    case 'income':
      return recordIncome(ctx, parse(incomeCreate, data, 'body'))[0].group_id
    case 'reallocation':
      return reallocate(ctx, parse(reallocationCreate, data, 'body'))[0].group_id
    case 'transfer':
      return transfer(ctx, parse(transferCreate, data, 'body'))[0].group_id
    default: {
      const payment = parse(object({ ...debtPaymentFields, debt_id: uuid }), data, 'body')
      return payDebt(ctx, payment.debt_id, payment).groupId
    }
  }
}

export function markDone(ctx: Context, id: string, query: unknown, body: unknown) {
  const today = todayFrom(ctx, query)
  const data = parse(object({ due_date: date, action: optional(doneAction) }), body, 'body')
  // The whole-body rules too, before the reminder is looked at.
  if (data.action?.kind === 'income') parse(incomeCreate, data.action, 'body')
  if (data.action?.kind === 'reallocation') parse(reallocationCreate, data.action, 'body')
  if (data.action?.kind === 'transfer') parse(transferCreate, data.action, 'body')

  const row = find(ctx, id)
  requireDate(row, data.due_date)
  const existing = doneOf(ctx, id, data.due_date)
  if (stands(ctx, existing)) throw conflict("That's already done.", 'reminder_already_done')
  if (data.action && row.action_kind !== data.action.kind) {
    throw unprocessable("That isn't what this reminder records.", 'reminder_action_mismatch')
  }

  const values = {
    group_id: data.action ? recordAction(ctx, data.action, row.title) : null,
    done_by_user_id: ctx.user.id,
    done_at: ctx.now,
  }
  // A row left behind by a deleted entry is used again.
  if (existing) ctx.db.update('reminder_dones', existing, values)
  else {
    ctx.db.insert('reminder_dones', {
      id: ctx.newId(),
      reminder_id: id,
      due_date: data.due_date,
      ...values,
    })
  }
  return readNow(ctx, id, today)
}

export function undoDone(ctx: Context, id: string, day: string): void {
  find(ctx, id)
  const done = doneOf(ctx, id, day)
  if (!done) throw notFound("That date isn't done.", 'reminder_done_not_found')
  ctx.db.delete('reminder_dones', done)
}

/** Move one date to another day; only that date moves. */
export function snooze(ctx: Context, id: string, body: unknown) {
  const data = parse(object({ due_date: date, until: date, today: date }), body, 'body')
  const row = find(ctx, id)
  requireDate(row, data.due_date)
  if (data.until < data.today) {
    throw unprocessable('Snooze it to today or later.', 'snooze_in_past')
  }
  if (stands(ctx, doneOf(ctx, id, data.due_date))) {
    throw conflict("That's already done.", 'reminder_already_done')
  }
  const existing: ReminderSnoozeRow | undefined = ctx.db
    .all('reminder_snoozes')
    .find((snoozed) => snoozed.reminder_id === id && snoozed.due_date === data.due_date)
  if (existing) ctx.db.update('reminder_snoozes', existing, { until: data.until })
  else {
    ctx.db.insert('reminder_snoozes', {
      id: ctx.newId(),
      reminder_id: id,
      due_date: data.due_date,
      until: data.until,
    })
  }
  return readNow(ctx, id, data.today)
}
