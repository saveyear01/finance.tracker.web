import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'

import { SplitView } from '@/components/layouts/split-view'
import {
  DeleteSavingDialog,
  SavingDetail,
  SavingDrawer,
  SavingList,
  type Saving,
} from '@/features/savings'

/** One saving's page, beside the list from `lg`. */
export function SavingDetailRoute() {
  const { savingId = '' } = useParams()
  const navigate = useNavigate()
  // The form: `{ saving: null }` starts one, `{ saving }` changes it.
  const [form, setForm] = useState<{ open: boolean; saving: Saving | null }>({
    open: false,
    saving: null,
  })
  const [deleting, setDeleting] = useState<Saving | null>(null)

  return (
    <>
      <SplitView
        list={
          <SavingList selectedId={savingId} onAdd={() => setForm({ open: true, saving: null })} />
        }
        detail={
          <SavingDetail
            key={savingId}
            id={savingId}
            onEdit={(saving) => setForm({ open: true, saving })}
            onDelete={setDeleting}
          />
        }
      />
      <SavingDrawer
        open={form.open}
        saving={form.saving}
        // The saving stays while it slides shut, so its words don't change.
        onOpenChange={(open) => setForm((now) => ({ ...now, open }))}
        onSaved={(saving) => saving.id !== savingId && navigate(`/savings/${saving.id}`)}
      />
      <DeleteSavingDialog
        saving={deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        onDeleted={() => navigate('/savings', { replace: true })}
      />
    </>
  )
}
