import { apiClient, unwrap } from '@/lib/api-client'
import { apiError, networkError } from '@/lib/offline/adapter'
import { callServer, forgetAccount, getStatus, newId, signedInAs, syncNow, today } from '@/lib/offline/device'
import { SessionEnded, Unreachable, type CommandAnswer } from '@/lib/offline/sync'
import { authErrorCode, forgetSession, isOffline, passwordCheck, supabase } from '@/lib/supabase'

import type { CurrentUser, LoginCredentials, PasswordChange, ProfileUpdate } from '../types'

/** Supabase Auth's refusals, in the words and codes the forms know. */
function refusal(error: unknown): Error {
  if (isOffline(error)) return networkError()
  const code = authErrorCode(error)
  if (code === 'over_request_rate_limit') {
    return apiError(429, code, 'Too many attempts. Wait a minute and try again.')
  }
  if (code === 'weak_password') {
    return apiError(422, code, 'That password is too weak. Choose a longer one.')
  }
  if (code === 'same_password') {
    return apiError(400, 'password_unchanged', 'Choose a password different from your current one.')
  }
  return apiError(400, code ?? 'unknown', 'Something went wrong. Please try again.')
}

/**
 * Sign in with Supabase Auth, then open the account's data. Needs a
 * connection: a password can only be checked by the server.
 */
export async function login({ email, password }: LoginCredentials): Promise<CurrentUser> {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) {
    throw authErrorCode(error) === 'invalid_credentials'
      ? apiError(401, 'invalid_credentials', 'Invalid email or password. Please try again.')
      : refusal(error)
  }

  try {
    const answer = await callServer<CommandAnswer>(data.user.id, {
      op: 'command',
      command: { id: newId(), method: 'POST', path: '/users/me/signed-in/', today: today() },
    })
    const sync = await signedInAs(data.user.id)
    // The whole copy now, so the app works offline from the first screen on.
    await sync.sync()
    return answer.body as CurrentUser
  } catch (error) {
    // A password that works, but no access: an inactive account, or one that
    // belongs to no household.
    await forgetAccount()
    await forgetSession()
    if (error instanceof Unreachable) throw networkError()
    if (error instanceof SessionEnded) {
      const reason = (error.body as { error?: { code: string; message: string } } | null)?.error
      throw reason?.code === 'inactive_account'
        ? apiError(401, reason.code, reason.message)
        : apiError(401, 'no_access', 'This account has no access to this app.')
    }
    throw apiError(500, 'internal_error', 'Something went wrong. Please try again.')
  }
}

/**
 * Sign this device out — works offline too — and remove the data kept on it.
 * Resolves with how many changes had not reached the server; those stay on
 * the device until the same account signs in here again.
 */
export async function logout(): Promise<number> {
  // One last try, so nothing is left behind that could have gone.
  if (getStatus().waiting.length) await syncNow().catch(() => undefined)
  const left = await forgetAccount()
  await forgetSession()
  return left
}

/** The signed-in user, from this device's copy, or 401 when signed out. */
export function getCurrentUser(): Promise<CurrentUser> {
  return unwrap(apiClient.get<CurrentUser>('/users/me/'))
}

/** Change the caller's own preferences. */
export function updateProfile(update: ProfileUpdate): Promise<CurrentUser> {
  return unwrap(apiClient.patch<CurrentUser>('/users/me/', update))
}

/**
 * Change the password; every other session is signed out. Needs a connection.
 * The current password is checked first, by signing in with it on the side.
 */
export async function changePassword(change: PasswordChange): Promise<void> {
  const { data } = await supabase.auth.getSession()
  const email = data.session?.user.email
  if (!email) throw navigator.onLine ? apiError(401, 'not_authenticated', 'Sign in again.') : networkError()

  const check = passwordCheck()
  const { error: wrong } = await check.auth.signInWithPassword({
    email,
    password: change.current_password,
  })
  if (wrong) {
    throw authErrorCode(wrong) === 'invalid_credentials'
      ? apiError(400, 'wrong_current_password', 'Your current password is incorrect.')
      : refusal(wrong)
  }

  let changed = false
  try {
    if (change.current_password === change.new_password) {
      throw apiError(400, 'password_unchanged', 'Choose a password different from your current one.')
    }
    const { error } = await supabase.auth.updateUser({ password: change.new_password })
    if (error) throw refusal(error)
    changed = true
  } finally {
    // Ends the checking session either way, and every other one once changed.
    if (changed) await supabase.auth.signOut({ scope: 'others' })
    else await check.auth.signOut({ scope: 'local' })
  }
}
