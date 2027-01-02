/**
 * Savings: a goal and the amounts that add up to it, ticked off as they are
 * put in. A tracker only (decided 2027-01-02): nothing here reads or writes
 * the ledger, so no balance changes and nothing shows in Activity.
 *
 * The one thing in the app that can be private. "Only me" is kept by the
 * server, which never sends such a saving to anyone else; `seen` says it again
 * here so no rule can be the one that forgets.
 */
import type { Context } from './context.ts'
import { daysBetween } from './dates.ts'
import { ApiError, conflict, notFound, unprocessable } from './errors.ts'
import { firstName } from './ledger.ts'
import { cents, compare, dec, pretty, sum } from './money.ts'
import { MAX_TARGET, MAX_TIMES, planAmounts } from './savings-plan.ts'
import type { SavingAmountRow, SavingRow } from './tables.ts'
import {
  amount,
  type Check,
  date,
  int,
  list,
  name,
  note,
  object,
  oneOf,
  optional,
  parse,
  rule,
  text,
  uuid,
} from './validate.ts'

const seen = (ctx: Context, row: SavingRow) =>
  row.visibility === 'everyone' || row.created_by_user_id === ctx.user.id

/** Who made it — or anyone who sees it, once that person's account is gone. */
const owns = (ctx: Context, row: SavingRow) =>
  row.created_by_user_id === null || row.created_by_user_id === ctx.user.id

function find(ctx: Context, id: string): SavingRow {
  const row = ctx.db.get('savings', id)
  if (!row || !seen(ctx, row)) throw notFound("That saving doesn't exist.", 'saving_not_found')
  return row
}

const amountsOf = (ctx: Context, id: string) =>
  ctx.db
    .all('saving_amounts')
    .filter((row) => row.saving_id === id)
    .sort((a, b) => compare(cents(a.amount), cents(b.amount)) || compare(a.id, b.id))

const isIn = (row: SavingAmountRow) => row.put_in_id !== null
const total = (rows: SavingAmountRow[]) => sum(rows.map((row) => cents(row.amount)))

/** Amounts put in together are one line, newest first. */
function history(ctx: Context, rows: SavingAmountRow[]) {
  const groups = new Map<string, SavingAmountRow[]>()
  for (const row of rows.filter(isIn)) {
    groups.set(row.put_in_id!, [...(groups.get(row.put_in_id!) ?? []), row])
  }
  return [...groups]
    .sort(
      ([, [a]], [, [b]]) =>
        compare(b.put_in_on!, a.put_in_on!) || compare(b.updated_at, a.updated_at),
    )
    .map(([id, group]) => ({
      id,
      put_in_on: group[0].put_in_on!,
      by_id: group[0].put_in_by_user_id,
      by_name: firstName(ctx, group[0].put_in_by_user_id),
      amount: dec(total(group)),
      count: group.length,
    }))
}

function read(ctx: Context, row: SavingRow, rows: SavingAmountRow[]) {
  const inside = rows.filter(isIn)
  const saved = total(inside)
  const reached = saved >= cents(row.target)
  // How many would be in by today, spread evenly from the start to the day.
  const span = Math.max(1, daysBetween(row.started_on, row.use_on))
  const gone = Math.min(span, Math.max(0, daysBetween(row.started_on, ctx.today)))
  const due = Math.floor((gone * rows.length) / span)
  return {
    id: row.id,
    purpose: row.purpose,
    description: row.description,
    target: row.target,
    saved: dec(saved),
    remaining: dec(reached ? 0n : cents(row.target) - saved),
    use_on: row.use_on,
    started_on: row.started_on,
    kept_in: row.kept_in,
    visibility: row.visibility,
    smallest: row.smallest,
    spread: row.spread,
    reached,
    /** Amounts ahead of an even pace; below zero is behind. */
    ahead: inside.length - due,
    count_in: inside.length,
    amounts: rows.map((each) => ({ id: each.id, amount: each.amount, is_in: isIn(each) })),
    history: history(ctx, rows),
    is_mine: owns(ctx, row),
    created_by_name: firstName(ctx, row.created_by_user_id),
  }
}

const readOne = (ctx: Context, id: string) => read(ctx, find(ctx, id), amountsOf(ctx, id))

/** The ones still going first, then by the day they're for. */
export function listSavings(ctx: Context) {
  return ctx.db
    .all('savings')
    .filter((row) => seen(ctx, row))
    .map((row) => read(ctx, row, amountsOf(ctx, row.id)))
    .sort(
      (a, b) =>
        Number(a.reached) - Number(b.reached) ||
        compare(a.use_on, b.use_on) ||
        compare(a.purpose.toLowerCase(), b.purpose.toLowerCase()) ||
        compare(a.id, b.id),
    )
}

export const getSaving = (ctx: Context, id: string) => readOne(ctx, id)

// --- writing ----------------------------------------------------------------

/** Whole amounts only: what you put in is cash you can count out. */
const whole: Check<string> = (value, loc) => {
  const checked = amount(value, loc)
  if (!checked.endsWith('.00')) rule(loc, 'Use a whole amount, no cents.')
  if (Number(checked) > MAX_TARGET) rule(loc, 'That amount is too large.')
  return checked
}

const plan = object({
  times: int({ min: 1, max: MAX_TIMES }),
  smallest: whole,
  spread: oneOf('equal', 'climb', 'small'),
})

const details = {
  purpose: name,
  description: note,
  target: whole,
  use_on: date,
  kept_in: optional(text({ max: 100 })),
  visibility: oneOf('everyone', 'me'),
}
const savingCreate = object({ ...details, plan })
/** Without a plan the amounts stay as they are. */
const savingUpdate = object({ ...details, plan: optional(plan) })
type Plan = ReturnType<typeof plan>

function makeAmounts(ctx: Context, savingId: string, goal: bigint, wanted: Plan): void {
  const amounts = planAmounts(
    Number(goal / 100n),
    wanted.times,
    Number(wanted.smallest),
    wanted.spread,
  )
  if (!amounts) {
    throw unprocessable(
      `${wanted.times} times ${pretty(cents(wanted.smallest))} is more than the ${pretty(goal)} you need.`,
      'saving_plan_too_much',
    )
  }
  for (const each of amounts) {
    ctx.db.insert('saving_amounts', {
      id: ctx.newId(),
      saving_id: savingId,
      amount: `${each}.00`,
      put_in_id: null,
      put_in_on: null,
      put_in_by_user_id: null,
    })
  }
}

function afterToday(ctx: Context, day: string): void {
  if (day <= ctx.today) throw unprocessable('Pick a day after today.', 'saving_date_passed')
}

export function createSaving(ctx: Context, body: unknown) {
  const { plan: wanted, ...fields } = parse(savingCreate, body, 'body')
  afterToday(ctx, fields.use_on)
  const row = ctx.db.insert('savings', {
    id: ctx.newId(),
    household_id: ctx.householdId,
    created_by_user_id: ctx.user.id,
    ...fields,
    description: fields.description || null,
    kept_in: fields.kept_in || null,
    smallest: wanted.smallest,
    spread: wanted.spread,
    started_on: ctx.today,
  })
  makeAmounts(ctx, row.id, cents(row.target), wanted)
  return readOne(ctx, row.id)
}

/** What's in stays in; a new plan replaces only the amounts still open. */
export function updateSaving(ctx: Context, id: string, body: unknown) {
  const row = find(ctx, id)
  const { plan: wanted, ...fields } = parse(savingUpdate, body, 'body')
  if (fields.visibility !== row.visibility && !owns(ctx, row)) {
    throw new ApiError(403, 'saving_not_yours', 'Only who made it can change who sees it.')
  }
  if (fields.use_on !== row.use_on) afterToday(ctx, fields.use_on)
  if (fields.target !== row.target && !wanted) {
    throw unprocessable('A new amount to hit needs new amounts.', 'saving_plan_required')
  }
  ctx.db.update('savings', row, {
    ...fields,
    description: fields.description || null,
    kept_in: fields.kept_in || null,
    ...(wanted && { smallest: wanted.smallest, spread: wanted.spread }),
  })
  if (wanted) {
    const rows = amountsOf(ctx, id)
    const saved = total(rows.filter(isIn))
    const goal = cents(fields.target) - saved
    if (goal <= 0n) {
      throw unprocessable(
        `It has to be more than the ${pretty(saved)} already in.`,
        'saving_target_too_low',
      )
    }
    for (const each of rows) if (!isIn(each)) ctx.db.delete('saving_amounts', each)
    makeAmounts(ctx, id, goal, wanted)
  }
  return readOne(ctx, id)
}

export function deleteSaving(ctx: Context, id: string): void {
  const row = find(ctx, id)
  if (!owns(ctx, row)) {
    throw new ApiError(403, 'saving_not_yours', 'Only who made it can delete it.')
  }
  for (const each of amountsOf(ctx, id)) ctx.db.delete('saving_amounts', each)
  ctx.db.delete('savings', row)
}

const putInCreate = object({ amount_ids: list(uuid) }, (data, loc) => {
  if (!data.amount_ids.length) rule(loc, 'Pick an amount first.')
})

export function putIn(ctx: Context, id: string, body: unknown) {
  find(ctx, id)
  const wanted = new Set(parse(putInCreate, body, 'body').amount_ids)
  const rows = amountsOf(ctx, id).filter((row) => wanted.has(row.id))
  // Someone changed the plan, or put it in, while this screen was open.
  if (rows.length !== wanted.size) {
    throw conflict('Those amounts have changed. Pick again.', 'saving_amounts_changed')
  }
  if (rows.some(isIn)) {
    throw conflict('One of those is already in. Pick again.', 'saving_amount_in')
  }
  const batch = ctx.newId()
  for (const row of rows) {
    ctx.db.update('saving_amounts', row, {
      put_in_id: batch,
      put_in_on: ctx.today,
      put_in_by_user_id: ctx.user.id,
    })
  }
  return readOne(ctx, id)
}

export function takeOut(ctx: Context, id: string, putInId: string) {
  find(ctx, id)
  const rows = amountsOf(ctx, id).filter((row) => row.put_in_id === putInId)
  if (!rows.length) throw notFound('That was already taken out.', 'saving_put_in_not_found')
  for (const row of rows) {
    ctx.db.update('saving_amounts', row, {
      put_in_id: null,
      put_in_on: null,
      put_in_by_user_id: null,
    })
  }
  return readOne(ctx, id)
}
