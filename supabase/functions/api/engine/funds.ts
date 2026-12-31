/** Funds ("allocations" in the app): what money is for. */
import type { Context } from './context.ts'
import { idsFrom } from './context.ts'
import { conflict, notFound } from './errors.ts'
import { cents, compare, dec, sum } from './money.ts'
import type { FundRow } from './tables.ts'
import { bool, name, object, parse, withDefault } from './validate.ts'

const UNALLOCATED = 'Unallocated'
const NAME_TAKEN = 'You already have a fund with this name.'

/**
 * The household's Unallocated fund, made the first time something needs it.
 * Its id comes from the household's, so two devices that each make it while
 * offline make the same one.
 */
export function ensureUnallocated(ctx: Context): FundRow {
  return (
    ctx.db.all('funds').find((fund) => fund.is_unallocated) ??
    ctx.db.insert('funds', {
      id: idsFrom(ctx.householdId)(),
      household_id: ctx.householdId,
      name: UNALLOCATED,
      is_unallocated: true,
      in_total: true,
      archived_at: null,
    })
  )
}

/** Balances, holdings and split shares for each. Holdings ARE the balance. */
function readMany(ctx: Context, funds: FundRow[]) {
  const percentages = new Map(
    ctx.db.all('allocation_rules').map((row) => [row.fund_id, row.percentage]),
  )
  const balances = ctx.db.all('wallet_fund_balances').filter((row) => cents(row.balance) !== 0n)
  return funds.map((fund) => {
    const held = balances
      .filter((row) => row.fund_id === fund.id)
      .sort((a, b) => compare(cents(b.balance), cents(a.balance)))
    return {
      id: fund.id,
      name: fund.name,
      is_unallocated: fund.is_unallocated,
      balance: dec(sum(held.map((row) => cents(row.balance)))),
      holdings: held.map((row) => ({
        wallet_id: row.wallet_id,
        wallet_name: ctx.db.get('wallets', row.wallet_id)!.name,
        balance: row.balance,
      })),
      allocation_percentage: percentages.get(fund.id) ?? null,
      in_total: fund.in_total,
      archived_at: fund.archived_at,
      created_at: fund.created_at,
    }
  })
}

const readOne = (ctx: Context, fund: FundRow) => readMany(ctx, [fund])[0]

function find(ctx: Context, id: string): FundRow {
  const fund = ctx.db.get('funds', id)
  if (!fund) throw notFound('Allocation not found.')
  return fund
}

function refuseReserved(value: string): void {
  if (value.toLowerCase() === UNALLOCATED.toLowerCase()) {
    throw conflict(
      `“${UNALLOCATED}” is reserved for money that has no allocation yet.`,
      'fund_name_reserved',
    )
  }
}

function refuseSystem(fund: FundRow, action: string): void {
  if (fund.is_unallocated) {
    throw conflict(`${UNALLOCATED} is built in and can't be ${action}.`, 'fund_is_system')
  }
}

/** Unique among ACTIVE funds, ignoring case; archiving frees a name. */
function refuseTaken(ctx: Context, value: string, except: string | null, message: string): void {
  const taken = ctx.db
    .all('funds')
    .some(
      (fund) =>
        !fund.archived_at &&
        fund.id !== except &&
        fund.name.toLowerCase() === value.toLowerCase(),
    )
  if (taken) throw conflict(message, 'fund_name_taken')
}

export function listFunds(ctx: Context, query: unknown) {
  const { include_archived } = parse(
    object({ include_archived: withDefault(bool, false) }),
    query,
    'query',
  )
  const funds = ctx.db
    .all('funds')
    .filter((fund) => include_archived || !fund.archived_at)
    .sort(
      (a, b) =>
        Number(b.is_unallocated) - Number(a.is_unallocated) || compare(a.created_at, b.created_at),
    )
  return readMany(ctx, funds)
}

export const getFund = (ctx: Context, id: string) => readOne(ctx, find(ctx, id))

export function createFund(ctx: Context, body: unknown) {
  const data = parse(object({ name }), body, 'body')
  refuseReserved(data.name)
  refuseTaken(ctx, data.name, null, NAME_TAKEN)
  return readOne(
    ctx,
    ctx.db.insert('funds', {
      id: ctx.newId(),
      household_id: ctx.householdId,
      name: data.name,
      is_unallocated: false,
      in_total: true,
      archived_at: null,
    }),
  )
}

export function updateFund(ctx: Context, id: string, body: unknown) {
  const data = parse(object({ name }), body, 'body')
  const fund = find(ctx, id)
  refuseSystem(fund, 'renamed')
  refuseReserved(data.name)
  if (!fund.archived_at) refuseTaken(ctx, data.name, fund.id, NAME_TAKEN)
  return readOne(ctx, ctx.db.update('funds', fund, { name: data.name }))
}

/** Whether Home's total counts it. A display setting; Unallocated's too. */
export function setInTotal(ctx: Context, id: string, body: unknown) {
  const { in_total } = parse(object({ in_total: bool }), body, 'body')
  const fund = find(ctx, id)
  return readOne(
    ctx,
    fund.in_total === in_total ? fund : ctx.db.update('funds', fund, { in_total }),
  )
}

/** Hide it, keeping its history — only once nothing holds any and no income goes to it. */
export function archiveFund(ctx: Context, id: string): void {
  const fund = find(ctx, id)
  refuseSystem(fund, 'archived')
  if (fund.archived_at) return
  const current = readOne(ctx, fund)
  if (current.allocation_percentage !== null) {
    throw conflict(
      'This allocation is part of your income split. Remove it there before archiving.',
      'fund_in_allocation',
    )
  }
  // Every holding, not the total: +500 here and −500 there is not empty.
  if (current.holdings.length) {
    throw conflict("Move this allocation's money elsewhere before archiving it.", 'fund_has_balance')
  }
  ctx.db.update('funds', fund, { archived_at: ctx.now })
}

export function restoreFund(ctx: Context, id: string) {
  const fund = find(ctx, id)
  if (!fund.archived_at) return readOne(ctx, fund)
  refuseTaken(
    ctx,
    fund.name,
    fund.id,
    'An active allocation already uses this name. Rename one of them first.',
  )
  return readOne(ctx, ctx.db.update('funds', fund, { archived_at: null }))
}
