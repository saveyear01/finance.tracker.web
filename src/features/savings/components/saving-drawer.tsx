import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { MAX_TIMES, planAmounts } from '@engine/savings-plan'
import { Loader2 } from 'lucide-react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { toast } from 'sonner'

import { DatePicker } from '@/components/date-picker'
import { SegmentedControl, type SegmentOption } from '@/components/segmented-control'
import { Stepper } from '@/components/stepper'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Drawer,
  DrawerContent,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { env } from '@/config/env'
import { getApiErrorMessage } from '@/lib/api-client'

import { useCreateSaving, useUpdateSaving } from '../hooks/use-savings'
import { formatWhole, quickTimes } from '../lib/saving-meta'
import { savingSchema, type SavingFormValues } from '../schemas/saving-schemas'
import type { Saving, SavingVisibility } from '../types'
import { PlanPicker } from './plan-picker'

const STEPS = ['Details', 'Amounts']
const DETAILS: (keyof SavingFormValues)[] = [
  'purpose',
  'description',
  'target',
  'use_on',
  'kept_in',
  'visibility',
]
const WHO: SegmentOption<SavingVisibility>[] = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'me', label: 'Only me' },
]
const FIELD = 'h-11 text-base md:text-sm'
const SYMBOL =
  new Intl.NumberFormat('en-US', { style: 'currency', currency: env.CURRENCY })
    .formatToParts(0)
    .find((part) => part.type === 'currency')?.value ?? ''

/** Only the digits before any decimal point, with no zeros in front. */
const digits = (typed: string) => typed.split('.')[0].replace(/\D/g, '').replace(/^0+/, '').slice(0, 10)

function valuesFor(saving: Saving | null): SavingFormValues {
  if (!saving) {
    return {
      purpose: '',
      description: '',
      target: '',
      use_on: '',
      kept_in: '',
      visibility: 'everyone',
      times: '',
      smallest: '',
      spread: 'climb',
    }
  }
  // The amounts still open, as the plan that would fill what's left.
  const open = Math.max(1, saving.amounts.length - saving.count_in)
  const fits = Math.max(1, Math.floor(Number(saving.remaining) / open))
  return {
    purpose: saving.purpose,
    description: saving.description ?? '',
    target: String(Number(saving.target)),
    use_on: saving.use_on,
    kept_in: saving.kept_in ?? '',
    visibility: saving.visibility,
    times: String(open),
    smallest: String(Math.min(Number(saving.smallest), fits)),
    spread: saving.spread,
  }
}

function Labelled({ id, label, optional, error, children }: {
  id: string
  label: string
  optional?: boolean
  error?: { message?: string }
  children: ReactNode
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label} {optional && <span className="text-muted-foreground">(optional)</span>}
      </label>
      {children}
      <FieldError errors={[error]} />
    </div>
  )
}

/** A whole number with thousands commas; money wears the currency sign. */
function WholeField({ id, value, onChange, money = false, placeholder, invalid }: {
  id: string
  value: string
  onChange: (value: string) => void
  money?: boolean
  placeholder: string
  invalid?: boolean
}) {
  return (
    <div className="relative">
      {money && (
        <span className="pointer-events-none absolute inset-y-0 left-3 grid place-items-center text-muted-foreground">
          {SYMBOL}
        </span>
      )}
      <Input
        id={id}
        inputMode="numeric"
        autoComplete="off"
        placeholder={placeholder}
        className={`${FIELD} font-semibold tabular-nums ${money ? 'pl-7' : ''}`}
        aria-invalid={invalid}
        value={value && Number(value).toLocaleString('en-US')}
        onChange={(event) => onChange(digits(event.target.value))}
      />
    </div>
  )
}

/**
 * Start a saving, or change one (mockup `design/savings.html`), in two steps:
 * what it is, then the amounts. Changing one can stop at the first step — the
 * amounts are only worked out again when the goal changes or when asked to,
 * so fixing a typo never reshuffles them. What's already in always stays.
 */
export function SavingDrawer({
  open,
  saving,
  onOpenChange,
  onSaved,
}: {
  open: boolean
  /** The saving being changed; null to start one. */
  saving: Saving | null
  onOpenChange: (open: boolean) => void
  onSaved?: (saving: Saving) => void
}) {
  const create = useCreateSaving()
  const update = useUpdateSaving()
  const mutation = saving ? update : create
  const [step, setStep] = useState(0)
  const schema = useMemo(() => savingSchema(saving), [saving])
  const {
    register,
    control,
    handleSubmit,
    reset,
    setValue,
    trigger,
    formState: { errors },
  } = useForm<SavingFormValues>({
    resolver: zodResolver(schema),
    // So a message under a field goes as soon as the field is put right.
    mode: 'onChange',
    defaultValues: valuesFor(null),
  })
  const values = useWatch({ control }) as SavingFormValues

  // The drawer stays mounted between openings; start over each time.
  useEffect(() => {
    if (!open) return
    reset(valuesFor(saving))
    setStep(0)
    // Only on opening: a sync arriving mid-edit must not wipe what was typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reset])

  const close = (next: boolean) => {
    if (!next) {
      create.reset()
      update.reset()
    }
    onOpenChange(next)
  }

  const goal = Number(values.target) - Number(saving?.saved ?? 0)
  const times = Number(values.times)
  const smallest = Number(values.smallest)
  const ready = planAmounts(goal, times, smallest, values.spread) !== null
  const canKeepAmounts = saving !== null && Number(values.target) === Number(saving.target)

  const save = (withPlan: boolean) =>
    handleSubmit((form) => {
      const input = {
        purpose: form.purpose,
        description: form.description.trim() || null,
        target: form.target,
        use_on: form.use_on,
        kept_in: form.kept_in.trim() || null,
        visibility: form.visibility,
        plan: withPlan
          ? { times: Number(form.times), smallest: form.smallest, spread: form.spread }
          : null,
      }
      const done = {
        onSuccess: (saved: Saving) => {
          toast.success(saving ? 'Changes saved.' : 'Saving started. Pick your first amount.')
          close(false)
          onSaved?.(saved)
        },
      }
      if (saving) update.mutate({ id: saving.id, input }, done)
      else create.mutate(input, done)
    })

  const toAmounts = async () => {
    if (await trigger(DETAILS)) setStep(1)
  }
  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (step === 1) {
      if (ready) void save(true)()
    } else if (canKeepAmounts) void save(false)()
    else void toAmounts()
  }

  const pending = mutation.isPending
  const saveLabel = (label: string) => (
    <>
      {pending && <Loader2 className="animate-spin" />}
      {pending ? 'Saving…' : label}
    </>
  )
  const secondary = (label: string, onClick: () => void) => (
    <Button
      type="button"
      variant="outline"
      size="lg"
      className="h-11"
      disabled={pending}
      onClick={onClick}
    >
      {label}
    </Button>
  )

  return (
    <Drawer open={open} onOpenChange={close} showSwipeHandle>
      <DrawerContent size="wide">
        <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
          <DrawerHeader>
            <DrawerTitle>
              {step === 1
                ? saving?.count_in
                  ? `Amounts for the ${formatWhole(goal)} left`
                  : `Amounts for ${formatWhole(goal)}`
                : saving
                  ? 'Change saving'
                  : 'New saving'}
            </DrawerTitle>
          </DrawerHeader>
          <div className="px-4 pt-3 lg:px-6">
            <Stepper steps={STEPS} current={step} />
          </div>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 lg:px-6">
            {mutation.isError && (
              <Alert variant="destructive">
                <AlertDescription>{getApiErrorMessage(mutation.error)}</AlertDescription>
              </Alert>
            )}

            {step === 0 ? (
              <>
                <Labelled id="saving-purpose" label="What is it for?" error={errors.purpose}>
                  <Input
                    id="saving-purpose"
                    placeholder="Japan trip"
                    autoComplete="off"
                    className={FIELD}
                    aria-invalid={Boolean(errors.purpose)}
                    {...register('purpose')}
                  />
                </Labelled>
                <Labelled
                  id="saving-description"
                  label="Description"
                  optional
                  error={errors.description}
                >
                  <textarea
                    id="saving-description"
                    rows={2}
                    placeholder="Anything worth remembering about it"
                    className="block w-full rounded-lg border border-input bg-transparent px-3 py-2.5 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm dark:bg-input/30"
                    aria-invalid={Boolean(errors.description)}
                    {...register('description')}
                  />
                </Labelled>
                <div className="grid grid-cols-2 items-start gap-3">
                  <Labelled id="saving-target" label="Amount to hit" error={errors.target}>
                    <Controller
                      control={control}
                      name="target"
                      render={({ field }) => (
                        <WholeField
                          id="saving-target"
                          money
                          placeholder="30,000"
                          value={field.value}
                          onChange={field.onChange}
                          invalid={Boolean(errors.target)}
                        />
                      )}
                    />
                  </Labelled>
                  <Labelled id="saving-use-on" label="When you'll use it" error={errors.use_on}>
                    <Controller
                      control={control}
                      name="use_on"
                      render={({ field }) => (
                        <DatePicker
                          id="saving-use-on"
                          compact
                          value={field.value}
                          onChange={field.onChange}
                          invalid={Boolean(errors.use_on)}
                        />
                      )}
                    />
                  </Labelled>
                </div>
                <Labelled
                  id="saving-kept-in"
                  label="Where you'll keep it"
                  optional
                  error={errors.kept_in}
                >
                  <Input
                    id="saving-kept-in"
                    placeholder="BDO savings, or an envelope at home"
                    autoComplete="off"
                    className={FIELD}
                    aria-invalid={Boolean(errors.kept_in)}
                    {...register('kept_in')}
                  />
                </Labelled>
                {(!saving || saving.is_mine) && (
                  <div className="space-y-1.5">
                    <p className="text-sm font-medium" aria-hidden="true">
                      Who can see it
                    </p>
                    <Controller
                      control={control}
                      name="visibility"
                      render={({ field }) => (
                        <SegmentedControl
                          label="Who can see it"
                          value={field.value}
                          onChange={field.onChange}
                          options={WHO}
                        />
                      )}
                    />
                    <p className="text-xs text-muted-foreground" aria-live="polite">
                      {values.visibility === 'me'
                        ? 'Nobody else will see it, here or on Home.'
                        : 'Everyone in your household can see it and add to it.'}
                    </p>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 items-start gap-3">
                    <Labelled id="saving-times" label="How many times?">
                      <Controller
                        control={control}
                        name="times"
                        render={({ field }) => (
                          <WholeField
                            id="saving-times"
                            placeholder="50"
                            value={field.value}
                            onChange={field.onChange}
                            invalid={times > MAX_TIMES}
                          />
                        )}
                      />
                      {times > MAX_TIMES && (
                        <FieldError>{MAX_TIMES} times is the most you can set.</FieldError>
                      )}
                    </Labelled>
                    <Labelled id="saving-smallest" label="Smallest amount">
                      <Controller
                        control={control}
                        name="smallest"
                        render={({ field }) => (
                          <WholeField
                            id="saving-smallest"
                            money
                            placeholder="200"
                            value={field.value}
                            onChange={field.onChange}
                          />
                        )}
                      />
                    </Labelled>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {quickTimes(values.use_on).map((quick) => (
                      <Button
                        key={quick.label}
                        type="button"
                        variant={quick.times === times ? 'default' : 'outline'}
                        size="sm"
                        className="h-9 rounded-full px-3.5 tabular-nums"
                        aria-pressed={quick.times === times}
                        onClick={() => setValue('times', String(quick.times))}
                      >
                        {quick.label} · {quick.times}
                      </Button>
                    ))}
                  </div>
                </div>
                <PlanPicker
                  goal={goal}
                  times={times}
                  smallest={smallest}
                  spread={values.spread}
                  useOn={values.use_on}
                  onTimes={(next) => setValue('times', String(next))}
                  onSmallest={(next) => setValue('smallest', String(next))}
                  onSpread={(next) => setValue('spread', next)}
                />
              </>
            )}
          </div>

          {/* Primary action first, nearest the thumb. */}
          <DrawerFooter className="pt-2">
            {step === 1 ? (
              <>
                <Button type="submit" size="lg" className="h-11" disabled={pending || !ready}>
                  {saveLabel(saving ? 'Save changes' : 'Start saving')}
                </Button>
                {secondary('Back', () => setStep(0))}
              </>
            ) : canKeepAmounts ? (
              <>
                <Button type="submit" size="lg" className="h-11" disabled={pending}>
                  {saveLabel('Save changes')}
                </Button>
                {secondary('Change the amounts', () => void toAmounts())}
              </>
            ) : (
              <>
                <Button type="submit" size="lg" className="h-11">
                  Next: the amounts
                </Button>
                {secondary('Cancel', () => close(false))}
              </>
            )}
          </DrawerFooter>
        </form>
      </DrawerContent>
    </Drawer>
  )
}
