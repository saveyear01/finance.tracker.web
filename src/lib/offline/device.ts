/**
 * The app's connection to its data: which account is signed in here, its
 * `Sync`, when to sync, and what the screens can know about it.
 */
import type { Snapshot } from '@engine/index'

import { env } from '@/config/env'
import { forgetSession, isOffline, supabase } from '@/lib/supabase'

import { deviceStorage } from './storage'
import {
  copyKey,
  type CommandAnswer,
  type Pending,
  ServerFailed,
  SessionEnded,
  Sync,
  Unreachable,
} from './sync'

const storage = deviceStorage()
const SIGNED_IN = 'signed-in'
const TIMEOUT = 15_000
/** While the app is open: how often to look for others' changes. */
const REFRESH_EVERY = 60_000
const RETRY_EVERY = 20_000

// --- small tools ------------------------------------------------------------

/** Works without HTTPS too, unlike `crypto.randomUUID` (a phone on the LAN). */
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

let lastMoment = 0
/** Now, UTC to the microsecond; each call is later than the one before. */
export function now(): string {
  lastMoment = Math.max(Date.now() * 1000, lastMoment + 1)
  const micros = String(lastMoment % 1000).padStart(3, '0')
  return new Date(Math.floor(lastMoment / 1000)).toISOString().replace('Z', `${micros}Z`)
}

export function today(): string {
  const date = new Date()
  const two = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

let chain: Promise<unknown> = Promise.resolve()
function exclusive<T>(work: () => Promise<T>): Promise<T> {
  // Across tabs where the browser can; within this one otherwise.
  if (navigator.locks) return navigator.locks.request('finance-sync', work) as Promise<T>
  const next = chain.then(work, work)
  chain = next.catch(() => undefined)
  return next
}

// --- the server -------------------------------------------------------------

/** Call the `api` Edge Function as the signed-in user. */
export async function callServer<T>(userId: string, operation: object): Promise<T> {
  if (!navigator.onLine) throw new Unreachable()
  const { data, error } = await supabase.auth.getSession()
  if (error && isOffline(error)) throw new Unreachable()
  // Signed out — or, from another tab, signed in as someone else, whose
  // account must never receive this one's changes.
  if (data.session?.user.id !== userId) throw new SessionEnded(null)

  let reply = await post(data.session.access_token, operation)
  if (reply.status === 401 && codeIn(reply.body) === 'token_invalid') {
    // Perhaps only this device's clock is off, and the token ran out early.
    const fresh = await supabase.auth.refreshSession()
    if (fresh.error && isOffline(fresh.error)) throw new Unreachable()
    if (fresh.data.session?.user.id !== userId) throw new SessionEnded(reply.body)
    reply = await post(fresh.data.session.access_token, operation)
  }
  const { status, body } = reply
  if (status >= 200 && status < 300) return body as T
  if (status === 401) throw new SessionEnded(body)
  if ([502, 503, 504].includes(status)) throw new Unreachable()
  throw new ServerFailed(status, body)
}

const codeIn = (body: unknown) => (body as { error?: { code?: string } } | null)?.error?.code

async function post(token: string, operation: object): Promise<{ status: number; body: unknown }> {
  try {
    const response = await fetch(`${env.SUPABASE_URL}/functions/v1/api`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: env.SUPABASE_PUBLISHABLE_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(operation),
      signal: AbortSignal.timeout(TIMEOUT),
    })
    return { status: response.status, body: await response.json() }
  } catch {
    // No connection, too slow, or an answer that isn't the API's.
    throw new Unreachable()
  }
}

// --- status, for the screens ------------------------------------------------

export type SyncStatus = {
  /** Whether the server could be reached last time. */
  online: boolean
  /** Changes made here that the server does not have yet. */
  waiting: readonly Pending[]
  /** Changes the server refused, for the user to decide on. */
  refused: readonly Pending[]
}

const NOTHING: SyncStatus = { online: true, waiting: [], refused: [] }
let status = NOTHING
const listeners = new Set<() => void>()

export const getStatus = (): SyncStatus => status
export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function publish(): void {
  const next: SyncStatus = sync
    ? {
        online: navigator.onLine && sync.reachable !== false,
        waiting: sync.waiting,
        refused: sync.refused,
      }
    : { ...NOTHING, online: navigator.onLine }
  if (JSON.stringify(next) === JSON.stringify(status)) return
  status = next
  for (const listener of listeners) listener()
}

// --- the signed-in account --------------------------------------------------

let sync: Sync | null = null
let opening: Promise<Sync | null> | null = null
type Screens = {
  /** Read again whatever is showing. */
  refresh: () => void
  /**
   * The session is over: drop everything read so far. `left` changes are kept
   * on this device until the same account signs in again.
   */
  onEnded: (left: number) => void
  /** The server refused changes made earlier. */
  onRefused: (count: number) => void
}
let screens: Screens = { refresh: () => {}, onEnded: () => {}, onRefused: () => {} }
const tabs = 'BroadcastChannel' in globalThis ? new BroadcastChannel('finance-sync') : null

function start(userId: string): Sync {
  const created = new Sync({
    userId,
    storage,
    exclusive,
    newId,
    now,
    today,
    remote: {
      pull: (version) =>
        callServer<{ version: number; snapshot: Snapshot | null }>(userId, { op: 'sync', version }),
      command: (command) => callServer<CommandAnswer>(userId, { op: 'command', command }),
    },
    onChange: () => {
      publish()
      screens.refresh()
      tabs?.postMessage('changed')
      void cacheLogos(userId, created)
    },
  })
  // Ask the browser not to clear changes that exist nowhere else yet.
  void navigator.storage?.persist?.().catch(() => undefined)
  return created
}

/** The signed-in account's data, or null when nobody is. */
export function currentSync(): Promise<Sync | null> {
  return (opening ??= storage.get<string>(SIGNED_IN).then((userId) => {
    sync = userId ? start(userId) : null
    return sync
  }))
}

export async function signedInAs(userId: string): Promise<Sync> {
  await storage.set({ [SIGNED_IN]: userId })
  sync = start(userId)
  opening = Promise.resolve(sync)
  await sync.reload()
  tabs?.postMessage('session')
  publish()
  return sync
}

/**
 * Forget this account's data on this device. Changes that never reached the
 * server stay, under the account's id, for when it signs in here again.
 * Returns how many.
 */
export async function forgetAccount(): Promise<number> {
  const leaving = await currentSync()
  const userId = await storage.get<string>(SIGNED_IN)
  sync = null
  opening = Promise.resolve(null)
  if (userId) {
    const logos = await storage.keys(logoKey(userId, ''))
    await storage.set({
      [SIGNED_IN]: undefined,
      [copyKey(userId)]: undefined,
      ...Object.fromEntries(logos.map((key) => [key, undefined])),
    })
  }
  tabs?.postMessage('session')
  publish()
  return leaving ? leaving.waiting.length + leaving.refused.length : 0
}

/** Sync now. A session the server has ended signs this device out. */
export async function syncNow(): Promise<void> {
  const current = await currentSync()
  if (!current) return publish()
  const refused = new Set(current.refused.map((item) => item.command.id))
  try {
    await current.sync()
    const fresh = current.refused.filter((item) => !refused.has(item.command.id))
    if (fresh.length) screens.onRefused(fresh.length)
  } catch (error) {
    if (!(error instanceof SessionEnded)) throw error
    await endSession()
  }
  publish()
}

export async function endSession(): Promise<void> {
  const left = await forgetAccount()
  await forgetSession()
  // The guard asks again who is signed in, and is told nobody.
  screens.onEnded(left)
}

/** Run something against the account's data, keeping the status current. */
export async function withSync<T>(work: (current: Sync) => Promise<T>): Promise<T> {
  const current = await currentSync()
  if (!current) throw new SessionEnded(null)
  try {
    return await work(current)
  } catch (error) {
    if (error instanceof SessionEnded) await endSession()
    throw error
  } finally {
    publish()
  }
}

/** Reads are answered from this device; now and then, look for news too. */
export function refreshSoon(): void {
  if (sync && Date.now() - sync.pulledAt > REFRESH_EVERY) void syncNow()
}

/** Start syncing on its own, for as long as the app is open. */
export function keepInSync(given: Screens): void {
  screens = given
  tabs?.addEventListener('message', async ({ data }) => {
    // Another account's data must not stay on this tab's screen.
    if (data === 'session') return location.reload()
    await sync?.reload()
    publish()
    screens.refresh()
  })
  window.addEventListener('online', () => void syncNow())
  window.addEventListener('offline', publish)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void syncNow()
  })
  setInterval(() => {
    if (document.visibilityState !== 'visible' || !sync) return
    if (sync.waiting.length || sync.reachable === false) void syncNow()
    else refreshSoon()
  }, RETRY_EVERY)
  void syncNow()
}

/** Try refused changes again: one, or all of them. */
export const retryChanges = (id?: string) => withSync((current) => current.retry(id))
export const discardChange = (id: string) => withSync((current) => current.discard(id))

// --- logos ------------------------------------------------------------------

export type Logo = { media_type: string; content: string }
const logoKey = (userId: string, walletId: string) => `logo:${userId}:${walletId}`

/** A wallet's logo: one just chosen here, the one kept here, or the server's. */
export async function readLogo(current: Sync, userId: string, walletId: string): Promise<Logo | null> {
  const row = (await current.current()).map('wallet_logos').get(walletId)
  if (!row) return null
  if (row.content) return { media_type: row.media_type, content: row.content }
  const key = logoKey(userId, walletId)
  const kept = await storage.get<Logo & { version: string }>(key)
  if (kept?.version === row.updated_at) return kept
  const logo = await callServer<Logo>(userId, { op: 'logo', walletId })
  await storage.set({ [key]: { ...logo, version: row.updated_at } })
  return logo
}

/** Have every logo here before the connection goes, and drop removed ones. */
async function cacheLogos(userId: string, current: Sync): Promise<void> {
  try {
    const logos = (await current.current()).map('wallet_logos')
    for (const walletId of logos.keys()) await readLogo(current, userId, walletId)
    const prefix = logoKey(userId, '')
    const gone = (await storage.keys(prefix)).filter((key) => !logos.has(key.slice(prefix.length)))
    if (gone.length) await storage.set(Object.fromEntries(gone.map((key) => [key, undefined])))
  } catch {
    // Next time: a missing logo shows its wallet's icon.
  }
}

export const signedInId = () => storage.get<string>(SIGNED_IN)
