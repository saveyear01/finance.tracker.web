import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import {
  createSaving,
  deleteSaving,
  getSaving,
  listSavings,
  putIn,
  takeOut,
  updateSaving,
} from '../api/savings-api'
import { savingKeys } from '../api/savings-keys'
import type { Saving } from '../types'

export function useSavings() {
  const query = useQuery({ queryKey: savingKeys.list(), queryFn: listSavings })
  return { ...query, savings: query.data ?? [] }
}

export function useSaving(id: string) {
  const query = useQuery({ queryKey: savingKeys.detail(id), queryFn: () => getSaving(id) })
  return { ...query, saving: query.data }
}

/** Every change answers with the saving as it now is, so its page shows it at once. */
function useTakeAnswer() {
  const queryClient = useQueryClient()
  return (saving: Saving) => {
    queryClient.setQueryData(savingKeys.detail(saving.id), saving)
    return queryClient.invalidateQueries({ queryKey: savingKeys.list() })
  }
}

export function useCreateSaving() {
  return useMutation({ mutationFn: createSaving, onSuccess: useTakeAnswer() })
}

export function useUpdateSaving() {
  return useMutation({ mutationFn: updateSaving, onSuccess: useTakeAnswer() })
}

/** Refused because someone else changed it meanwhile: show what it is now. */
function useReloadOnError() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: savingKeys.all })
}

export function usePutIn() {
  return useMutation({ mutationFn: putIn, onSuccess: useTakeAnswer(), onError: useReloadOnError() })
}

export function useTakeOut() {
  return useMutation({ mutationFn: takeOut, onSuccess: useTakeAnswer(), onError: useReloadOnError() })
}

export function useDeleteSaving() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: deleteSaving,
    // The list only: its own page is about to close, and would find it gone.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: savingKeys.list() }),
  })
}
