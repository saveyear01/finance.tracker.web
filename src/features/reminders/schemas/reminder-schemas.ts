import { z } from 'zod'

const custom = (ctx: z.RefinementCtx, path: string, message: string) =>
  ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [path] })

/** Adding or editing a reminder. The API is the authority; this shows
 * mistakes next to their field instead of as a 422. */
export const reminderSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Say what to remember.')
      .max(100, 'Keep it under 100 characters.'),
    due_date: z.string().min(1, 'Choose a date.'),
    /** "HH:MM", or '' for any time that day. */
    due_time: z.string(),
    recurrence: z.enum(['none', 'weekly', 'monthly', 'yearly']),
    /** Optional: '' for none. */
    amount: z.string(),
    notify: z.enum(['none', 'on_day', 'day_before']),
    note: z.string().max(500, 'Keep the note under 500 characters.'),
    kind: z.enum(['none', 'expense', 'income', 'reallocation', 'transfer', 'debt_payment']),
    wallet_id: z.string(),
    fund_id: z.string(),
    to_wallet_id: z.string(),
    to_fund_id: z.string(),
    debt_id: z.string(),
    auto_allocate: z.boolean(),
  })
  .superRefine((values, ctx) => {
    if (values.amount && !(Number(values.amount) > 0)) {
      custom(ctx, 'amount', 'Enter an amount above zero, or leave it empty.')
    }
    const kind = values.kind
    if (kind === 'none') return
    if (!(kind === 'income' && values.auto_allocate) && !values.fund_id) {
      custom(ctx, 'fund_id', 'Choose an allocation.')
    }
    if (kind === 'reallocation') {
      if (!values.to_fund_id) custom(ctx, 'to_fund_id', 'Choose where it moves to.')
      else if (values.to_fund_id === values.fund_id) {
        custom(ctx, 'to_fund_id', 'Choose two different allocations.')
      }
    }
    if (kind === 'transfer') {
      if (!values.wallet_id) custom(ctx, 'wallet_id', 'Choose a wallet.')
      if (!values.to_wallet_id) custom(ctx, 'to_wallet_id', 'Choose where it goes.')
      else if (values.to_wallet_id === values.wallet_id) {
        custom(ctx, 'to_wallet_id', 'Choose two different wallets.')
      }
    }
    if (kind === 'debt_payment' && !values.debt_id) custom(ctx, 'debt_id', 'Choose the debt.')
  })

export type ReminderFormValues = z.infer<typeof reminderSchema>
