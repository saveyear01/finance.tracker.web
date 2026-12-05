import { apiClient, unwrap } from '@/lib/api-client'

import type {
  ActionInput,
  EditableAction,
  ExpenseInput,
  IncomeInput,
  ReallocationInput,
  Transaction,
  TransactionPage,
  TransferInput, TransactionFilter } from '../types'

/**
 * `GET /api/transactions/` — one page of entries across all wallets, newest
 * first. Keyset-paginated: pass the previous page's `next_cursor` to continue,
 * so entries recorded mid-scroll never repeat a row at a page boundary.
 */
export function listTransactions({
  limit,
  cursor,
  walletId,
  fundId,
  q,
  type,
  excludeType,
  start,
  end,
}: {
  limit: number
  cursor?: string | null
} & TransactionFilter): Promise<TransactionPage> {
  return unwrap(
    apiClient.get<TransactionPage>('/transactions/', {
      params: {
        limit,
        ...(cursor && { cursor }),
        ...(walletId && { wallet_id: walletId }),
        ...(fundId && { fund_id: fundId }),
        ...(q && { q }),
        ...(type && { type }),
        ...(excludeType && { exclude_type: excludeType }),
        ...(start && { start }),
        ...(end && { end }),
      },
    }),
  )
}

/**
 * `GET /api/transactions/notes/` — notes the household has already used on
 * this kind of action, most used first, then most recent, deduped ignoring
 * case and surrounding space.
 *
 * The whole list comes back at once and is filtered in the browser as the
 * note is typed: a household's distinct notes are few, it saves a request per
 * keystroke, and a cached list still suggests (and snaps) while offline.
 */
export function listNoteSuggestions({
  action,
  limit,
}: {
  action: EditableAction
  limit?: number
}): Promise<string[]> {
  return unwrap(
    apiClient.get<string[]>('/transactions/notes/', {
      params: { action, ...(limit && { limit }) },
    }),
  )
}

/*
 * One endpoint per action, each responding with the entries it created — a
 * split income comes back as several. All of an action's entries are written
 * in one commit server-side, so there is never a half-recorded action.
 * Overdrawing is a 409 `insufficient_funds` whose details carry `available`.
 */

export function recordIncome(input: IncomeInput): Promise<Transaction[]> {
  return unwrap(apiClient.post<Transaction[]>('/transactions/income/', input))
}

export function recordExpense(input: ExpenseInput): Promise<Transaction[]> {
  return unwrap(apiClient.post<Transaction[]>('/transactions/expense/', input))
}

export function reallocate(input: ReallocationInput): Promise<Transaction[]> {
  return unwrap(apiClient.post<Transaction[]>('/transactions/reallocation/', input))
}

export function transfer(input: TransferInput): Promise<Transaction[]> {
  return unwrap(apiClient.post<Transaction[]>('/transactions/transfer/', input))
}

/** `GET /api/transactions/groups/{id}/` — every leg of one action. */
export function getTransactionGroup(groupId: string): Promise<Transaction[]> {
  return unwrap(apiClient.get<Transaction[]>(`/transactions/groups/${groupId}/`))
}

/**
 * Rewrite an action in place — the same body as recording it, sent to the
 * action's own endpoint. Balances move by the difference; nothing is added
 * to the history. An auto-split income keeps its own proportions.
 */
export function editAction({
  action,
  groupId,
  input,
}: {
  action: EditableAction
  groupId: string
  input: ActionInput
}): Promise<Transaction[]> {
  return unwrap(apiClient.put<Transaction[]>(`/transactions/${action}/${groupId}/`, input))
}

/**
 * Delete an action outright — every leg gone, balances back where they were,
 * no trace and no undo (decided 2026-09-12, in place of the reversal entry
 * this used to record). A 409 `insufficient_funds` when its money has since
 * been spent, or `transaction_reversed` when an old reversal still points at
 * it — that reversal has to go first.
 */
export function deleteAction(groupId: string): Promise<void> {
  return unwrap(apiClient.delete<void>(`/transactions/${groupId}/`))
}
