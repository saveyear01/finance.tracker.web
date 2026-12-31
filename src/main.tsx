import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { toast } from 'sonner'

import { AppProvider } from './app/provider'
import { AppRouter } from './app/router'
import { keepInSync } from './lib/offline/device'
import { queryClient } from './lib/query-client'

import './index.css'

keepInSync({
  refresh: () => void queryClient.invalidateQueries(),
  onEnded: (left) => {
    void queryClient.resetQueries()
    toast.info('Please sign in again', {
      description: left
        ? `${left === 1 ? '1 change is' : `${left} changes are`} kept on this device and will sync then.`
        : 'Your session has ended.',
      duration: 10_000,
    })
  },
  onRefused: (count) =>
    toast.error(
      count === 1 ? "A change couldn't be synced" : `${count} changes couldn't be synced`,
      { description: 'See why under “needs attention” at the top.', duration: 10_000 },
    ),
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppProvider>
      <AppRouter />
    </AppProvider>
  </StrictMode>,
)
