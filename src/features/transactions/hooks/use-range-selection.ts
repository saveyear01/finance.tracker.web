import { useCallback, useMemo, useState } from 'react'

/**
 * Picking a run of entries in an activity list by its two ends (added
 * 2026-12-05 for an allocation's page, design/allocation-range-stats.html,
 * variant B): turn it on, tap the first entry, then the last — everything
 * between is the range. A third tap starts a new range from that entry;
 * tapping the same entry twice is a range of one.
 *
 * Held by the page rather than the list, so the page can put the
 * "Select range" / "Done" button in its own heading. The ends are entry ids,
 * so the range survives pages loading below it; `TransactionFeed` works out
 * what lies between from the rows it holds.
 *
 * `scope` is what the list is of (the allocation's id): when it changes —
 * another allocation opened beside the list — picking starts over.
 */
export type RangeSelection = {
  selecting: boolean
  /** The first end tapped, then the second (null until tapped). */
  ends: [string | null, string | null]
  toggle: () => void
  pick: (id: string) => void
  clear: () => void
}

type State = { scope: string | undefined; selecting: boolean; ends: [string | null, string | null] }

export function useRangeSelection(scope?: string): RangeSelection {
  const fresh = useCallback((): State => ({ scope, selecting: false, ends: [null, null] }), [scope])
  const [stored, setStored] = useState<State>(fresh)
  const state = stored.scope === scope ? stored : fresh()

  // Every change starts from this scope's state, never another's.
  const update = useCallback(
    (change: (current: State) => Partial<State>) =>
      setStored((prev) => {
        const current = prev.scope === scope ? prev : fresh()
        return { ...current, ...change(current) }
      }),
    [scope, fresh],
  )

  const toggle = useCallback(() => update((s) => ({ selecting: !s.selecting, ends: [null, null] })), [update])
  const clear = useCallback(() => update(() => ({ ends: [null, null] })), [update])
  const pick = useCallback(
    (id: string) =>
      update(({ ends: [first, second] }) => ({
        ends: first === null || second !== null ? [id, null] : [first, id],
      })),
    [update],
  )

  return useMemo(
    () => ({ selecting: state.selecting, ends: state.ends, toggle, pick, clear }),
    [state.selecting, state.ends, toggle, pick, clear],
  )
}
