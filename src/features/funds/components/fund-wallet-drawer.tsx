import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Picker, type PickerOption } from '@/components/picker'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer'
import { getApiErrorMessage } from '@/lib/api-client'
import { formatMoney } from '@/lib/money'

import { useSetFundWallet } from '../hooks/use-mutate-fund'
import type { Fund } from '../types'

/**
 * Choose the ONE wallet an allocation lives in (2027-01-02). Whatever it holds
 * in other wallets is transferred there in the same change, so the drawer says
 * exactly which real money has to move before anything is saved.
 */
export function FundWalletDrawer({
  fund,
  walletOptions,
  onOpenChange,
}: {
  /** The allocation being linked, or null when the drawer is shut. */
  fund: Fund | null
  walletOptions: PickerOption[]
  onOpenChange: (open: boolean) => void
}) {
  const setWallet = useSetFundWallet()
  const [walletId, setWalletId] = useState('')

  // Opens on its wallet, else on the one holding most of it.
  const suggested = fund?.wallet_id ?? fund?.holdings[0]?.wallet_id ?? ''
  useEffect(() => {
    if (fund) setWalletId(suggested)
    // Keyed on the allocation alone: a refetch must not undo a choice.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [fund?.id])

  const close = () => {
    setWallet.reset()
    onOpenChange(false)
  }
  const target = walletOptions.find((option) => option.value === walletId)
  const elsewhere = fund?.holdings.filter((holding) => holding.wallet_id !== walletId) ?? []
  const unchanged = fund?.wallet_id === walletId && elsewhere.length === 0

  const save = () =>
    fund &&
    target &&
    setWallet.mutate(
      { id: fund.id, wallet_id: walletId },
      {
        onSuccess: () => {
          toast.success(`${fund.name} is now in ${target.label}.`)
          close()
        },
      },
    )

  return (
    <Drawer open={fund !== null} onOpenChange={(open) => !open && close()} showSwipeHandle>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Wallet for {fund?.name}</DrawerTitle>
          <DrawerDescription>
            All of it lives in one wallet. Income and expenses for it go there.
          </DrawerDescription>
        </DrawerHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {setWallet.isError && (
            <Alert variant="destructive">
              <AlertDescription>{getApiErrorMessage(setWallet.error)}</AlertDescription>
            </Alert>
          )}
          <Picker
            value={walletId}
            onChange={setWalletId}
            options={walletOptions}
            label="Wallet"
            placeholder="Choose a wallet"
          />
          {target && elsewhere.length > 0 && (
            <section className="space-y-2 rounded-xl border border-border px-3.5 py-3">
              <h3 className="text-sm font-semibold">Move the real money too</h3>
              <ul className="space-y-1 text-sm">
                {elsewhere.map((holding) => {
                  const owed = Number(holding.balance) < 0
                  return (
                    <li key={holding.wallet_id} className="flex justify-between gap-3">
                      <span className="min-w-0 truncate text-muted-foreground">
                        {owed
                          ? `${target.label} → ${holding.wallet_name}`
                          : `${holding.wallet_name} → ${target.label}`}
                      </span>
                      <span className="font-medium tabular-nums">
                        {formatMoney(Math.abs(Number(holding.balance)))}
                      </span>
                    </li>
                  )
                })}
              </ul>
              <p className="text-xs text-muted-foreground">
                Saving records {elsewhere.length === 1 ? 'this transfer' : 'these transfers'} here.
                Your banks don't know about it, so make the same{' '}
                {elsewhere.length === 1 ? 'transfer' : 'transfers'} there.
              </p>
            </section>
          )}
        </div>

        <DrawerFooter className="pt-2">
          <Button
            size="lg"
            className="h-11"
            disabled={!target || unchanged || setWallet.isPending}
            onClick={save}
          >
            {setWallet.isPending && <Loader2 className="animate-spin" />}
            {setWallet.isPending ? 'Saving…' : target ? `Use ${target.label}` : 'Choose a wallet'}
          </Button>
          <Button variant="outline" size="lg" className="h-11" onClick={close}>
            Cancel
          </Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  )
}
