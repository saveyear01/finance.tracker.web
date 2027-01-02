import { formatMoney } from '@/lib/money'
import type { Pending } from '@/lib/offline/sync'

type Label = string | { POST?: string; PUT?: string; PATCH?: string; DELETE?: string }

/** The first match wins, so the longer paths come first. */
const LABELS: [RegExp, Label][] = [
  [/^\/transactions\/income\//, { POST: 'Income', PUT: 'Edited income' }],
  [/^\/transactions\/expense\//, { POST: 'Expense', PUT: 'Edited expense' }],
  [/^\/transactions\/reallocation\//, { POST: 'Move', PUT: 'Edited move' }],
  [/^\/transactions\/transfer\//, { POST: 'Transfer', PUT: 'Edited transfer' }],
  [/^\/transactions\/adjustment\//, 'Edited adjustment'],
  [/^\/transactions\//, 'Deleted entry'],
  [/^\/wallets\/[^/]+\/logo\//, { PUT: 'Wallet logo', DELETE: 'Removed wallet logo' }],
  [/^\/wallets\/[^/]+\/restore\//, 'Restored wallet'],
  [/^\/wallets\//, { POST: 'New wallet', PUT: 'Edited wallet', DELETE: 'Archived wallet' }],
  [/^\/funds\/[^/]+\/restore\//, 'Restored allocation'],
  [/^\/funds\/[^/]+\/wallet\//, "Allocation's wallet"],
  [/^\/funds\/[^/]+\/in-total\//, "Home's total"],
  [
    /^\/funds\//,
    { POST: 'New allocation', PUT: 'Renamed allocation', DELETE: 'Archived allocation' },
  ],
  [/^\/allocation-rules\//, 'Income split'],
  [/^\/upcoming-expenses\/[^/]+\/payments\//, 'Bill payment'],
  [/^\/upcoming-expenses\/[^/]+\/skips\//, { POST: 'Skipped bill', DELETE: 'Undid a skip' }],
  [/^\/upcoming-expenses\//, { POST: 'New bill', PUT: 'Edited bill', DELETE: 'Deleted bill' }],
  [/^\/debts\/order\//, 'Debt priority'],
  [/^\/debts\/[^/]+\/payments\//, 'Debt payment'],
  [
    /^\/debts\/[^/]+\/rates\//,
    { POST: 'New interest rate', PUT: 'Edited interest rate', DELETE: 'Deleted interest rate' },
  ],
  [
    /^\/debts\/[^/]+\/charges\//,
    { POST: 'New charge', PUT: 'Edited charge', DELETE: 'Deleted charge' },
  ],
  [/^\/debts\//, { POST: 'New debt', PUT: 'Edited debt', DELETE: 'Deleted debt' }],
  [/^\/reminders\/[^/]+\/done\//, { POST: 'Reminder done', DELETE: 'Reminder not done' }],
  [/^\/reminders\/[^/]+\/snoozes\//, 'Snoozed reminder'],
  [
    /^\/reminders\//,
    { POST: 'New reminder', PUT: 'Edited reminder', DELETE: 'Deleted reminder' },
  ],
  [/^\/savings\/[^/]+\/put-ins\//, { POST: 'Put into a saving', DELETE: 'Took out of a saving' }],
  [/^\/savings\//, { POST: 'New saving', PUT: 'Edited saving', DELETE: 'Deleted saving' }],
  [/^\/users\/me\//, 'Your profile'],
]

/** What a waiting change was, in the user's words: "Expense", "₱500.00 · Food". */
export function describeChange({ command }: Pending): { title: string; detail: string } {
  const label = LABELS.find(([pattern]) => pattern.test(command.path))?.[1]
  const title =
    typeof label === 'string'
      ? label
      : (label?.[command.method as keyof typeof label] ?? 'Change')

  const body = (command.body ?? {}) as Record<string, unknown>
  const action = (body.action ?? {}) as Record<string, unknown>
  const amount = body.amount ?? action.amount ?? body.principal ?? body.target
  const words = body.note || body.name || body.title || body.purpose || action.note
  const made = new Date(command.at).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
  return {
    title,
    detail: [amount ? formatMoney(String(amount)) : null, words, made].filter(Boolean).join(' · '),
  }
}
