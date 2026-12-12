import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { getApiErrorMessage } from '@/lib/api-client'

import { useDeleteReminder } from '../hooks/use-reminders'
import type { ReminderBase } from '../types'

/** Confirm deleting a reminder — every date of it. A modal, not a drawer:
 * confirmations are the one exception (2026-11-13). */
export function DeleteReminderDialog({
  reminder,
  onOpenChange,
  onDeleted,
}: {
  /** The reminder being deleted, or null when the dialog is shut. */
  reminder: ReminderBase | null
  onOpenChange: (open: boolean) => void
  onDeleted?: () => void
}) {
  const remove = useDeleteReminder()

  const close = (next: boolean) => {
    if (!next) remove.reset()
    onOpenChange(next)
  }

  return (
    <ConfirmDialog
      open={reminder !== null}
      onOpenChange={close}
      title={reminder && `Delete “${reminder.title}”?`}
      description={
        <>
          {reminder?.recurrence === 'none'
            ? 'It stops showing up.'
            : 'Every future date goes with it.'}{' '}
          Anything already recorded from it stays in your activity.
        </>
      }
      pending={remove.isPending}
      error={remove.isError ? getApiErrorMessage(remove.error) : null}
      onConfirm={() =>
        reminder &&
        remove.mutate(reminder.id, {
          onSuccess: () => {
            toast.success('Reminder deleted.')
            close(false)
            onDeleted?.()
          },
        })
      }
    />
  )
}
