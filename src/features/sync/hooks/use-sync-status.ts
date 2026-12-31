import { useSyncExternalStore } from 'react'

import { getStatus, subscribe } from '@/lib/offline/device'

/** Whether the server can be reached, and what is still to reach it. */
export const useSyncStatus = () => useSyncExternalStore(subscribe, getStatus)
