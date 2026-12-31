import {
  createClient,
  isAuthApiError,
  isAuthRetryableFetchError,
  type SupabaseClient,
} from '@supabase/supabase-js'

import { env } from '@/config/env'

/** Where supabase-js keeps the session on this device. */
const SESSION_KEY = 'finance-session'

/**
 * Used for signing in only. The data itself is behind the `api` Edge Function
 * (see `lib/offline`); no table can be read with this key.
 */
export const supabase: SupabaseClient = createClient(
  env.SUPABASE_URL,
  env.SUPABASE_PUBLISHABLE_KEY,
  { auth: { storageKey: SESSION_KEY, detectSessionInUrl: false } },
)

/** A second, forgetful client: checks a password without touching the session. */
export const passwordCheck = () =>
  createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      storageKey: `${SESSION_KEY}-check`,
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  })

/** The answer never came, rather than came back "no". */
export const isOffline = (error: unknown): boolean => isAuthRetryableFetchError(error)

export const authErrorCode = (error: unknown): string | undefined =>
  isAuthApiError(error) ? error.code : undefined

/**
 * Sign this device out, even with no connection — where supabase-js would
 * otherwise keep the session because it could not tell the server.
 */
export async function forgetSession(): Promise<void> {
  await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined)
  localStorage.removeItem(SESSION_KEY)
}
