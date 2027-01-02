import { useEffect, useMemo } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { Loader2 } from 'lucide-react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'

import { AmountPad } from '@/components/amount-pad'
import { DatePicker } from '@/components/date-picker'
import { FormPicker, type PickerOption } from '@/components/form-picker'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer'
import { FieldError } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { useAllocation } from '@/features/allocations'
import { fundColors, needsWallet, useFunds } from '@/features/funds'
import { useWallets, WalletAvatar } from '@/features/wallets'
import { getApiErrorMessage } from '@/lib/api-client'
import { formatMoney } from '@/lib/money'
import { cn } from '@/lib/utils'

import {
  useEditAction,
  useNoteSuggestions,
  useReallocate,
  useRecordExpense,
  useRecordIncome,
  useTransfer,
} from '../hooks/use-transactions'
import { snapNote } from '../lib/notes'
import { splitByWeight } from '../lib/split-preview'
import { ACTION_META, localToday } from '../lib/transaction-meta'
import { actionSchema, type ActionFormValues } from '../schemas/action-schema'
import { NoteField } from './note-field'
import type {
  AdjustmentInput,
  EditableAction,
  ExpenseInput,
  IncomeInput,
  LedgerAction,
  ReallocationInput,
  Transaction,
  TransferInput,
} from '../types'

/** What the success toast says — the split, when there was one. */
function confirmation(action: LedgerAction, entries: Transaction[]): string {
  const moved = entries.find((entry) => Number(entry.amount) > 0) ?? entries[0]
  const total = formatMoney(
    entries
      .filter((entry) => Number(entry.amount) > 0 || action === 'expense')
      .reduce((sum, entry) => sum + Math.abs(Number(entry.amount)), 0),
  )
  switch (action) {
    case 'income':
      return entries.length > 1
        ? `${total} split: ${entries.map((e) => `${e.fund_name} ${formatMoney(e.amount)}`).join(', ')}`
        : `${total} recorded to ${moved.fund_name}.`
    case 'expense':
      return `Expense of ${total} recorded.`
    case 'reallocation':
      return `Moved ${total} to ${moved.fund_name}.`
    case 'transfer':
      return `Transferred ${total} to ${moved.wallet_name}.`
  }
}

const EDIT_TITLES: Record<EditableAction, string> = {
  income: 'Edit income',
  expense: 'Edit expense',
  reallocation: 'Edit move',
  transfer: 'Edit transfer',
  adjustment: 'Edit adjustment',
}

/** A stored amount as the keypad would have typed it: "1500", "1500.50". */
function asTyped(cents: number): string {
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2)
}

const centsOf = (amount: string) => Math.round(Number(amount) * 100)

/** The form, filled in from the legs of the action being edited. */
function editValues(action: EditableAction, legs: Transaction[]): ActionFormValues {
  const [first] = legs
  const out = legs.find((leg) => Number(leg.amount) < 0) ?? first
  const into = legs.find((leg) => Number(leg.amount) > 0) ?? first
  const auto = first.type === 'income_auto_split'
  const blank = {
    action,
    wallet_id: first.wallet_id,
    needs_wallet: false,
    to_wallet_id: '',
    fund_id: first.fund_id ?? '',
    to_fund_id: '',
    auto_allocate: false,
    amount: asTyped(Math.abs(centsOf(first.amount))),
    note: first.note ?? '',
    date: first.date,
    available_cents: null,
  }

  switch (action) {
    case 'income':
      return {
        ...blank,
        auto_allocate: auto,
        fund_id: auto ? '' : blank.fund_id,
        // A split income's amount is the sum of its legs.
        amount: asTyped(legs.reduce((sum, leg) => sum + centsOf(leg.amount), 0)),
      }
    case 'reallocation':
      return {
        ...blank,
        wallet_id: out.wallet_id,
        fund_id: out.fund_id ?? '',
        to_fund_id: into.fund_id ?? '',
      }
    case 'transfer':
      return { ...blank, wallet_id: out.wallet_id, to_wallet_id: into.wallet_id }
    default:
      return blank
  }
}

/** "Needs 70% · Savings 30%" — an auto-split income's own proportions. */
function splitSummary(legs: Transaction[]): string {
  const total = legs.reduce((sum, leg) => sum + centsOf(leg.amount), 0)
  return legs
    .map((leg) => `${leg.fund_name} ${Math.round((centsOf(leg.amount) / total) * 100)}%`)
    .join(' · ')
}

/** "Necessity after: ₱12,570.00" — one pair's balance once this is saved. */
type AfterLine = { label: string; cents: number }

/**
 * What a debit (or both sides of a move) leaves behind. Negative only ever
 * happens on an expense, which may overdraw (decided 2026-10-05) — said in
 * red, as the allocation will read, so it's a choice rather than a surprise.
 */
function AfterPreview({ lines }: { lines: AfterLine[] }) {
  return (
    <dl className="-mt-1 grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-sm" aria-live="polite">
      {lines.map((line) => (
        <div key={line.label} className="contents">
          <dt className="truncate text-muted-foreground">{line.label} after</dt>
          <dd
            className={cn(
              'text-right font-medium tabular-nums',
              line.cents < 0 && 'text-destructive',
            )}
          >
            {formatMoney(line.cents / 100)}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * "Each allocation gets" — an auto-split income worked out before it's
 * saved, by the API's own rounding (`lib/split-preview`), so the figures are
 * the ones the ledger will write. Shares that round to ₱0.00 get no entry
 * there, so none here either.
 */
function SplitPreview({
  totalCents,
  shares,
  colors,
}: {
  totalCents: number
  shares: { fundId: string; name: string; wallet: string; percent: number; cents: number }[]
  colors: Map<string, string>
}) {
  const shown = shares.filter((share) => share.cents > 0)
  return (
    <div className="space-y-2 rounded-xl border border-border bg-background px-3.5 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-semibold">Each allocation gets</p>
        <p className="text-xs text-muted-foreground">adds up to {formatMoney(totalCents / 100)}</p>
      </div>
      <div className="flex h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        {shown.map((share) => (
          <span
            key={share.fundId}
            style={{
              width: `${(share.cents / totalCents) * 100}%`,
              background: colors.get(share.fundId) ?? 'var(--series-other)',
            }}
          />
        ))}
      </div>
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-sm" aria-live="polite">
        {shown.map((share) => (
          <div key={share.fundId} className="contents">
            <dt className="truncate text-muted-foreground">
              {share.name} · {share.percent}%{share.wallet && ` · ${share.wallet}`}
            </dt>
            <dd className="text-right font-medium tabular-nums">
              {formatMoney(share.cents / 100)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

/** What the drawer submits for each action it records. */
export type ViaInput = IncomeInput | ExpenseInput | ReallocationInput | TransferInput

/**
 * Another feature recording an action through its own endpoint, with this
 * form as-is — how paying an upcoming expense or a debt works (an expense),
 * and how a reminder records what it's for (any of the four). The drawer
 * shows the caller's heading and submit label, starts on its amount and
 * `prefill`, and hands the finished action to `submit`; the caller's
 * mutation supplies the pending and error state, and closes the drawer when
 * it succeeds.
 */
export type ActionVia = {
  title: string
  description: string
  submitLabel: string
  /** The amount to start on, as the keypad would type it ("1500"). */
  amount: string
  /** Shown in the empty note field — what the note defaults to. */
  notePlaceholder?: string
  /** Picked up front — a reminder's wallets and allocations. All can still
   * be changed. */
  prefill?: {
    walletId?: string
    toWalletId?: string
    fundId?: string
    toFundId?: string
    autoAllocate?: boolean
  }
  mutation: { isPending: boolean; isError: boolean; error: unknown; reset: () => void }
  /**
   * The action's input, as typed for the drawer's `action` (an expense's for
   * 'expense'…). Method syntax on purpose: a caller that only ever opens one
   * action may declare just that action's input.
   */
  submit(input: ViaInput): void
}

/**
 * Record income or an expense, move money between funds, or transfer it
 * between wallets — one drawer for all four, since they share the amount
 * keypad, the note and the date, and differ only in which wallets and funds
 * they touch.
 *
 * Only allocations are chosen (2027-01-02): each lives in one wallet, which
 * the form names but never asks for. A wallet is asked for only where the
 * allocation can't say it — Unallocated money, and a transfer's two ends.
 *
 * A move or a transfer only offers what can actually be moved: the
 * allocations holding something, with how much, and the amount is checked against that before
 * submitting (the API checks again and is the authority). An EXPENSE offers
 * every allocation and may spend past what's there (decided 2026-10-05):
 * the allocation goes negative — borrowed against — and the line under the
 * amount says where it will be left, so it's a choice rather than a surprise.
 *
 * With `editing`, the same drawer edits an existing action in place: it
 * opens filled in, saves to the action's own edit endpoint, and reckons
 * what's available as if the action had never happened — an expense of
 * ₱40 from a fund now holding ₱60 may grow to ₱100.
 *
 * With `via`, it's the form for another feature's endpoint — see
 * `ActionVia`.
 */
export function ActionDrawer({
  action,
  editing = null,
  via = null,
  preset = null,
  onRecorded,
  onOpenChange,
}: {
  /** The action being recorded or edited, or null when the drawer is shut. */
  action: EditableAction | null
  /** Every leg of the action being edited; null when recording a new one. */
  editing?: Transaction[] | null
  /** Record it through someone else's endpoint instead. */
  via?: ActionVia | null
  /** When recording from an allocation's page, or its command: that one,
   * picked. From a wallet's page: only the allocations living in it. */
  preset?: { walletId?: string; fundId?: string } | null
  /** A NEW action was saved (not an edit), with every leg the API wrote —
   * Home plays an income's split on the balance card from them. */
  onRecorded?: (action: EditableAction, entries: Transaction[]) => void
  onOpenChange: (open: boolean) => void
}) {
  const open = action !== null
  const recordingMeta = action && action !== 'adjustment' ? ACTION_META[action] : null
  const openingBalance = editing?.[0]?.note === 'Opening balance'
  const title = via
    ? via.title
    : editing
      ? openingBalance
        ? 'Edit opening balance'
        : action && EDIT_TITLES[action]
      : recordingMeta?.title
  const wasAutoSplit = editing?.[0]?.type === 'income_auto_split'

  const { wallets } = useWallets()
  const { funds } = useFunds()
  const { rules } = useAllocation()
  const { suggestions: noteSuggestions } = useNoteSuggestions(action)

  const recordIncome = useRecordIncome()
  const recordExpense = useRecordExpense()
  const reallocate = useReallocate()
  const transfer = useTransfer()
  const editAction = useEditAction()
  const mutation = via
    ? via.mutation
    : editing
      ? editAction
      : action === 'expense'
      ? recordExpense
      : action === 'reallocation'
        ? reallocate
        : action === 'transfer'
          ? transfer
          : recordIncome

  // What can be picked: active wallets and funds — plus, when editing, the
  // ones the action already uses, even if archived since (its note can
  // still be fixed; the API refuses moving money in or out of them).
  const activeWallets = useMemo(() => wallets.filter((w) => w.archived_at === null), [wallets])
  const pickable = useMemo(() => {
    const used = new Set(editing?.flatMap((leg) => [leg.wallet_id, leg.fund_id ?? '']))
    return {
      wallets: wallets.filter((w) => w.archived_at === null || used.has(w.id)),
      funds: funds.filter((f) => f.archived_at === null || used.has(f.id)),
    }
  }, [wallets, funds, editing])

  /**
   * Cents a wallet holds of a fund, from the funds' cached holdings. When
   * editing, without the action's own legs: what the action may use is
   * everything it isn't already accounted for in.
   */
  const heldCents = useMemo(() => {
    const map = new Map<string, number>()
    for (const fund of funds) {
      for (const holding of fund.holdings) {
        map.set(`${holding.wallet_id}:${fund.id}`, centsOf(holding.balance))
      }
    }
    for (const leg of editing ?? []) {
      const key = `${leg.wallet_id}:${leg.fund_id}`
      map.set(key, (map.get(key) ?? 0) - centsOf(leg.amount))
    }
    return map
  }, [funds, editing])

  const {
    control,
    handleSubmit,
    reset,
    setValue,
    formState: { errors },
  } = useForm<ActionFormValues>({
    resolver: zodResolver(actionSchema),
    defaultValues: {
      action: 'income',
      wallet_id: '',
      needs_wallet: false,
      to_wallet_id: '',
      fund_id: '',
      to_fund_id: '',
      auto_allocate: false,
      amount: '',
      note: '',
      date: localToday(),
      available_cents: null,
    },
  })

  const pickedWalletId = useWatch({ control, name: 'wallet_id' })
  const toWalletId = useWatch({ control, name: 'to_wallet_id' })
  const fundId = useWatch({ control, name: 'fund_id' })
  const toFundId = useWatch({ control, name: 'to_fund_id' })
  const autoAllocate = useWatch({ control, name: 'auto_allocate' })
  const amount = useWatch({ control, name: 'amount' })

  const unallocated = funds.find((fund) => fund.is_unallocated)
  /**
   * The wallet an allocation's side of this entry is in: where the entry
   * being edited already has it (the API keeps that too), else the one it
   * lives in. '' when it has none yet, or for Unallocated until one is picked.
   */
  const homeOf = (id: string): string => {
    if (!id) return ''
    if (id === unallocated?.id || action === 'transfer') return pickedWalletId
    const kept = editing?.find((leg) => leg.fund_id === id)?.wallet_id
    return kept ?? funds.find((fund) => fund.id === id)?.wallet_id ?? ''
  }

  /** Which allocations an entry can start from — of one wallet, when opened there. */
  const sources = (wallet?: string) => {
    const used = new Set(editing?.map((leg) => leg.fund_id))
    const purposes = pickable.funds.filter((fund) => !fund.is_unallocated)
    return pickable.funds.filter((fund) => {
      if (used.has(fund.id)) return true
      if (fund.is_unallocated) {
        const loose = fund.holdings.some(
          (held) => Number(held.balance) > 0 && (!wallet || held.wallet_id === wallet),
        )
        // Money with no purpose is spent or moved where there is some. Income
        // goes to a purpose, unless there is none, or it is this wallet's.
        return action === 'income' ? purposes.length === 0 || Boolean(wallet) : loose
      }
      if (wallet && fund.wallet_id !== wallet) return false
      return action !== 'reallocation' || heldAtHome(fund.id) > 0
    })
  }
  const heldAtHome = (id: string) => {
    const fund = funds.find((candidate) => candidate.id === id)
    const kept = editing?.find((leg) => leg.fund_id === id)?.wallet_id
    return heldCents.get(`${kept ?? fund?.wallet_id}:${id}`) ?? 0
  }

  // A fresh form each time the drawer opens. An only wallet is picked, and
  // income auto-allocates when an allocation exists — the point of having one.
  // Editing opens on the action as it stands.
  const editingGroup = editing?.[0]?.group_id
  useEffect(() => {
    if (!action) return
    mutation.reset()
    if (editing) {
      reset(editValues(action, editing))
      return
    }
    const prefill = via?.prefill
    const choices = sources(preset?.walletId)
    reset({
      action,
      wallet_id:
        prefill?.walletId ??
        preset?.walletId ??
        (activeWallets.length === 1 ? activeWallets[0].id : ''),
      needs_wallet: false,
      to_wallet_id: prefill?.toWalletId ?? '',
      fund_id:
        action === 'transfer'
          ? (unallocated?.id ?? '')
          : (prefill?.fundId ??
            preset?.fundId ??
            // The one allocation of the wallet this was opened from.
            (preset?.walletId && choices.length === 1 ? choices[0].id : '')),
      to_fund_id: prefill?.toFundId ?? '',
      // Income from an allocation's or a wallet's page goes there, not split.
      auto_allocate:
        prefill?.autoAllocate ??
        (action === 'income' && rules.length > 0 && !preset?.fundId && !preset?.walletId),
      amount: via?.amount ?? '',
      note: '',
      date: localToday(),
      available_cents: null,
    })
    // Deliberately keyed on the action (and the one being edited) alone:
    // re-running when the wallets, rules or `mutation` identity change would
    // wipe what is being typed.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [action, editingGroup, reset])

  // Keep the available amount beside the form, so the schema can check it.
  // An adjustment takes money out only if it was a deduction to begin with.
  const isDebit =
    action !== null &&
    action !== 'income' &&
    !(action === 'adjustment' && editing !== null && Number(editing[0].amount) > 0)
  const splitting = action === 'income' && autoAllocate
  const walletId = splitting ? '' : homeOf(fundId)
  // Unallocated money can be in any wallet, and a transfer has to say. On a
  // wallet's own page it is that wallet.
  const asksWallet =
    action === 'transfer' ||
    (!splitting && Boolean(fundId) && fundId === unallocated?.id && !preset?.walletId)
  const available =
    isDebit && walletId && fundId ? (heldCents.get(`${walletId}:${fundId}`) ?? 0) : null
  useEffect(() => {
    setValue('available_cents', available)
    setValue('needs_wallet', asksWallet)
  }, [available, asksWallet, setValue])

  /** An allocation as a choice: its wallet's logo, its name, what it holds. */
  const optionOf = (fund: (typeof funds)[number]): PickerOption => {
    const kept = editing?.find((leg) => leg.fund_id === fund.id)?.wallet_id
    const home = fund.is_unallocated ? preset?.walletId : (kept ?? fund.wallet_id)
    const cents = home
      ? (heldCents.get(`${home}:${fund.id}`) ?? 0)
      : centsOf(fund.balance)
    return {
      value: fund.id,
      label: fund.name,
      icon: home ? <WalletAvatar walletId={home} size="xs" /> : undefined,
      detail: needsWallet(fund) ? 'No wallet yet' : formatMoney(cents / 100),
    }
  }
  const fromOptions = sources(editing ? undefined : preset?.walletId).map(optionOf)
  const toOptions = pickable.funds.filter((fund) => fund.id !== fundId).map(optionOf)
  const amountCents = Math.round(Number(amount || '0') * 100)
  const fundName = (id: string) => funds.find((fund) => fund.id === id)?.name ?? 'Allocation'
  const walletName = (id: string) => wallets.find((wallet) => wallet.id === id)?.name ?? 'Wallet'
  const held = (wallet: string, fund: string) => heldCents.get(`${wallet}:${fund}`) ?? 0
  // Money going back to Unallocated stays in the wallet it is in.
  const toHome = toFundId === unallocated?.id ? walletId : homeOf(toFundId)

  // Chosen, or in the split, but with no wallet to record into yet.
  const homeless = funds.filter(
    (fund) =>
      needsWallet(fund) &&
      !editing?.some((leg) => leg.fund_id === fund.id) &&
      (splitting
        ? !wasAutoSplit && rules.some((rule) => rule.fund_id === fund.id)
        : fund.id === fundId || (action === 'reallocation' && fund.id === toFundId)),
  )

  // LIVE PREVIEWS (all screen sizes — decided 2026-11-13), from what the
  // drawer already holds: the funds' holdings and the allocation.
  //
  // What the source is left at, and for a move or transfer what the other
  // side becomes. A move or transfer past what's there is the schema's
  // error under the amount, so its preview waits until it fits.
  const afterLines: AfterLine[] = []
  if (available !== null && amountCents > 0 && action !== 'adjustment') {
    const left = available - amountCents
    if (action === 'expense') {
      afterLines.push({ label: fundName(fundId), cents: left })
    } else if (left >= 0 && action === 'reallocation') {
      afterLines.push({ label: fundName(fundId), cents: left })
      if (toFundId && toHome) {
        afterLines.push({ label: fundName(toFundId), cents: held(toHome, toFundId) + amountCents })
      }
    } else if (left >= 0 && action === 'transfer') {
      afterLines.push({ label: `${walletName(walletId)} · ${fundName(fundId)}`, cents: left })
      if (toWalletId) {
        afterLines.push({
          label: `${walletName(toWalletId)} · ${fundName(fundId)}`,
          cents: held(toWalletId, fundId) + amountCents,
        })
      }
    }
  }

  // How an auto-split income will land. An edit of one that was already
  // split keeps its OWN proportions — the API re-splits by its old legs'
  // cents, in their order — so the preview does the same; otherwise it is
  // today's allocation, in its order (ties go to the first).
  const colors = useMemo(() => fundColors(funds), [funds])
  const split = (() => {
    if (action !== 'income' || !autoAllocate || amountCents <= 0) return null
    const weights =
      wasAutoSplit && editing
        ? editing.map((leg) => ({
            key: { fundId: leg.fund_id ?? '', name: leg.fund_name ?? 'Allocation' },
            weight: centsOf(leg.amount),
          }))
        : rules.map((rule) => ({
            key: { fundId: rule.fund_id, name: rule.fund_name },
            weight: rule.percentage,
          }))
    if (weights.length === 0) return null
    const totalWeight = weights.reduce((sum, w) => sum + w.weight, 0)
    return splitByWeight(amountCents, weights).map(({ key, cents }, index) => ({
      ...key,
      wallet: homeOf(key.fundId) ? walletName(homeOf(key.fundId)) : '',
      cents,
      percent: Math.round((weights[index].weight / totalWeight) * 100),
    }))
  })()

  const walletOptions: PickerOption[] = pickable.wallets.map((w) => ({
    value: w.id,
    label: w.name,
    icon: <WalletAvatar wallet={w} size="xs" />,
  }))

  const onSubmit = handleSubmit((values) => {
    if (!action) return
    const common = {
      amount: values.amount,
      date: values.date,
      // Snapped once more here: submitting from the keypad can send the form
      // without the note field ever blurring.
      note: snapNote(values.note, noteSuggestions) || undefined,
    }
    const done = {
      onSuccess: (entries: Transaction[]) => {
        toast.success(action === 'adjustment' ? 'Saved.' : confirmation(action, entries))
        onRecorded?.(action, entries)
        onOpenChange(false)
      },
    }
    // An edit is the same body, sent to the action's own edit endpoint.
    const saveEdit = (input: IncomeInput | ExpenseInput | ReallocationInput | TransferInput) =>
      editing &&
      editAction.mutate(
        { action, groupId: editing[0].group_id, input },
        {
          onSuccess: () => {
            toast.success('Changes saved.')
            onOpenChange(false)
          },
        },
      )

    // Said only for Unallocated money; an allocation has its own wallet.
    const inWallet =
      values.fund_id === unallocated?.id && values.wallet_id ? { wallet_id: values.wallet_id } : {}

    if (action === 'income') {
      const input: IncomeInput = values.auto_allocate
        ? { ...common, auto_allocate: true }
        : { ...common, ...inWallet, fund_id: values.fund_id }
      if (editing) saveEdit(input)
      else if (via) via.submit(input)
      else recordIncome.mutate(input, done)
    } else if (action === 'expense' || action === 'adjustment') {
      const input: ExpenseInput | AdjustmentInput = {
        ...common,
        ...inWallet,
        fund_id: values.fund_id,
      }
      if (editing) saveEdit(input)
      else if (via) via.submit(input)
      // Only ever edited: nothing records an adjustment from here.
      else if (action === 'expense') recordExpense.mutate(input, done)
    } else if (action === 'reallocation') {
      const input: ReallocationInput = {
        ...common,
        ...inWallet,
        from_fund_id: values.fund_id,
        to_fund_id: values.to_fund_id,
      }
      if (editing) saveEdit(input)
      else if (via) via.submit(input)
      else reallocate.mutate(input, done)
    } else {
      const input: TransferInput = {
        ...common,
        from_wallet_id: values.wallet_id,
        to_wallet_id: values.to_wallet_id,
        fund_id: values.fund_id,
      }
      if (editing) saveEdit(input)
      else if (via) via.submit(input)
      else transfer.mutate(input, done)
    }
  })

  const onFundPicked = (id: string) => {
    // A move can't end where it starts.
    if (id === toFundId) setValue('to_fund_id', '')
    // Unallocated was picked: start on the wallet holding most of it.
    if (id !== unallocated?.id || preset?.walletId) return
    setValue(
      'wallet_id',
      unallocated.holdings[0]?.wallet_id ?? (activeWallets.length === 1 ? activeWallets[0].id : ''),
    )
  }

  return (
    <Drawer open={open} onOpenChange={onOpenChange} showSwipeHandle>
      <DrawerContent>
        <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
          <DrawerHeader>
            <DrawerTitle>{title}</DrawerTitle>
            <DrawerDescription>
              {via
                ? via.description
                : editing
                  ? 'Changes this entry in place. Balances adjust by the difference.'
                  : action === 'income'
                    ? 'Money that came in, and where it goes.'
                    : action === 'expense'
                      ? 'Money spent from one of your allocations.'
                      : action === 'reallocation'
                        ? 'Change what money is for.'
                        : 'Move unallocated money between wallets.'}
            </DrawerDescription>
          </DrawerHeader>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
            {mutation.isError && (
              <Alert variant="destructive">
                <AlertDescription>{getApiErrorMessage(mutation.error)}</AlertDescription>
              </Alert>
            )}

            {activeWallets.length === 0 ? (
              <Alert>
                <AlertDescription>
                  Add a wallet first —{' '}
                  <Link to="/wallets" className="font-medium text-primary hover:underline">
                    go to Wallets
                  </Link>
                  .
                </AlertDescription>
              </Alert>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  {!splitting && action !== 'transfer' && (
                    <FormPicker
                      control={control}
                      name="fund_id"
                      label={action === 'reallocation' ? 'From allocation' : 'Allocation'}
                      placeholder="Choose an allocation"
                      options={fromOptions}
                      error={errors.fund_id}
                      onPicked={onFundPicked}
                      emptyText={
                        action === 'reallocation' ? 'No allocation holds any money.' : undefined
                      }
                    />
                  )}

                  {asksWallet && (
                    <FormPicker
                      control={control}
                      name="wallet_id"
                      label={action === 'transfer' ? 'From wallet' : 'Wallet'}
                      placeholder="Choose a wallet"
                      options={walletOptions}
                      error={errors.wallet_id}
                    />
                  )}

                  {action === 'transfer' && (
                    <FormPicker
                      control={control}
                      name="to_wallet_id"
                      label="To wallet"
                      placeholder="Choose a wallet"
                      options={walletOptions.filter((w) => w.value !== pickedWalletId)}
                      error={errors.to_wallet_id}
                    />
                  )}

                  {action === 'reallocation' && (
                    <FormPicker
                      control={control}
                      name="to_fund_id"
                      label="To allocation"
                      placeholder="Choose an allocation"
                      options={toOptions}
                      error={errors.to_fund_id}
                    />
                  )}
                </div>

                {homeless.length > 0 && (
                  <Alert>
                    <AlertDescription>
                      Choose a wallet first for{' '}
                      {homeless.map((fund, index) => (
                        <span key={fund.id}>
                          {index > 0 && ', '}
                          <Link
                            to={`/allocations/${fund.id}`}
                            onClick={() => onOpenChange(false)}
                            className="font-medium text-primary hover:underline"
                          >
                            {fund.name}
                          </Link>
                        </span>
                      ))}
                      .
                    </AlertDescription>
                  </Alert>
                )}

                {/* Where it really is: the one thing the form doesn't ask. */}
                {!splitting && !asksWallet && walletId && action !== 'reallocation' && (
                  <p className="-mt-1 text-sm text-muted-foreground">
                    {isDebit ? 'From' : 'Into'} {walletName(walletId)}
                  </p>
                )}
                {action === 'reallocation' && walletId && toHome && (
                  <p className="-mt-1 text-sm text-muted-foreground">
                    {walletId === toHome
                      ? `Stays in ${walletName(walletId)}.`
                      : `These are in different wallets. Send the real money from ${walletName(walletId)} to ${walletName(toHome)} too.`}
                  </p>
                )}

                {/* Right under the picker it describes; it follows the
                    amount as it's typed. */}
                {afterLines.length > 0 && <AfterPreview lines={afterLines} />}

                {action === 'income' && (
                  <label className="flex items-center gap-3 card-surface p-3">
                    <span className="flex-1">
                      <span className="block text-sm font-medium">Auto-allocate</span>
                      <span className="block text-xs text-muted-foreground">
                        {wasAutoSplit ? (
                          // Re-split in the same proportions as before, not
                          // by today's allocation — say so.
                          `Keeps its split: ${splitSummary(editing ?? [])}`
                        ) : rules.length === 0 ? (
                          <>
                            No income split yet —{' '}
                            <Link
                              to="/profile/income-split"
                              className="font-medium text-primary hover:underline"
                            >
                              set one up
                            </Link>
                          </>
                        ) : (
                          rules.map((rule) => `${rule.fund_name} ${rule.percentage}%`).join(' · ')
                        )}
                      </span>
                    </span>
                    <Controller
                      control={control}
                      name="auto_allocate"
                      render={({ field }) => (
                        <Switch
                          checked={field.value}
                          disabled={rules.length === 0 && !wasAutoSplit}
                          onCheckedChange={(checked) => {
                            field.onChange(checked)
                            if (checked) setValue('fund_id', '')
                          }}
                        />
                      )}
                    />
                  </label>
                )}

                <Controller
                  control={control}
                  name="amount"
                  render={({ field }) => (
                    <AmountPad
                      value={field.value}
                      onChange={field.onChange}
                      invalid={Boolean(errors.amount)}
                      hint={
                        errors.amount?.message ??
                        (available !== null
                          ? `Available: ${formatMoney(available / 100)}`
                          : undefined)
                      }
                    />
                  )}
                />

                {split && <SplitPreview totalCents={amountCents} shares={split} colors={colors} />}

                <div className="grid grid-cols-[1fr_auto] gap-2">
                  <Controller
                    control={control}
                    name="note"
                    render={({ field }) => (
                      <NoteField
                        action={action}
                        value={field.value}
                        onChange={field.onChange}
                        placeholder={via?.notePlaceholder}
                      />
                    )}
                  />
                  <Controller
                    control={control}
                    name="date"
                    render={({ field }) => (
                      <DatePicker
                        label="Date"
                        compact
                        value={field.value}
                        onChange={field.onChange}
                        invalid={Boolean(errors.date)}
                        className="w-auto"
                      />
                    )}
                  />
                </div>
                <FieldError errors={[errors.note, errors.date]} />
              </>
            )}
          </div>

          <DrawerFooter className="pt-2">
            <Button
              type="submit"
              size="lg"
              className="h-11"
              disabled={mutation.isPending || activeWallets.length === 0 || homeless.length > 0}
            >
              {mutation.isPending && <Loader2 className="animate-spin" />}
              {mutation.isPending
                ? 'Saving…'
                : via
                  ? via.submitLabel
                  : editing
                    ? 'Save changes'
                    : recordingMeta?.submit}
              {!mutation.isPending && amount && ` · ${formatMoney(amount)}`}
            </Button>
          </DrawerFooter>
        </form>
      </DrawerContent>
    </Drawer>
  )
}
