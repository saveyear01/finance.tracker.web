import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer'
import { discardChange, retryChanges, syncNow } from '@/lib/offline/device'
import type { Pending } from '@/lib/offline/sync'

import { useSyncStatus } from '../hooks/use-sync-status'
import { describeChange } from '../lib/describe-change'

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="px-1 text-sm font-medium">{title}</h3>
      <ul className="divide-y divide-border card-surface">{children}</ul>
    </section>
  )
}

function Change({ item, children }: { item: Pending; children?: React.ReactNode }) {
  const { title, detail } = describeChange(item)
  return (
    <li className="space-y-2 px-3 py-2.5">
      <div>
        <p className="text-sm font-medium">{title}</p>
        <p className="text-xs break-words text-muted-foreground">{detail}</p>
      </div>
      {children}
    </li>
  )
}

/**
 * The changes made on this device that the server doesn't have: the ones it
 * refused, each with why and Try again / Discard, then the ones still waiting
 * for a connection.
 */
export function SyncDrawer({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { online, waiting, refused } = useSyncStatus()
  const [discarding, setDiscarding] = useState<Pending | null>(null)
  const retry = useMutation({ mutationFn: retryChanges })
  const sync = useMutation({ mutationFn: syncNow })
  const discard = useMutation({
    mutationFn: discardChange,
    onSuccess: () => setDiscarding(null),
  })

  return (
    <>
      <Drawer open={open} onOpenChange={onOpenChange} showSwipeHandle>
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>{online ? 'Sync' : "You're offline"}</DrawerTitle>
            <DrawerDescription>
              {online
                ? waiting.length || refused.length
                  ? 'Changes made on this device that are not saved to your account yet.'
                  : 'Everything is synced.'
                : 'Keep going. Changes are saved on this device and sync when you reconnect.'}
            </DrawerDescription>
          </DrawerHeader>

          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
            {refused.length > 0 && (
              <Section title={`Needs attention · ${refused.length}`}>
                {refused.map((item) => (
                  <Change key={item.command.id} item={item}>
                    <p className="text-xs text-destructive">{item.refused?.message}</p>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!online || retry.isPending}
                        onClick={() => retry.mutate(item.command.id)}
                      >
                        Try again
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:text-destructive"
                        onClick={() => {
                          discard.reset()
                          setDiscarding(item)
                        }}
                      >
                        Discard
                      </Button>
                    </div>
                  </Change>
                ))}
              </Section>
            )}
            {waiting.length > 0 && (
              <Section title={`Waiting to sync · ${waiting.length}`}>
                {waiting.map((item) => (
                  <Change key={item.command.id} item={item} />
                ))}
              </Section>
            )}
          </div>

          <DrawerFooter>
            {(waiting.length > 0 || !online) && (
              <Button
                size="lg"
                className="h-11"
                disabled={sync.isPending}
                onClick={() => sync.mutate()}
              >
                {sync.isPending && <Loader2 className="animate-spin" />}
                {sync.isPending ? 'Syncing…' : 'Sync now'}
              </Button>
            )}
            <Button
              variant="outline"
              size="lg"
              className="h-11"
              onClick={() => onOpenChange(false)}
            >
              Close
            </Button>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>

      <ConfirmDialog
        open={discarding !== null}
        onOpenChange={(next) => !next && setDiscarding(null)}
        title="Discard this change?"
        description={
          discarding
            ? `${describeChange(discarding).title} (${describeChange(discarding).detail}) was never saved to your account. It can't be brought back.`
            : ''
        }
        confirmLabel="Discard"
        pendingLabel="Discarding…"
        pending={discard.isPending}
        error={discard.isError ? 'Something went wrong. Please try again.' : null}
        onConfirm={() => discarding && discard.mutate(discarding.command.id)}
      />
    </>
  )
}
