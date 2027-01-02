/** On its own, not under the ledger's key: a saving never touches the ledger. */
export const savingKeys = {
  all: ['savings'] as const,
  list: () => [...savingKeys.all, 'list'] as const,
  detail: (id: string) => [...savingKeys.all, 'detail', id] as const,
}
