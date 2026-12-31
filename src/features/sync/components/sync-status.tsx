import { useState } from 'react'
import { CircleAlert, CloudOff, CloudUpload } from 'lucide-react'

import { cn } from '@/lib/utils'

import { useSyncStatus } from '../hooks/use-sync-status'
import { SyncDrawer } from './sync-drawer'

/**
 * A pill in the header, only while there is something to know: no
 * connection, changes still to sync, or ones the server refused. Opens the
 * list of them. Nothing at all when everything is synced.
 */
export function SyncStatus({ className }: { className?: string }) {
  const { online, waiting, refused } = useSyncStatus()
  const [open, setOpen] = useState(false)

  const count = waiting.length
  const changes = count === 1 ? '1 change' : `${count} changes`
  const [Icon, label] = refused.length
    ? [CircleAlert, `${refused.length} need${refused.length === 1 ? 's' : ''} attention`]
    : online
      ? [CloudUpload, `${count} to sync`]
      : [CloudOff, count ? `Offline · ${changes}` : 'Offline']
  const quiet = online && !count && !refused.length

  return (
    <>
      {/* Always there, so a screen reader hears it change. */}
      <div role="status" className={cn('shrink-0', className)}>
        {!quiet && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className={cn(
              'flex h-9 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium whitespace-nowrap transition-colors outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 lg:h-7',
              refused.length ? 'text-destructive' : 'text-muted-foreground',
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            {label}
          </button>
        )}
      </div>
      <SyncDrawer open={open} onOpenChange={setOpen} />
    </>
  )
}
