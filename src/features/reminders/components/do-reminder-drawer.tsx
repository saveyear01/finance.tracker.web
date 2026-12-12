import { toast } from 'sonner'

import { ActionDrawer, localToday, type ActionVia, type ViaInput } from '@/features/transactions'

import { useMarkDone } from '../hooks/use-reminders'
import { recordedText, shortDate } from '../lib/reminder-meta'
import type { DoneAction, Reminder } from '../types'

/** A stored amount as the keypad would have typed it: "1500", "1500.50". */
function asTyped(amount: string | null): string {
  if (!amount) return ''
  const cents = Math.round(Number(amount) * 100)
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2)
}

/**
 * Record what a reminder is for — with the very drawer Home records in
 * (`ActionDrawer` through `via`), filled in from the reminder: its amount,
 * wallets and allocations, all still changeable. Submitting sends the entry
 * to the reminder's own endpoint, which records it and marks the date done
 * in one go. A debt payment is an expense form whose entry pays the debt.
 */
export function DoReminderDrawer({
  reminder,
  onOpenChange,
}: {
  /** The reminder being recorded, or null when the drawer is shut. */
  reminder: Reminder | null
  onOpenChange: (open: boolean) => void
}) {
  const markDone = useMarkDone()
  const action = reminder?.action
  const current = reminder?.current

  const via: ActionVia | null =
    reminder && action && current
      ? {
          title: reminder.title,
          description:
            (action.kind === 'debt_payment' && action.debt_name
              ? `Pays ${action.debt_name}. `
              : '') + 'Recording it marks the reminder done.',
          submitLabel: action.kind === 'debt_payment' ? 'Pay' : 'Record',
          amount: asTyped(reminder.amount),
          notePlaceholder: reminder.title,
          prefill: {
            walletId: action.wallet_id ?? undefined,
            fundId: action.fund_id ?? undefined,
            toWalletId: action.to_wallet_id ?? undefined,
            toFundId: action.to_fund_id ?? undefined,
            autoAllocate: action.kind === 'income' ? action.auto_allocate : undefined,
          },
          mutation: markDone,
          submit: (input: ViaInput) => {
            const dated = { ...input, date: input.date ?? localToday() }
            const done = (
              action.kind === 'debt_payment'
                ? { kind: 'debt_payment', debt_id: action.debt_id ?? '', ...dated }
                : { kind: action.kind, ...dated }
            ) as DoneAction
            markDone.mutate(
              { id: reminder.id, input: { due_date: current.due_date, action: done }, today: localToday() },
              {
                onSuccess: (next) => {
                  const recorded = next.recent_done.find((d) => d.due_date === current.due_date)?.recorded
                  toast.success(
                    [
                      recorded ? recordedText(recorded) : 'Recorded',
                      next.current ? `next on ${shortDate(next.current.shows_on)}` : 'done',
                    ].join(' · '),
                  )
                  onOpenChange(false)
                },
              },
            )
          },
        }
      : null

  const drawerAction = !action
    ? null
    : action.kind === 'debt_payment'
      ? 'expense'
      : action.kind

  return (
    <ActionDrawer action={via ? drawerAction : null} via={via} onOpenChange={onOpenChange} />
  )
}
