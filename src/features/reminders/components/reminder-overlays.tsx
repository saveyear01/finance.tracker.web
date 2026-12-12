import { useState } from 'react'

import type { Reminder, ReminderBase, ReminderDone } from '../types'
import { DeleteReminderDialog } from './delete-reminder-dialog'
import { DoReminderDrawer } from './do-reminder-drawer'
import { DoneDrawer, ReminderDrawer } from './reminder-drawer'
import { ReminderFormDrawer } from './reminder-form-drawer'

export type DoneOpen = { reminder: ReminderBase; done: ReminderDone }

/**
 * Every overlay a reminder opens, chained: its drawer, then from there the
 * action filled in, the edit form or the delete confirmation. One place, so
 * the Reminders page and the + sheet open a reminder the same way.
 */
export function ReminderOverlays({
  reminder,
  done = null,
  today,
  youId,
  onClose,
}: {
  /** The reminder to show, or null. */
  reminder: Reminder | null
  /** A date already done to show instead, or null. */
  done?: DoneOpen | null
  today: string
  youId: string | undefined
  onClose: () => void
}) {
  const [doing, setDoing] = useState<Reminder | null>(null)
  const [editing, setEditing] = useState<Reminder | null>(null)
  const [deleting, setDeleting] = useState<Reminder | null>(null)

  return (
    <>
      <ReminderDrawer
        reminder={reminder}
        today={today}
        youId={youId}
        onOpenChange={(open) => !open && onClose()}
        onDo={(next) => {
          onClose()
          setDoing(next)
        }}
        onEdit={(next) => {
          onClose()
          setEditing(next)
        }}
        onDelete={(next) => setDeleting(next)}
      />
      <DoneDrawer done={done} today={today} youId={youId} onOpenChange={(open) => !open && onClose()} />
      <DoReminderDrawer reminder={doing} onOpenChange={(open) => !open && setDoing(null)} />
      <ReminderFormDrawer
        open={editing !== null}
        reminder={editing}
        onOpenChange={(open) => !open && setEditing(null)}
      />
      <DeleteReminderDialog
        reminder={deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        onDeleted={onClose}
      />
    </>
  )
}
