/**
 * The ledger: the one way money moves.
 *
 * Two functions change a balance and nothing else does — `postEntry` adds an
 * entry, `amend` rewrites an action's entries in place (with no new legs,
 * deletes them). Each moves the entry and the wallet+fund balance together, so
 * a balance always equals the sum of its entries.
 */
import { splitByRules, splitByWeight } from './allocations.ts'
import type { Context } from './context.ts'
import { daysBetween, eachDay, isDate } from './dates.ts'
import { conflict, notFound, unprocessable } from './errors.ts'
import { abs, cents, compare, dec, max, pretty, sum } from './money.ts'
import type { FundRow, TransactionRow, TransactionType, WalletRow } from './tables.ts'
import {
  amount,
  bool,
  type Check,
  date,
  int,
  note,
  object,
  oneOf,
  optional,
  parse,
  rawText,
  rule,
  uuid,
  withDefault,
} from './validate.ts'

/** One leg of an action as it should read. */
type Leg = { type: TransactionType; walletId: string; fundId: string; cents: bigint }

const legOf = (row: TransactionRow): Leg => ({
  type: row.type,
  walletId: row.wallet_id,
  fundId: row.fund_id!,
  cents: cents(row.amount),
})

const pairOf = (walletId: string, fundId: string) => `${walletId}/${fundId}`

function netByPair(legs: Leg[]): Map<string, bigint> {
  const totals = new Map<string, bigint>()
  for (const leg of legs) {
    const pair = pairOf(leg.walletId, leg.fundId)
    totals.set(pair, (totals.get(pair) ?? 0n) + leg.cents)
  }
  return totals
}

export function balanceOf(ctx: Context, pair: string): bigint {
  const row = ctx.db.get('wallet_fund_balances', pair)
  return row ? cents(row.balance) : 0n
}

/**
 * Move a wallet+fund balance. Only an EXPENSE may take it below zero — that is
 * how an allocation comes to be borrowed against. Callers check first, to say
 * what is available; this is the backstop.
 */
function moveBalance(ctx: Context, pair: string, delta: bigint, mayOverdraw: boolean): void {
  const balance = balanceOf(ctx, pair) + delta
  if (delta < 0n && balance < 0n && !mayOverdraw) {
    throw conflict(
      'That wallet no longer has enough in this allocation. Refresh and try again.',
      'insufficient_funds',
    )
  }
  const row = ctx.db.get('wallet_fund_balances', pair)
  if (row) {
    ctx.db.update('wallet_fund_balances', row, { balance: dec(balance) })
  } else {
    const [wallet_id, fund_id] = pair.split('/')
    ctx.db.insert('wallet_fund_balances', { wallet_id, fund_id, balance: dec(balance) })
  }
}

/** Record one signed change to a wallet+fund balance. */
export function postEntry(
  ctx: Context,
  leg: Leg,
  {
    groupId,
    on,
    note,
    mayOverdraw = leg.type === 'expense',
  }: { groupId: string; on: string | null; note: string | null; mayOverdraw?: boolean },
): TransactionRow {
  moveBalance(ctx, pairOf(leg.walletId, leg.fundId), leg.cents, mayOverdraw)
  return ctx.db.insert('transactions', {
    id: ctx.newId(),
    wallet_id: leg.walletId,
    fund_id: leg.fundId,
    type: leg.type,
    amount: dec(leg.cents),
    date: on ?? ctx.today,
    note,
    group_id: groupId,
    reverses_group_id: null,
    created_by_user_id: ctx.user.id,
  })
}

/**
 * Rewrite an action's legs as `after`. Each pair moves by the NET difference,
 * once: undoing the old legs first could dip below zero on the way to a
 * result that is fine. Rows are reused in order, so an ordinary edit keeps
 * every id.
 */
function amend(
  ctx: Context,
  rows: TransactionRow[],
  after: Leg[],
  { on, note, mayOverdraw = false }: { on: string | null; note: string | null; mayOverdraw?: boolean },
): TransactionRow[] {
  const before = rows.map(legOf)
  checkChanges(ctx, before, after, mayOverdraw)

  const old = netByPair(before)
  const next = netByPair(after)
  for (const pair of new Set([...old.keys(), ...next.keys()])) {
    const delta = (next.get(pair) ?? 0n) - (old.get(pair) ?? 0n)
    if (delta !== 0n) moveBalance(ctx, pair, delta, mayOverdraw)
  }

  const [first] = rows
  for (const extra of rows.slice(after.length)) ctx.db.delete('transactions', extra)
  return after.map((leg, index) => {
    const values = {
      type: leg.type,
      wallet_id: leg.walletId,
      fund_id: leg.fundId,
      amount: dec(leg.cents),
      // A date left out of an edit keeps the one the action had.
      date: on ?? first.date,
      note,
    }
    return index < rows.length
      ? ctx.db.update('transactions', rows[index], values)
      : ctx.db.insert('transactions', {
          id: ctx.newId(),
          ...values,
          group_id: first.group_id,
          reverses_group_id: null,
          // A leg a re-split adds is still the original author's entry, made then.
          created_by_user_id: first.created_by_user_id,
          created_at: first.created_at,
        })
  })
}

// --- checks -----------------------------------------------------------------

export function ownWallet(ctx: Context, id: string): WalletRow {
  const wallet = ctx.db.get('wallets', id)
  if (!wallet) throw unprocessable("That wallet doesn't exist.", 'wallet_not_found')
  return wallet
}

export function ownFund(ctx: Context, id: string): FundRow {
  const fund = ctx.db.get('funds', id)
  if (!fund) throw unprocessable("That allocation doesn't exist.", 'fund_not_found')
  return fund
}

function requireActive(row: WalletRow | FundRow, code: 'wallet_archived' | 'fund_archived'): void {
  if (row.archived_at) {
    throw unprocessable(`${row.name} is archived. Restore it to use it.`, code)
  }
}

export function activeWallet(ctx: Context, id: string): WalletRow {
  const wallet = ownWallet(ctx, id)
  requireActive(wallet, 'wallet_archived')
  return wallet
}

export function activeFund(ctx: Context, id: string): FundRow {
  const fund = ownFund(ctx, id)
  requireActive(fund, 'fund_archived')
  return fund
}

/**
 * The wallet an entry for `fund` goes in. An allocation lives in one wallet, so
 * it answers by itself and a wallet sent along is ignored; only Unallocated,
 * which can sit anywhere, needs one.
 *
 * When editing, `before` is the action as it stands: an allocation it already
 * uses keeps the wallet that entry was made in. The money really moved there,
 * even if the allocation has changed wallet since.
 */
function walletFor(
  ctx: Context,
  fund: FundRow,
  given: string | null,
  before: TransactionRow[] = [],
): WalletRow {
  const kept = before.find((row) => row.fund_id === fund.id)?.wallet_id
  const id = fund.is_unallocated ? (given ?? kept) : (kept ?? fund.wallet_id)
  if (id) return before.length ? ownWallet(ctx, id) : activeWallet(ctx, id)
  if (fund.is_unallocated) {
    throw unprocessable(`Choose which wallet's ${fund.name} money.`, 'wallet_required')
  }
  throw unprocessable(`Choose a wallet for ${fund.name} first.`, 'fund_without_wallet')
}

/**
 * Bring all of an allocation's money into `target`: one transfer per wallet
 * holding any. A wallet where it is below zero is paid back from `target`, so
 * the allocation's total never changes — which is also why this may overdraw.
 */
export function gather(ctx: Context, fund: FundRow, target: WalletRow): void {
  const elsewhere = ctx.db
    .all('wallet_fund_balances')
    .filter((row) => row.fund_id === fund.id && row.wallet_id !== target.id)
    .map((row) => ({ walletId: row.wallet_id, held: cents(row.balance) }))
    .filter(({ held }) => held !== 0n)
    .sort((a, b) => compare(b.held, a.held) || compare(a.walletId, b.walletId))
  for (const { walletId, held } of elsewhere) {
    activeWallet(ctx, walletId)
    const legs =
      held > 0n
        ? transferLegs(walletId, target.id, fund.id, held)
        : transferLegs(target.id, walletId, fund.id, -held)
    const groupId = ctx.newId()
    const note = `${fund.name} now in ${target.name}`
    for (const leg of legs) postEntry(ctx, leg, { groupId, on: null, note, mayOverdraw: true })
  }
}

/** Money that isn't there can't be MOVED; only spending it may overdraw. */
function ensureAvailable(ctx: Context, wallet: WalletRow, fund: FundRow, needed: bigint): void {
  const available = max(balanceOf(ctx, pairOf(wallet.id, fund.id)), 0n)
  if (needed > available) {
    throw conflict(
      `${wallet.name} only has ${pretty(available)} in ${fund.name}.`,
      'insufficient_funds',
      { available: dec(available) },
    )
  }
}

/**
 * Refuse an edit or a delete the balances can't cover, or that would move
 * money into or out of something archived. Only pairs whose balance really
 * changes are looked at: fixing the note of an old expense is always fine.
 */
function checkChanges(ctx: Context, before: Leg[], after: Leg[], mayOverdraw: boolean): void {
  const old = netByPair(before)
  const next = netByPair(after)
  for (const pair of new Set([...old.keys(), ...next.keys()])) {
    const was = old.get(pair) ?? 0n
    const willBe = next.get(pair) ?? 0n
    const delta = willBe - was
    if (delta === 0n) continue

    const [walletId, fundId] = pair.split('/')
    const wallet = activeWallet(ctx, walletId)
    const fund = activeFund(ctx, fundId)
    if (delta > 0n || mayOverdraw) continue

    const balance = balanceOf(ctx, pair)
    if (balance + delta >= 0n) continue
    // What the pair would hold had this action never happened: exactly what
    // it can take, when it now takes money out.
    const without = balance - was
    if (willBe < 0n && without >= 0n) {
      throw conflict(
        `${wallet.name} only has ${pretty(without)} in ${fund.name}.`,
        'insufficient_funds',
        { available: dec(without) },
      )
    }
    const left = max(balance, 0n)
    throw conflict(
      `Some of this money has already left ${fund.name} in ${wallet.name} — ` +
        `only ${pretty(left)} is still there.`,
      'insufficient_funds',
      { available: dec(left) },
    )
  }
}

// --- reads ------------------------------------------------------------------

/** The activity order: newest day, newest recorded, money out first, largest first. */
export function byActivity(a: TransactionRow, b: TransactionRow): number {
  return compareKeys(sortKey(b), sortKey(a))
}

type SortKey = [string, string, number, bigint, string]

function sortKey(row: TransactionRow): SortKey {
  const value = cents(row.amount)
  return [row.date, row.created_at, value < 0n ? 1 : 0, abs(value), row.id]
}

function compareKeys(a: SortKey, b: SortKey): number {
  for (let i = 0; i < a.length; i++) {
    const order = compare(a[i] as string, b[i] as string)
    if (order) return order
  }
  return 0
}

function legsOf(ctx: Context, groupId: string): TransactionRow[] {
  return ctx.db
    .all('transactions')
    .filter((row) => row.group_id === groupId)
    .sort(byActivity)
}

/** `original group → the group that reversed it`: the old kind of delete. */
export function reversals(ctx: Context): Map<string, string> {
  const map = new Map<string, string>()
  for (const row of ctx.db.all('transactions')) {
    if (row.reverses_group_id) map.set(row.reverses_group_id, row.group_id)
  }
  return map
}

/** Every action that still stands (not deleted, not reversed), by group. */
export function standingGroups(ctx: Context, groupIds: Iterable<string>) {
  const wanted = new Set(groupIds)
  const groups = new Map<string, TransactionRow[]>()
  if (!wanted.size) return groups
  const reversed = reversals(ctx)
  for (const row of ctx.db.all('transactions')) {
    if (!wanted.has(row.group_id) || reversed.has(row.group_id)) continue
    const legs = groups.get(row.group_id)
    if (legs) legs.push(row)
    else groups.set(row.group_id, [row])
  }
  return groups
}

export type TransactionRead = ReturnType<typeof readMany>[number]

function readMany(ctx: Context, rows: TransactionRow[]) {
  const reversedBy = reversals(ctx)
  const typeOf = new Map<string, TransactionType>()
  if (rows.some((row) => row.reverses_group_id)) {
    for (const row of ctx.db.all('transactions')) typeOf.set(row.group_id, row.type)
  }
  return rows.map((row) => ({
    id: row.id,
    group_id: row.group_id,
    type: row.type,
    amount: row.amount,
    date: row.date,
    note: row.note,
    wallet_id: row.wallet_id,
    wallet_name: ctx.db.get('wallets', row.wallet_id)!.name,
    fund_id: row.fund_id,
    fund_name: row.fund_id ? (ctx.db.get('funds', row.fund_id)?.name ?? null) : null,
    created_at: row.created_at,
    reversed_by_group_id: reversedBy.get(row.group_id) ?? null,
    reverses_group_id: row.reverses_group_id,
    reverses_type: row.reverses_group_id ? (typeOf.get(row.reverses_group_id) ?? null) : null,
    created_by_id: row.created_by_user_id,
    created_by_name: firstName(ctx, row.created_by_user_id),
  }))
}

export function firstName(ctx: Context, userId: string | null): string | null {
  return userId ? (ctx.db.get('users', userId)?.first_name ?? null) : null
}

function encodeCursor(row: TransactionRow): string {
  const [day, createdAt, outFirst, magnitude, id] = sortKey(row)
  return btoa(JSON.stringify([day, createdAt, outFirst, String(magnitude), id]))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
}

function decodeCursor(cursor: string): SortKey {
  try {
    const key = JSON.parse(atob(cursor.replaceAll('-', '+').replaceAll('_', '/'))) as unknown[]
    const [day, createdAt, outFirst, magnitude, id] = key
    if (
      key.length !== 5 ||
      !isDate(String(day)) ||
      typeof createdAt !== 'string' ||
      Number.isNaN(Date.parse(createdAt)) ||
      (outFirst !== 0 && outFirst !== 1)
    ) {
      throw new Error('not a cursor')
    }
    return [String(day), createdAt, outFirst, BigInt(magnitude as string), String(id)]
  } catch {
    throw unprocessable('That page link is invalid. Start again from the top.', 'invalid_cursor')
  }
}

const NOTE_TYPES = {
  income: ['income', 'income_auto_split'],
  expense: ['expense'],
  reallocation: ['reallocation'],
  transfer: ['transfer'],
  adjustment: ['manual_adjustment'],
} satisfies Record<string, TransactionType[]>

const noteAction = oneOf('income', 'expense', 'reallocation', 'transfer', 'adjustment')
const typesOf = (action: keyof typeof NOTE_TYPES): TransactionType[] => NOTE_TYPES[action]

const listQuery = object({
  limit: withDefault(int({ min: 1, max: 100 }), 20),
  cursor: optional(rawText(500)),
  wallet_id: optional(uuid),
  fund_id: optional(uuid),
  q: optional(rawText(100)),
  type: optional(noteAction),
  exclude_type: optional(noteAction),
  start: optional(date),
  end: optional(date),
})

/** One page of the activity, a keyset cursor marking where it left off. */
export function listTransactions(ctx: Context, query: unknown) {
  const filter = parse(listQuery, query, 'query')
  const after = filter.cursor ? decodeCursor(filter.cursor) : null
  const text = filter.q?.trim().toLowerCase()
  const only = filter.type && typesOf(filter.type)
  const without = filter.exclude_type && typesOf(filter.exclude_type)

  const rows = ctx.db
    .all('transactions')
    .filter(
      (row) =>
        (!filter.wallet_id || row.wallet_id === filter.wallet_id) &&
        (!filter.fund_id || row.fund_id === filter.fund_id) &&
        (!text || row.note?.toLowerCase().includes(text)) &&
        (!only || only.includes(row.type)) &&
        (!without || !without.includes(row.type)) &&
        (!filter.start || row.date >= filter.start) &&
        (!filter.end || row.date <= filter.end) &&
        (!after || compareKeys(sortKey(row), after) < 0),
    )
    .sort(byActivity)
  const page = rows.slice(0, filter.limit)
  return {
    items: readMany(ctx, page),
    next_cursor: rows.length > filter.limit ? encodeCursor(page.at(-1)!) : null,
  }
}

const noteKey = (value: string | null) => (value ?? '').trim().toLowerCase()

const newestFirst = (a: TransactionRow, b: TransactionRow) =>
  compare(b.date, a.date) || compare(b.created_at, a.created_at) || compare(b.id, a.id)

/** Entries by note, ignoring case; each group newest first. */
function groupByNote(rows: TransactionRow[]) {
  const groups = new Map<string, TransactionRow[]>()
  for (const row of [...rows].sort(newestFirst)) {
    const key = noteKey(row.note)
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  return groups
}

const actionsIn = (rows: { group_id: string }[]) => new Set(rows.map((row) => row.group_id)).size

/** Notes already used on this kind of action: most used first, then newest. */
export function listNotes(ctx: Context, query: unknown): string[] {
  const { action, limit } = parse(
    object({ action: noteAction, limit: withDefault(int({ min: 1, max: 500 }), 200) }),
    query,
    'query',
  )
  const types = typesOf(action)
  const rows = ctx.db
    .all('transactions')
    .filter((row) => types.includes(row.type) && noteKey(row.note))
  return [...groupByNote(rows).values()]
    .map((group) => ({
      note: group[0].note!,
      uses: actionsIn(group),
      date: group[0].date,
      created: group.reduce((last, row) => (row.created_at > last ? row.created_at : last), ''),
    }))
    .sort((a, b) => b.uses - a.uses || compare(b.date, a.date) || compare(b.created, a.created))
    .slice(0, limit)
    .map((entry) => entry.note)
}

// --- analytics --------------------------------------------------------------

const WINDOW_DAYS = 366
const LARGEST = 5
const kindQuery = {
  kind: withDefault(oneOf('expense', 'income'), 'expense' as const),
  start: date,
  end: date,
}

function checkWindow(start: string, end: string): void {
  if (end < start) {
    throw unprocessable('The end date is before the start date.', 'analytics_window_invalid')
  }
  if (daysBetween(start, end) + 1 > WINDOW_DAYS) {
    throw unprocessable(
      `Pick a range of at most ${WINDOW_DAYS} days.`,
      'analytics_window_too_long',
    )
  }
}

/** Entries of a kind that count: what a legacy reversal undid never moved. */
function entriesOfKind(ctx: Context, kind: 'expense' | 'income'): TransactionRow[] {
  const types = typesOf(kind)
  const reversed = reversals(ctx)
  return ctx.db
    .all('transactions')
    .filter((row) => types.includes(row.type) && !reversed.has(row.group_id))
}

const size = (row: { amount: string }) => abs(cents(row.amount))

function perDay(rows: { date: string; amount: string }[], start: string, end: string) {
  const totals = new Map<string, bigint>()
  for (const row of rows) totals.set(row.date, (totals.get(row.date) ?? 0n) + size(row))
  return eachDay(start, end).map((day) => ({ date: day, total: dec(totals.get(day) ?? 0n) }))
}

/** The window's expenses or income grouped by note, biggest first. */
export function totalsByNote(ctx: Context, query: unknown) {
  const { kind, start, end } = parse(object(kindQuery), query, 'query')
  checkWindow(start, end)
  const rows = entriesOfKind(ctx, kind).filter((row) => row.date >= start && row.date <= end)
  const notes = [...groupByNote(rows)]
    .map(([key, group]) => ({
      key,
      note: key ? group[0].note : null,
      total: abs(sum(group.map((row) => cents(row.amount)))),
      count: actionsIn(group),
    }))
    .sort((a, b) => compare(b.total, a.total) || compare(a.key, b.key))
  return {
    kind,
    start,
    end,
    total: dec(sum(notes.map((entry) => entry.total))),
    count: notes.reduce((total, entry) => total + entry.count, 0),
    notes: notes.map(({ note, total, count }) => ({ note, total: dec(total), count })),
  }
}

/** One note's expenses or income: every day of the window, and the entries. */
export function noteByDay(ctx: Context, query: unknown) {
  const parsed = parse(object({ ...kindQuery, note: optional(rawText(500)) }), query, 'query')
  const { kind, start, end } = parsed
  checkWindow(start, end)
  const wanted = parsed.note?.trim() || null
  const entries = entriesOfKind(ctx, kind)
    .filter(
      (row) => row.date >= start && row.date <= end && noteKey(row.note) === noteKey(wanted),
    )
    .sort(byActivity)
  return {
    kind,
    // Spelled the way it was last typed, like the groups.
    note: entries.length ? entries[0].note : wanted,
    start,
    end,
    total: dec(sum(entries.map(size))),
    count: actionsIn(entries),
    days: perDay(entries, start, end),
    entries: readMany(ctx, entries),
  }
}

function sources(reads: TransactionRead[], key: 'fund' | 'wallet') {
  const groups = new Map<string, { name: string; total: bigint; actions: Set<string> }>()
  for (const read of reads) {
    const id = read[`${key}_id`]
    if (!id) continue
    const group = groups.get(id) ?? { name: read[`${key}_name`] ?? '', total: 0n, actions: new Set() }
    group.total += size(read)
    group.actions.add(read.group_id)
    groups.set(id, group)
  }
  return [...groups]
    .sort(
      ([, a], [, b]) =>
        compare(b.total, a.total) || compare(a.name.toLowerCase(), b.name.toLowerCase()),
    )
    .map(([id, group]) => ({
      id,
      name: group.name,
      total: dec(group.total),
      count: group.actions.size,
    }))
}

/** A period's expenses or income at a glance. */
export function summary(ctx: Context, query: unknown) {
  const { kind, start, end } = parse(object(kindQuery), query, 'query')
  checkWindow(start, end)
  const all = entriesOfKind(ctx, kind)
  const reads = readMany(
    ctx,
    all.filter((row) => row.date >= start && row.date <= end).sort(byActivity),
  )
  return {
    kind,
    start,
    end,
    total: dec(sum(reads.map(size))),
    count: actionsIn(reads),
    days: perDay(reads, start, end),
    by_fund: sources(reads, 'fund'),
    by_wallet: sources(reads, 'wallet'),
    largest: [...reads].sort((a, b) => compare(size(b), size(a))).slice(0, LARGEST),
    last_before: all.reduce<string | null>(
      (last, row) => (row.date < start && (!last || row.date > last) ? row.date : last),
      null,
    ),
  }
}

// --- for the export ---------------------------------------------------------

/** Every entry up to `end`, oldest first; an action's legs as the activity reads them. */
export function exportEntries(ctx: Context, start: string | null, end: string) {
  const rows = ctx.db
    .all('transactions')
    .filter((row) => row.date <= end && (!start || row.date >= start))
    .sort((a, b) => {
      const [dayA, madeA, outA, sizeA, idA] = sortKey(a)
      const [dayB, madeB, outB, sizeB, idB] = sortKey(b)
      return (
        compare(dayA, dayB) ||
        compare(madeA, madeB) ||
        compare(outB, outA) ||
        compare(sizeB, sizeA) ||
        compare(idA, idB)
      )
    })
  return readMany(ctx, rows)
}

/** What every wallet+fund pair held at the end of `day`; empty pairs left out. */
export function balancesOn(ctx: Context, day: string) {
  const totals = new Map<string, bigint>()
  for (const row of ctx.db.all('transactions')) {
    if (row.date > day) continue
    const pair = pairOf(row.wallet_id, row.fund_id ?? '')
    totals.set(pair, (totals.get(pair) ?? 0n) + cents(row.amount))
  }
  return [...totals]
    .filter(([, total]) => total !== 0n)
    .map(([pair, total]) => {
      const [walletId, fundId] = pair.split('/')
      return {
        wallet: ctx.db.get('wallets', walletId)!.name,
        fund: ctx.db.get('funds', fundId)?.name ?? null,
        balance: dec(total),
      }
    })
    .sort(
      (a, b) =>
        compare(a.wallet.toLowerCase(), b.wallet.toLowerCase()) ||
        compare((a.fund ?? '').toLowerCase(), (b.fund ?? '').toLowerCase()),
    )
}

export function getAction(ctx: Context, groupId: string) {
  const legs = legsOf(ctx, groupId)
  if (!legs.length) throw notFound("That entry doesn't exist.", 'transaction_not_found')
  return readMany(ctx, legs)
}

// --- actions ----------------------------------------------------------------

const entry = { amount, date: optional(date), note }

// `wallet_id` says which wallet's Unallocated; any other allocation has its own.
export const incomeFields = {
  ...entry,
  wallet_id: optional(uuid),
  fund_id: optional(uuid),
  auto_allocate: withDefault(bool, false),
}
export const expenseFields = { ...entry, wallet_id: optional(uuid), fund_id: uuid }
export const reallocationFields = {
  ...entry,
  wallet_id: optional(uuid),
  from_fund_id: uuid,
  to_fund_id: uuid,
}
export const transferFields = {
  ...entry,
  from_wallet_id: uuid,
  to_wallet_id: uuid,
  fund_id: uuid,
}

export const incomeCreate = object(incomeFields, (data, loc) => {
  if (data.auto_allocate === (data.fund_id !== null)) {
    rule(loc, 'Choose an allocation, or auto-allocate — one of the two.')
  }
})
export const expenseCreate = object(expenseFields)
export const reallocationCreate = object(reallocationFields, (data, loc) => {
  if (data.from_fund_id === data.to_fund_id) rule(loc, 'Choose two different allocations.')
})
export const transferCreate = object(transferFields, (data, loc) => {
  if (data.from_wallet_id === data.to_wallet_id) rule(loc, 'Choose two different wallets.')
})

type Input<C> = C extends Check<infer T> ? T : never
export type IncomeInput = Input<typeof incomeCreate>
export type ExpenseInput = Input<typeof expenseCreate>
export type ReallocationInput = Input<typeof reallocationCreate>
export type TransferInput = Input<typeof transferCreate>

function record(ctx: Context, data: { date: string | null; note: string | null }, legs: Leg[]) {
  const groupId = ctx.newId()
  const rows = legs.map((leg) =>
    postEntry(ctx, leg, { groupId, on: data.date, note: data.note || null }),
  )
  return readMany(ctx, rows)
}

/** A share that rounds to nothing gets no leg: a zero entry changes nothing. */
const splitLegs = (
  ctx: Context,
  shares: { fundId: string; cents: bigint }[],
  before: TransactionRow[] = [],
): Leg[] =>
  shares
    .filter((share) => share.cents > 0n)
    .map((share) => ({
      type: 'income_auto_split',
      walletId: walletFor(ctx, ownFund(ctx, share.fundId), null, before).id,
      ...share,
    }))

/** Each share of a split goes straight into its own allocation's wallet. */
export function recordIncome(ctx: Context, data: IncomeInput) {
  if (data.fund_id) {
    const fund = activeFund(ctx, data.fund_id)
    const wallet = walletFor(ctx, fund, data.wallet_id)
    return record(ctx, data, [
      { type: 'income', walletId: wallet.id, fundId: fund.id, cents: cents(data.amount) },
    ])
  }
  return record(ctx, data, splitLegs(ctx, splitByRules(ctx, cents(data.amount))))
}

/** Never refused for lack of money: it borrows against the allocation instead. */
export function recordExpense(ctx: Context, data: ExpenseInput) {
  const fund = activeFund(ctx, data.fund_id)
  const wallet = walletFor(ctx, fund, data.wallet_id)
  return record(ctx, data, [
    { type: 'expense', walletId: wallet.id, fundId: fund.id, cents: -cents(data.amount) },
  ])
}

type Place = { wallet: WalletRow; fund: FundRow }
const moveLegs = (from: Place, to: Place, value: bigint): Leg[] => [
  { type: 'reallocation', walletId: from.wallet.id, fundId: from.fund.id, cents: -value },
  { type: 'reallocation', walletId: to.wallet.id, fundId: to.fund.id, cents: value },
]

/**
 * Both ends of a move, each in its allocation's own wallet. Money given back to
 * Unallocated stays in the wallet it was in, unless another is named.
 */
function moveEnds(ctx: Context, data: ReallocationInput, source: FundRow, target: FundRow, before: TransactionRow[] = []) {
  const from = { fund: source, wallet: walletFor(ctx, source, data.wallet_id, before) }
  const to = {
    fund: target,
    wallet: walletFor(ctx, target, data.wallet_id ?? from.wallet.id, before),
  }
  return { from, to }
}

export function reallocate(ctx: Context, data: ReallocationInput) {
  const source = activeFund(ctx, data.from_fund_id)
  const target = activeFund(ctx, data.to_fund_id)
  const { from, to } = moveEnds(ctx, data, source, target)
  ensureAvailable(ctx, from.wallet, source, cents(data.amount))
  return record(ctx, data, moveLegs(from, to, cents(data.amount)))
}

const transferLegs = (from: string, to: string, fundId: string, value: bigint): Leg[] => [
  { type: 'transfer', walletId: from, fundId, cents: -value },
  { type: 'transfer', walletId: to, fundId, cents: value },
]

/** Only Unallocated moves between wallets; an allocation changes wallet as a whole. */
export function transfer(ctx: Context, data: TransferInput) {
  const source = activeWallet(ctx, data.from_wallet_id)
  const target = activeWallet(ctx, data.to_wallet_id)
  const fund = activeFund(ctx, data.fund_id)
  if (!fund.is_unallocated) {
    throw conflict(
      `${fund.name} stays in one wallet. Change its wallet on its own page instead.`,
      'fund_has_one_wallet',
    )
  }
  ensureAvailable(ctx, source, fund, cents(data.amount))
  return record(ctx, data, transferLegs(source.id, target.id, fund.id, cents(data.amount)))
}

// --- edits and deletes ------------------------------------------------------

/**
 * One action's legs, for changing. A legacy reversal can't be edited (only
 * deleted), and what one points at can't be changed until it is gone.
 */
function changeable(ctx: Context, groupId: string, { editing = true } = {}): TransactionRow[] {
  const legs = legsOf(ctx, groupId)
  if (!legs.length) throw notFound("That entry doesn't exist.", 'transaction_not_found')
  if (editing && legs[0].type === 'reversal') {
    throw conflict(
      "A reversal can't be edited — it only undoes another entry.",
      'transaction_is_reversal',
    )
  }
  if (reversals(ctx).has(groupId)) {
    throw conflict(
      'Another entry reverses this one. Delete that reversal first.',
      'transaction_reversed',
    )
  }
  return legs
}

/** The kind of an action never changes; only what it touches, how much and when. */
function editable(ctx: Context, groupId: string, types: TransactionType[], noun: string) {
  const legs = changeable(ctx, groupId)
  if (!types.includes(legs[0].type)) {
    throw conflict(`That entry isn't ${noun}.`, 'wrong_transaction_type', { type: legs[0].type })
  }
  return legs
}

/** A real delete: every leg gone and the balances back. No trace. */
export function deleteAction(ctx: Context, groupId: string): void {
  const legs = changeable(ctx, groupId, { editing: false })
  amend(ctx, legs, [], { on: null, note: null })
}

export function editIncome(ctx: Context, groupId: string, body: unknown) {
  const data = parse(incomeCreate, body, 'body')
  const legs = editable(ctx, groupId, ['income', 'income_auto_split'], 'an income')
  const value = cents(data.amount)

  let after: Leg[]
  if (data.fund_id) {
    const fund = ownFund(ctx, data.fund_id)
    const wallet = walletFor(ctx, fund, data.wallet_id, legs)
    after = [{ type: 'income', walletId: wallet.id, fundId: fund.id, cents: value }]
  } else if (legs[0].type === 'income_auto_split') {
    // Its OWN old proportions, whatever the income split says today.
    const weights = legs.map(legOf).map((leg) => ({ fundId: leg.fundId, weight: leg.cents }))
    after = splitLegs(ctx, splitByWeight(value, weights), legs)
  } else {
    after = splitLegs(ctx, splitByRules(ctx, value), legs)
  }
  return readMany(ctx, amend(ctx, legs, after, { on: data.date, note: data.note || null }))
}

export function editExpense(ctx: Context, groupId: string, body: unknown) {
  const data = parse(expenseCreate, body, 'body')
  const legs = editable(ctx, groupId, ['expense'], 'an expense')
  const fund = ownFund(ctx, data.fund_id)
  const wallet = walletFor(ctx, fund, data.wallet_id, legs)
  const after: Leg[] = [
    { type: 'expense', walletId: wallet.id, fundId: fund.id, cents: -cents(data.amount) },
  ]
  return readMany(
    ctx,
    amend(ctx, legs, after, { on: data.date, note: data.note || null, mayOverdraw: true }),
  )
}

export function editReallocation(ctx: Context, groupId: string, body: unknown) {
  const data = parse(reallocationCreate, body, 'body')
  const legs = editable(ctx, groupId, ['reallocation'], 'a move between funds')
  const source = ownFund(ctx, data.from_fund_id)
  const target = ownFund(ctx, data.to_fund_id)
  const { from, to } = moveEnds(ctx, data, source, target, legs)
  const after = moveLegs(from, to, cents(data.amount))
  return readMany(ctx, amend(ctx, legs, after, { on: data.date, note: data.note || null }))
}

export function editTransfer(ctx: Context, groupId: string, body: unknown) {
  const data = parse(transferCreate, body, 'body')
  const legs = editable(ctx, groupId, ['transfer'], 'a transfer')
  const source = ownWallet(ctx, data.from_wallet_id)
  const target = ownWallet(ctx, data.to_wallet_id)
  const fund = ownFund(ctx, data.fund_id)
  const after = transferLegs(source.id, target.id, fund.id, cents(data.amount))
  return readMany(ctx, amend(ctx, legs, after, { on: data.date, note: data.note || null }))
}

/** In practice, fixing a wrong opening balance. It keeps its direction. */
export function editAdjustment(ctx: Context, groupId: string, body: unknown) {
  const data = parse(expenseCreate, body, 'body')
  const legs = editable(ctx, groupId, ['manual_adjustment'], 'an adjustment')
  const fund = ownFund(ctx, data.fund_id)
  const wallet = walletFor(ctx, fund, data.wallet_id, legs)
  const sign = cents(legs[0].amount) > 0n ? 1n : -1n
  const after: Leg[] = [
    {
      type: 'manual_adjustment',
      walletId: wallet.id,
      fundId: fund.id,
      cents: sign * cents(data.amount),
    },
  ]
  return readMany(ctx, amend(ctx, legs, after, { on: data.date, note: data.note || null }))
}

