import { apiClient, unwrap } from '@/lib/api-client'

import type { Saving, SavingInput } from '../types'

/** `GET /savings/` — every one you may see, the ones still going first. */
export function listSavings(): Promise<Saving[]> {
  return unwrap(apiClient.get<Saving[]>('/savings/'))
}

export function getSaving(id: string): Promise<Saving> {
  return unwrap(apiClient.get<Saving>(`/savings/${id}/`))
}

export function createSaving(input: SavingInput): Promise<Saving> {
  return unwrap(apiClient.post<Saving>('/savings/', input))
}

/** What's in stays in; a `plan` replaces only the amounts still open. */
export function updateSaving({ id, input }: { id: string; input: SavingInput }): Promise<Saving> {
  return unwrap(apiClient.put<Saving>(`/savings/${id}/`, input))
}

export function deleteSaving(id: string): Promise<void> {
  return unwrap(apiClient.delete<void>(`/savings/${id}/`))
}

export function putIn({ id, amountIds }: { id: string; amountIds: string[] }): Promise<Saving> {
  return unwrap(apiClient.post<Saving>(`/savings/${id}/put-ins/`, { amount_ids: amountIds }))
}

export function takeOut({ id, putInId }: { id: string; putInId: string }): Promise<Saving> {
  return unwrap(apiClient.delete<Saving>(`/savings/${id}/put-ins/${putInId}/`))
}
