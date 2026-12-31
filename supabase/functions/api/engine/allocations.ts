/**
 * The income split, and the one function that divides an income.
 *
 * `splitByWeight` is where the one rounding rule lives (largest remainder):
 * recording an income and re-splitting an edited one both come through it.
 */
import type { Context } from './context.ts'
import { unprocessable } from './errors.ts'
import { compare } from './money.ts'
import type { AllocationRuleRow } from './tables.ts'
import { int, list, object, parse, rule, uuid } from './validate.ts'

export type Share = { fundId: string; cents: bigint }

/**
 * Divide `total` cents in proportion to the weights: everyone's share rounded
 * down, then the leftover cents one each to the shares that lost the most,
 * ties to the one listed first. It always adds up to `total` exactly.
 */
export function splitByWeight(
  total: bigint,
  weights: { fundId: string; weight: bigint }[],
): Share[] {
  if (!weights.length) throw new Error('An income can only be split across at least one fund.')
  if (weights.some(({ weight }) => weight <= 0n)) throw new Error('Weights must be positive.')
  if (total <= 0n) throw new Error('Amount must be a positive number of whole cents.')

  const all = weights.reduce((sum, { weight }) => sum + weight, 0n)
  const shares = weights.map(({ fundId, weight }) => ({ fundId, cents: (total * weight) / all }))
  const leftover = Number(total - shares.reduce((sum, share) => sum + share.cents, 0n))
  weights
    .map(({ weight }, position) => ({ remainder: (total * weight) % all, position }))
    .sort((a, b) => compare(b.remainder, a.remainder) || a.position - b.position)
    .slice(0, leftover)
    .forEach(({ position }) => (shares[position].cents += 1n))
  return shares
}

export function rulesOf(ctx: Context): AllocationRuleRow[] {
  return ctx.db.all('allocation_rules').sort((a, b) => a.position - b.position)
}

export function splitByRules(ctx: Context, total: bigint): Share[] {
  const rules = rulesOf(ctx)
  if (!rules.length) {
    throw unprocessable(
      'Set up your income split first, or choose an allocation.',
      'allocation_not_set',
    )
  }
  return splitByWeight(
    total,
    rules.map((row) => ({ fundId: row.fund_id, weight: BigInt(row.percentage) })),
  )
}

export function getAllocation(ctx: Context) {
  return {
    rules: rulesOf(ctx).map((row) => ({
      fund_id: row.fund_id,
      fund_name: ctx.db.get('funds', row.fund_id)!.name,
      percentage: row.percentage,
    })),
  }
}

const allocationWrite = object(
  { rules: list(object({ fund_id: uuid, percentage: int({ min: 1, max: 100 }) })) },
  ({ rules }, loc) => {
    if (new Set(rules.map((row) => row.fund_id)).size !== rules.length) {
      rule(loc, 'Each allocation can appear in the income split only once.')
    }
    const total = rules.reduce((sum, row) => sum + row.percentage, 0)
    if (rules.length && total !== 100) {
      rule(loc, `Percentages must add up to 100% — these add up to ${total}%.`)
    }
  },
)

/** Replace the whole set at once: the 100% spans every row. */
export function replaceAllocation(ctx: Context, body: unknown) {
  const { rules } = parse(allocationWrite, body, 'body')
  for (const row of rules) {
    const fund = ctx.db.get('funds', row.fund_id)
    if (!fund) throw unprocessable("One of these allocations doesn't exist.", 'fund_not_found')
    if (fund.is_unallocated) {
      throw unprocessable(
        "Unallocated can't be part of the income split — it's where income goes " +
          'when there is none.',
        'fund_is_system',
      )
    }
    if (fund.archived_at) {
      throw unprocessable(
        `${fund.name} is archived. Restore it first to allocate income to it.`,
        'fund_archived',
      )
    }
  }

  for (const row of ctx.db.all('allocation_rules')) ctx.db.delete('allocation_rules', row)
  rules.forEach((row, position) =>
    ctx.db.insert('allocation_rules', {
      id: ctx.newId(),
      household_id: ctx.householdId,
      ...row,
      position,
    }),
  )
  return getAllocation(ctx)
}
