import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import { MAX_TIMES, planAmounts } from '@engine/savings-plan'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

import { formatWhole, howOften, plural, shortDate } from '../lib/saving-meta'
import type { Spread } from '../types'

const SPREADS: { value: Spread; label: string }[] = [
  { value: 'equal', label: 'Equal' },
  { value: 'climb', label: 'Small to large' },
  { value: 'small', label: 'Mostly small, a few big' },
]
const BARS = 24

/** The set's shape: up to 24 of its amounts as bars, against the tallest of the three sets. */
function Shape({ amounts, top }: { amounts: number[]; top: number }) {
  const count = Math.min(BARS, amounts.length)
  return (
    <span className="flex h-10 w-24 shrink-0 items-end gap-px" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => {
        const at = Math.round((i * (amounts.length - 1)) / Math.max(1, count - 1))
        return (
          <i
            key={i}
            className="block min-w-0 flex-1 rounded-t-[1px] bg-muted-foreground/40 group-data-checked:bg-primary"
            style={{ height: `${Math.max(5, (amounts[at] / top) * 100)}%` }}
          />
        )
      })}
    </span>
  )
}

function rangeOf(amounts: number[]): string {
  const [low, high] = [amounts[0], amounts[amounts.length - 1]]
  if (low === high) return `${formatWhole(low)} each time`
  if (high - low === 1) return `${formatWhole(low)} or ${formatWhole(high)} each time`
  return `${formatWhole(low)} up to ${formatWhole(high)}`
}

/**
 * The three sets of amounts the numbers allow, worked out by the same code
 * that saves them; or why there are none, with a way out to tap.
 */
export function PlanPicker({
  goal,
  times,
  smallest,
  spread,
  useOn,
  onTimes,
  onSmallest,
  onSpread,
}: {
  /** What the amounts must add up to: the target, less what's already in. */
  goal: number
  times: number
  smallest: number
  spread: Spread
  useOn: string
  onTimes: (times: number) => void
  onSmallest: (smallest: number) => void
  onSpread: (spread: Spread) => void
}) {
  if (!times || !smallest) {
    return (
      <p className="text-sm text-muted-foreground">
        Fill in both and your amounts show up here.
      </p>
    )
  }
  if (times > MAX_TIMES) return null // The field says it.

  const sets = SPREADS.flatMap(({ value, label }) => {
    const amounts = planAmounts(goal, times, smallest, value)
    return amounts ? [{ value, label, amounts }] : []
  })
  const chosen = sets.find((set) => set.value === spread)?.amounts
  if (!chosen) {
    const fewer = Math.floor(goal / smallest)
    const lower = Math.floor(goal / times)
    return (
      <div className="space-y-1 rounded-xl border border-destructive/50 p-4 text-sm">
        <p className="font-semibold">That's more than you need.</p>
        <p className="text-muted-foreground tabular-nums">
          {times} times {formatWhole(smallest)} is {formatWhole(times * smallest)}, and you need{' '}
          {formatWhole(goal)}.
        </p>
        <div className="flex flex-wrap gap-2 pt-2">
          {fewer > 0 && (
            <Button type="button" variant="outline" onClick={() => onTimes(fewer)}>
              Make it {plural(fewer, 'time')}
            </Button>
          )}
          {lower > 0 && (
            <Button type="button" variant="outline" onClick={() => onSmallest(lower)}>
              Lower it to {formatWhole(lower)}
            </Button>
          )}
        </div>
      </div>
    )
  }

  const top = Math.max(...sets.map((set) => set.amounts[set.amounts.length - 1]))
  const long = chosen.length > 12
  const chip = 'rounded-md border border-border px-2 py-1'
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <p className="text-sm font-medium" aria-hidden="true">
          Choose your amounts
        </p>
        <RadioGroup
          value={spread}
          onValueChange={(next) => onSpread(next as Spread)}
          aria-label="Choose your amounts"
          className="grid gap-2"
        >
          {sets.map((set) => (
            <Radio.Root
              key={set.value}
              value={set.value}
              className="group flex w-full cursor-pointer items-center gap-4 rounded-xl border border-border bg-card p-3.5 transition-colors outline-none select-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:border-primary data-checked:ring-1 data-checked:ring-primary"
            >
              <Shape amounts={set.amounts} top={top} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">{set.label}</span>
                <span className="block text-xs text-muted-foreground tabular-nums">
                  {rangeOf(set.amounts)}
                </span>
              </span>
              <span
                className={cn(
                  'size-5 shrink-0 rounded-full border-2 border-muted-foreground/50',
                  'group-data-checked:border-6 group-data-checked:border-primary',
                )}
                aria-hidden="true"
              />
            </Radio.Root>
          ))}
        </RadioGroup>
      </div>

      <div className="space-y-2 text-sm tabular-nums">
        <p>
          <b className="font-semibold">
            {plural(chosen.length, 'amount')}, adding up to {formatWhole(goal)}.
          </b>{' '}
          <span className="text-muted-foreground">
            That's {howOften(useOn, times)} until {shortDate(useOn)}, in any order you like.
          </span>
        </p>
        <p className="flex flex-wrap items-center gap-1.5 text-xs font-medium">
          {(long ? chosen.slice(0, 6) : chosen).map((each, index) => (
            <span key={index} className={chip}>
              {formatWhole(each)}
            </span>
          ))}
          {long && (
            <>
              <span className="px-1 text-muted-foreground">{chosen.length - 10} more</span>
              {chosen.slice(-4).map((each, index) => (
                <span key={index} className={chip}>
                  {formatWhole(each)}
                </span>
              ))}
            </>
          )}
        </p>
      </div>
    </div>
  )
}
