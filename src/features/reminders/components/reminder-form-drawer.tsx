import { useEffect } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { Loader2 } from 'lucide-react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { toast } from 'sonner'

import { sanitizeAmount } from '@/components/amount-pad'
import { DatePicker } from '@/components/date-picker'
import { FormPicker, type PickerOption } from '@/components/form-picker'
import { SegmentedControl, type SegmentOption } from '@/components/segmented-control'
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
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { env } from '@/config/env'
import { useAllocation } from '@/features/allocations'
import { useDebts } from '@/features/debts'
import { useFunds } from '@/features/funds'
import { localToday } from '@/features/transactions'
import { useWallets, WalletAvatar } from '@/features/wallets'
import { getApiErrorMessage } from '@/lib/api-client'

import { useCreateReminder, useUpdateReminder } from '../hooks/use-reminders'
import { repeatText } from '../lib/reminder-meta'
import { reminderSchema, type ReminderFormValues } from '../schemas/reminder-schemas'
import type { Notify, Recurrence, Reminder, ReminderActionKind, ReminderInput } from '../types'

const REPEAT_OPTIONS: SegmentOption<Recurrence>[] = [
  { value: 'none', label: 'Once' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'yearly', label: 'Yearly' },
]

const NOTIFY_OPTIONS: SegmentOption<Notify>[] = [
  { value: 'none', label: 'Off' },
  { value: 'on_day', label: 'On the day' },
  { value: 'day_before', label: 'Day before' },
]

type Kind = ReminderFormValues['kind']
const KIND_OPTIONS: SegmentOption<Kind>[] = [
  { value: 'none', label: 'Nothing' },
  { value: 'expense', label: 'Expense' },
  { value: 'income', label: 'Income' },
  { value: 'reallocation', label: 'Move' },
  { value: 'debt_payment', label: 'Pay debt' },
]

const SYMBOL =
  new Intl.NumberFormat('en-US', { style: 'currency', currency: env.CURRENCY })
    .formatToParts(0)
    .find((part) => part.type === 'currency')?.value ?? ''

function asTyped(amount: string | null): string {
  if (!amount) return ''
  const cents = Math.round(Number(amount) * 100)
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2)
}

function valuesFor(reminder: Reminder | null): ReminderFormValues {
  const action = reminder?.action
  return {
    title: reminder?.title ?? '',
    due_date: reminder?.due_date ?? localToday(),
    due_time: reminder?.due_time?.slice(0, 5) ?? '',
    recurrence: reminder?.recurrence ?? 'none',
    amount: asTyped(reminder?.amount ?? null),
    notify: reminder?.notify ?? 'on_day',
    note: reminder?.note ?? '',
    kind: action?.kind ?? 'none',
    wallet_id: action?.wallet_id ?? '',
    fund_id: action?.fund_id ?? '',
    to_wallet_id: action?.to_wallet_id ?? '',
    to_fund_id: action?.to_fund_id ?? '',
    debt_id: action?.debt_id ?? '',
    auto_allocate: action?.auto_allocate ?? false,
  }
}

function inputOf(values: ReminderFormValues): ReminderInput {
  const kind = values.kind
  return {
    title: values.title,
    due_date: values.due_date,
    due_time: values.due_time || null,
    recurrence: values.recurrence,
    amount: values.amount || null,
    notify: values.notify,
    note: values.note.trim() || undefined,
    action:
      kind === 'none'
        ? null
        : {
            kind: kind as ReminderActionKind,
            wallet_id: values.wallet_id || null,
            fund_id: kind === 'income' && values.auto_allocate ? null : values.fund_id || null,
            to_wallet_id: values.to_wallet_id || null,
            to_fund_id: values.to_fund_id || null,
            debt_id: values.debt_id || null,
            auto_allocate: kind === 'income' && values.auto_allocate,
          },
  }
}

/**
 * Add a reminder, or edit one — one step on every size: it is a handful of
 * short fields, and the amount (a note, often left empty) is typed rather
 * than given the keypad's screen.
 *
 * "Record something when it's done?" makes it carry an action: pick the kind,
 * then where from. Its button then opens that action filled in, and
 * recording it marks the reminder done. Editing the first date or the repeat
 * reshapes every date after it.
 */
export function ReminderFormDrawer({
  open,
  reminder,
  onOpenChange,
}: {
  open: boolean
  /** The reminder being edited; null to add one. */
  reminder: Reminder | null
  onOpenChange: (open: boolean) => void
}) {
  const create = useCreateReminder()
  const update = useUpdateReminder()
  const mutation = reminder ? update : create

  const { wallets } = useWallets()
  const { funds } = useFunds()
  const { debts } = useDebts()
  const { rules } = useAllocation()

  const {
    register,
    control,
    handleSubmit,
    reset,
    setValue,
    formState: { errors },
  } = useForm<ReminderFormValues>({
    resolver: zodResolver(reminderSchema),
    defaultValues: valuesFor(null),
  })
  const [kind, dueDate, recurrence, walletId, fundId, autoAllocate] = useWatch({
    control,
    name: ['kind', 'due_date', 'recurrence', 'wallet_id', 'fund_id', 'auto_allocate'],
  })

  // The drawer stays mounted between openings; start over each time.
  useEffect(() => {
    if (open) reset(valuesFor(reminder))
  }, [open, reminder, reset])

  const close = (next: boolean) => {
    if (!next) {
      create.reset()
      update.reset()
    }
    onOpenChange(next)
  }

  const onSubmit = handleSubmit((values) => {
    const input = inputOf(values)
    const today = localToday()
    const done = {
      onSuccess: () => {
        toast.success(reminder ? 'Changes saved.' : 'Reminder added.')
        close(false)
      },
    }
    if (reminder) update.mutate({ id: reminder.id, input, today }, done)
    else create.mutate({ input, today }, done)
  })

  const usesUnallocated = (id: string) =>
    kind === 'transfer' || reminder?.action?.fund_id === id || reminder?.action?.to_fund_id === id
  // An allocation has its own wallet; only these two have to say one.
  const asksWallet =
    kind === 'transfer' || Boolean(funds.find((f) => f.id === fundId)?.is_unallocated)
  // Transfers left the forms on 2027-01-02; one set up before can be kept.
  const kindOptions: SegmentOption<Kind>[] =
    reminder?.action?.kind === 'transfer'
      ? [...KIND_OPTIONS, { value: 'transfer', label: 'Transfer' }]
      : KIND_OPTIONS
  const walletOptions: PickerOption[] = wallets
    .filter((w) => w.archived_at === null)
    .map((w) => ({ value: w.id, label: w.name, icon: <WalletAvatar wallet={w} size="xs" /> }))
  const fundOptions: PickerOption[] = funds
    // Money with no purpose is not something to plan around; only a reminder
    // that already uses it still offers it.
    .filter((f) => f.archived_at === null && (!f.is_unallocated || usesUnallocated(f.id)))
    .map((f) => ({
      value: f.id,
      label: f.name,
      icon: f.wallet_id ? <WalletAvatar walletId={f.wallet_id} size="xs" /> : undefined,
    }))
  const debtOptions: PickerOption[] = debts.map((d) => ({
    value: d.id,
    label: d.name,
    detail: d.status === 'paid_off' ? 'Paid off' : undefined,
  }))

  return (
    <Drawer open={open} onOpenChange={close} showSwipeHandle>
      <DrawerContent size="wide">
        <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
          <DrawerHeader>
            <DrawerTitle>{reminder ? 'Edit reminder' : 'New reminder'}</DrawerTitle>
            <DrawerDescription>
              Something about money to remember. It moves no money by itself.
            </DrawerDescription>
          </DrawerHeader>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 lg:px-6">
            {mutation.isError && (
              <Alert variant="destructive">
                <AlertDescription>{getApiErrorMessage(mutation.error)}</AlertDescription>
              </Alert>
            )}

            <div className="space-y-1.5">
              <label htmlFor="reminder-title" className="text-sm font-medium">
                What
              </label>
              <Input
                id="reminder-title"
                placeholder="Pay credit card, Call the bank…"
                autoComplete="off"
                className="h-11 text-base md:text-sm"
                aria-invalid={Boolean(errors.title)}
                {...register('title')}
              />
              <FieldError errors={[errors.title]} />
            </div>

            <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-3">
              <div className="space-y-1.5">
                <label htmlFor="reminder-date" className="text-sm font-medium">
                  {recurrence === 'none' ? 'When' : 'First on'}
                </label>
                <Controller
                  control={control}
                  name="due_date"
                  render={({ field }) => (
                    <DatePicker
                      id="reminder-date"
                      value={field.value}
                      onChange={field.onChange}
                      invalid={Boolean(errors.due_date)}
                    />
                  )}
                />
                <FieldError errors={[errors.due_date]} />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="reminder-time" className="text-sm font-medium">
                  Time <span className="font-normal text-muted-foreground">· optional</span>
                </label>
                <Input
                  id="reminder-time"
                  type="time"
                  className="h-11 text-base md:text-sm"
                  {...register('due_time')}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-sm font-medium" aria-hidden="true">
                Repeats
              </p>
              <Controller
                control={control}
                name="recurrence"
                render={({ field }) => (
                  <SegmentedControl
                    label="Repeats"
                    value={field.value}
                    onChange={field.onChange}
                    options={REPEAT_OPTIONS}
                  />
                )}
              />
              {dueDate && recurrence !== 'none' && (
                <p className="text-xs text-muted-foreground" aria-live="polite">
                  {repeatText({ recurrence, due_date: dueDate })}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="reminder-amount" className="text-sm font-medium">
                Amount <span className="font-normal text-muted-foreground">· optional</span>
              </label>
              <Controller
                control={control}
                name="amount"
                render={({ field }) => (
                  <div className="relative">
                    <span className="pointer-events-none absolute inset-y-0 left-3 grid place-items-center text-muted-foreground">
                      {SYMBOL}
                    </span>
                    <Input
                      id="reminder-amount"
                      ref={field.ref}
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="0.00"
                      className="h-11 pl-7 font-semibold tabular-nums text-base md:text-sm"
                      aria-invalid={Boolean(errors.amount)}
                      value={field.value}
                      onChange={(event) => field.onChange(sanitizeAmount(event.target.value))}
                      onBlur={field.onBlur}
                    />
                  </div>
                )}
              />
              <p className="text-xs text-muted-foreground">
                Just for your eyes — it isn't owed and isn't counted anywhere.
              </p>
              <FieldError errors={[errors.amount]} />
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium" aria-hidden="true">
                Record something when it's done?
              </p>
              <Controller
                control={control}
                name="kind"
                render={({ field }) => (
                  <SegmentedControl
                    label="Record something when it's done?"
                    variant="chips"
                    value={field.value}
                    onChange={field.onChange}
                    options={kindOptions}
                  />
                )}
              />
              {kind === 'none' ? (
                <p className="text-xs text-muted-foreground">A plain reminder — you just tick it off.</p>
              ) : (
                <div className="space-y-3 rounded-xl bg-muted p-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    {kind === 'debt_payment' && (
                      <FormPicker
                        control={control}
                        name="debt_id"
                        label="Debt"
                        placeholder="Choose a debt"
                        options={debtOptions}
                        error={errors.debt_id}
                      />
                    )}
                    {asksWallet && (
                      <FormPicker
                        control={control}
                        name="wallet_id"
                        label={kind === 'transfer' ? 'From wallet' : 'Wallet'}
                        placeholder="Choose a wallet"
                        options={walletOptions}
                        error={errors.wallet_id}
                      />
                    )}
                    {kind === 'transfer' && (
                      <FormPicker
                        control={control}
                        name="to_wallet_id"
                        label="To wallet"
                        placeholder="Choose a wallet"
                        options={walletOptions.filter((w) => w.value !== walletId)}
                        error={errors.to_wallet_id}
                      />
                    )}
                    {!(kind === 'income' && autoAllocate) && (
                      <FormPicker
                        control={control}
                        name="fund_id"
                        label={kind === 'reallocation' ? 'From allocation' : 'Allocation'}
                        placeholder="Choose an allocation"
                        options={fundOptions}
                        error={errors.fund_id}
                      />
                    )}
                    {kind === 'reallocation' && (
                      <FormPicker
                        control={control}
                        name="to_fund_id"
                        label="To allocation"
                        placeholder="Choose an allocation"
                        options={fundOptions.filter((f) => f.value !== fundId)}
                        error={errors.to_fund_id}
                      />
                    )}
                  </div>
                  {kind === 'income' && (
                    <Controller
                      control={control}
                      name="auto_allocate"
                      render={({ field }) => (
                        <label className="flex items-center gap-3 rounded-lg bg-card p-3">
                          <span className="flex-1">
                            <span className="block text-sm font-medium">Split by Income split</span>
                            <span className="block text-xs text-muted-foreground">
                              {rules.length === 0
                                ? 'No income split yet.'
                                : rules.map((rule) => `${rule.fund_name} ${rule.percentage}%`).join(' · ')}
                            </span>
                          </span>
                          <Switch
                            checked={field.value}
                            disabled={rules.length === 0 && !field.value}
                            onCheckedChange={(checked: boolean) => {
                              field.onChange(checked)
                              if (checked) setValue('fund_id', '')
                            }}
                          />
                        </label>
                      )}
                    />
                  )}
                  <p className="text-xs text-muted-foreground">
                    Its button will open this filled in; recording it marks the reminder done.
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <p className="text-sm font-medium" aria-hidden="true">
                Notify
              </p>
              <Controller
                control={control}
                name="notify"
                render={({ field }) => (
                  <SegmentedControl
                    label="Notify"
                    value={field.value}
                    onChange={field.onChange}
                    options={NOTIFY_OPTIONS}
                  />
                )}
              />
              <p className="text-xs text-muted-foreground">
                Saved for when notifications arrive — nothing is sent yet.
              </p>
            </div>

            <div className="space-y-1.5">
              <Input
                placeholder="Add notes…"
                aria-label="Note"
                className="h-11 text-base md:text-sm"
                {...register('note')}
              />
              <FieldError errors={[errors.note]} />
            </div>
          </div>

          <DrawerFooter className="pt-2">
            <Button type="submit" size="lg" className="h-11" disabled={mutation.isPending}>
              {mutation.isPending && <Loader2 className="animate-spin" />}
              {mutation.isPending ? 'Saving…' : reminder ? 'Save changes' : 'Add reminder'}
            </Button>
            <Button type="button" size="lg" variant="outline" className="h-11" onClick={() => close(false)}>
              Cancel
            </Button>
          </DrawerFooter>
        </form>
      </DrawerContent>
    </Drawer>
  )
}
