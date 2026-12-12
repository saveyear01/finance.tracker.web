import { useState } from 'react'

import { PlanSwitch } from '@/components/layouts/plan-switch'
import { ReminderFormDrawer, ReminderList } from '@/features/reminders'

/**
 * Reminders — dated notes about money (design/reminders.html). A reminder
 * opens in its drawer, not a page of its own, so adding one is all this
 * route holds beyond the list.
 *
 * A phone's column; from lg the page's full width up to the cap, for the
 * list and the month's calendar side by side.
 */
export function RemindersRoute() {
  const [adding, setAdding] = useState(false)

  return (
    <div className="mx-auto w-full max-w-xl space-y-4 lg:max-w-310">
      <PlanSwitch />
      <ReminderList onAdd={() => setAdding(true)} />
      <ReminderFormDrawer open={adding} reminder={null} onOpenChange={setAdding} />
    </div>
  )
}
