import { MAX_TARGET, MAX_TIMES } from '@engine/savings-plan'
import { z } from 'zod'

import { localToday } from '@/features/transactions'

import { formatWhole } from '../lib/saving-meta'
import type { Saving } from '../types'

/** What the form holds. The numbers stay as typed: digits, or blank. */
export const savingSchema = (saving: Saving | null) =>
  z
    .object({
      purpose: z
        .string()
        .trim()
        .min(1, "Say what it's for.")
        .max(100, 'Keep it under 100 characters.'),
      description: z.string().max(500, 'Keep it under 500 characters.'),
      target: z.string(),
      use_on: z.string().min(1, 'Pick a date.'),
      kept_in: z.string().max(100, 'Keep it under 100 characters.'),
      visibility: z.enum(['everyone', 'me']),
      times: z.string(),
      smallest: z.string(),
      spread: z.enum(['equal', 'climb', 'small']),
    })
    .superRefine((values, ctx) => {
      const refuse = (path: string, message: string) =>
        ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [path] })
      const target = Number(values.target)
      const saved = Number(saving?.saved ?? 0)
      if (!(target > 0)) refuse('target', 'Enter an amount.')
      else if (target > MAX_TARGET) refuse('target', 'That amount is too large.')
      else if (saving && target <= saved) {
        refuse('target', `It has to be more than the ${formatWhole(saved)} already in.`)
      }
      // A date already passed may stay while something else is changed.
      if (values.use_on && values.use_on !== saving?.use_on && values.use_on <= localToday()) {
        refuse('use_on', 'Pick a day after today.')
      }
      if (Number(values.times) > MAX_TIMES) {
        refuse('times', `${MAX_TIMES} times is the most you can set.`)
      }
    })

export type SavingFormValues = z.infer<ReturnType<typeof savingSchema>>
