import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { getApiErrorMessage } from '@/lib/api-client'

import { useDeleteSaving } from '../hooks/use-savings'
import type { Saving } from '../types'

export function DeleteSavingDialog({
  saving,
  onOpenChange,
  onDeleted,
}: {
  /** The saving being deleted, or null when the dialog is shut. */
  saving: Saving | null
  onOpenChange: (open: boolean) => void
  onDeleted: () => void
}) {
  const remove = useDeleteSaving()
  const close = (next: boolean) => {
    if (!next) remove.reset()
    onOpenChange(next)
  }

  return (
    <ConfirmDialog
      open={saving !== null}
      onOpenChange={close}
      title={saving && `Delete ${saving.purpose}?`}
      description="Its amounts and history go too, and can't be brought back. No money moves."
      pending={remove.isPending}
      error={remove.isError ? getApiErrorMessage(remove.error) : null}
      onConfirm={() =>
        saving &&
        remove.mutate(saving.id, {
          onSuccess: () => {
            toast.success(`${saving.purpose} deleted.`)
            close(false)
            onDeleted()
          },
        })
      }
    />
  )
}
