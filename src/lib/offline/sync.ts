/**
 * One signed-in person's data on this device: the copy last pulled from the
 * server, and the changes made since that it does not have yet.
 *
 * Everything on screen is read from the copy with the waiting changes applied
 * on top, by the same engine the server runs — so it works, and reads the
 * same, with or without a connection. A change made online goes to the server
 * first and only counts once it says yes; made offline, it is applied here and
 * sent later, in order. What the server then refuses is kept, with its reason,
 * for the user to retry or discard — never dropped quietly.
 *
 * No browser APIs in here: storage, network and locking are passed in, so the
 * tests can cut the connection at any point.
 */
import {
  type Changes,
  type Method,
  type Result,
  run,
  type Snapshot,
  Store,
} from '@engine/index'

import type { Storage } from './storage'

export type Request = { method: Method; path: string; query?: string; body?: unknown }

type Command = Request & { id: string; today: string; at?: string }

/** A change the server has not confirmed yet. */
export type Pending = {
  command: Command & { at: string }
  /** Why the server refused it; it then waits for the user, not for a signal. */
  refused?: { code: string; message: string }
  /** The server has it, as of this version; it goes once the copy is that new. */
  sent?: number
  attempts?: number
}

export type CommandAnswer = {
  status: number
  body: unknown
  changes: Changes
  from: number
  version: number
  duplicate?: boolean
}

export type Remote = {
  pull(version: number | undefined): Promise<{ version: number; snapshot: Snapshot | null }>
  command(command: Command): Promise<CommandAnswer>
}

/** The server can't be reached, or can't answer right now. */
export class Unreachable extends Error {}
/** The server no longer accepts this session. */
export class SessionEnded extends Error {
  readonly body: unknown
  constructor(body: unknown) {
    super('The session has ended.')
    this.body = body
  }
}
/** The server answered that it failed. */
export class ServerFailed extends Error {
  readonly status: number
  readonly body: unknown
  constructor(status: number, body: unknown) {
    super('The server failed.')
    this.status = status
    this.body = body
  }
}

/** Bump when the copy's shape changes: an older one is pulled again. */
const FORMAT = 1
/** A change that keeps making the server fail stops holding up the rest. */
const MAX_ATTEMPTS = 5

export const copyKey = (userId: string) => `copy:${FORMAT}:${userId}`
export const queueKey = (userId: string) => `queue:${userId}`

type Dependencies = {
  userId: string
  storage: Storage
  remote: Remote
  /** Runs one at a time, across every tab. */
  exclusive: <T>(work: () => Promise<T>) => Promise<T>
  /** The data on screen may have changed. */
  onChange: () => void
  newId: () => string
  /** The moment, UTC to the microsecond, never the same twice. */
  now: () => string
  today: () => string
}

export class Sync {
  private readonly deps: Dependencies
  private copy: Store | null = null
  private queue: Pending[] = []
  private view: Store | null = null
  private loading: Promise<void> | null = null
  private running: Promise<void> | null = null
  /** Null until something has been tried. */
  reachable: boolean | null = null
  pulledAt = 0

  constructor(deps: Dependencies) {
    this.deps = deps
  }

  get pending(): readonly Pending[] {
    return this.queue
  }

  /** What is still to be sent (not what was refused, nor what already went). */
  get waiting(): Pending[] {
    return this.queue.filter((item) => !item.refused && item.sent === undefined)
  }

  get refused(): Pending[] {
    return this.queue.filter((item) => item.refused)
  }

  /** Answer a read from this device. Pulls first only when there is no copy. */
  async read(request: Request): Promise<Result> {
    return this.runOn(await this.current(), request)
  }

  /** The data as the screens see it. */
  async current(): Promise<Store> {
    await (this.loading ??= this.reload())
    if (!this.copy) await this.pull()
    if (!this.copy) throw new Unreachable()
    return (this.view ??= this.replay(this.copy))
  }

  private runOn(store: Store, request: Request, command?: { id: string; at: string }) {
    const { userId, newId, now, today } = this.deps
    return run(
      store,
      userId,
      { ...request, id: command?.id ?? newId(), today: today() },
      command?.at ?? now(),
    )
  }

  /** The copy with every unconfirmed change made again on top, in order. */
  private replay(copy: Store): Store {
    const waiting = this.queue.filter((item) => !item.refused)
    if (!waiting.length) return copy
    const view = new Store(copy.snapshot())
    for (const { command } of waiting) {
      // One that no longer works out here is skipped: the server will say why.
      const result = run(view, this.deps.userId, command, command.at)
      if (result.status < 400) view.apply(result.changes)
    }
    return view
  }

  /** Take in what is stored — at the start, or after another tab changed it. */
  async reload(): Promise<void> {
    const { storage, userId } = this.deps
    const [snapshot, queue] = await Promise.all([
      storage.get<Snapshot>(copyKey(userId)),
      storage.get<Pending[]>(queueKey(userId)),
    ])
    this.copy = snapshot ? new Store(snapshot) : null
    this.queue = queue ?? []
    this.view = null
  }

  private async save(what: { copy?: boolean } = {}): Promise<void> {
    const { storage, userId } = this.deps
    this.view = null
    await storage.set({
      [queueKey(userId)]: this.queue.length ? this.queue : undefined,
      ...(what.copy && this.copy && { [copyKey(userId)]: this.copy.snapshot() }),
    })
  }

  /** Note whether the server answered. */
  private async reach<T>(call: () => Promise<T>): Promise<T> {
    try {
      const answer = await call()
      this.reachable = true
      return answer
    } catch (error) {
      this.reachable = !(error instanceof Unreachable)
      throw error
    }
  }

  /**
   * Make a change. Online, the server decides before anything shows. With no
   * connection — or one lost halfway, when nobody knows whether it arrived —
   * it is made here and queued under the same id, which the server will not
   * apply twice.
   */
  async change(request: Request): Promise<{ status: number; body: unknown }> {
    const { exclusive, remote, newId, now, today, onChange } = this.deps
    return exclusive(async () => {
      await this.reload()
      const command = { ...request, id: newId(), today: today(), at: now() }

      // Earlier changes go first, or this one could be judged without them.
      if (this.waiting.length) await this.flush()
      if (!this.waiting.length) {
        try {
          const { at: _, ...fresh } = command
          const answer = await this.reach(() => remote.command(fresh))
          if (answer.status < 400) await this.confirm(command, answer)
          return { status: answer.status, body: answer.body }
        } catch (error) {
          if (!(error instanceof Unreachable)) throw error
        }
      }

      const view = await this.current()
      const result = run(view, this.deps.userId, command, command.at)
      if (result.status < 400) {
        this.queue = [...this.queue, { command }]
        await this.save()
        onChange()
      }
      return { status: result.status, body: result.body }
    })
  }

  /** Bring a change the server made into the copy. */
  private async confirm(command: Pending['command'], answer: CommandAnswer): Promise<void> {
    const rest = this.queue.filter((item) => item.command.id !== command.id)
    if (this.copy && !answer.duplicate && this.copy.version === answer.from) {
      this.copy.apply(answer.changes)
      this.copy.version = answer.version
      this.queue = rest
      await this.save({ copy: true })
      return
    }
    // The copy is behind (someone else changed something too). Until it has
    // caught up, this change stays on top of it.
    this.queue = this.queue.some((item) => item.command.id === command.id)
      ? this.queue.map((item) =>
          item.command.id === command.id ? { command, sent: answer.version } : item,
        )
      : [...this.queue, { command, sent: answer.version }]
    await this.save()
    try {
      await this.take(await this.reach(() => this.deps.remote.pull(this.copy?.version)))
    } catch (error) {
      if (!(error instanceof Unreachable || error instanceof ServerFailed)) throw error
    }
  }

  /** Send the waiting changes, oldest first. Stops at the first lost signal. */
  private async flush(): Promise<void> {
    for (const item of this.waiting) {
      const replace = (next: Partial<Pending>) => {
        this.queue = this.queue.map((other) =>
          other.command.id === item.command.id ? { ...other, ...next } : other,
        )
        return this.save()
      }
      try {
        const answer = await this.reach(() => this.deps.remote.command(item.command))
        if (answer.status < 400) await this.confirm(item.command, answer)
        else await replace({ refused: reasonIn(answer.body) })
      } catch (error) {
        if (error instanceof Unreachable) return
        if (!(error instanceof ServerFailed)) throw error
        const attempts = (item.attempts ?? 0) + 1
        await replace(
          attempts < MAX_ATTEMPTS ? { attempts } : { attempts, refused: reasonIn(error.body) },
        )
        return
      }
    }
  }

  /** Take a pulled copy in, unless this device already has a newer one. */
  private async take(pulled: { version: number; snapshot: Snapshot | null }): Promise<boolean> {
    this.pulledAt = Date.now()
    const held = this.copy?.version
    if (!pulled.snapshot || (held !== undefined && pulled.version <= held)) return false
    this.copy = new Store(pulled.snapshot)
    this.queue = this.queue.filter(
      (item) => item.sent === undefined || item.sent > pulled.version,
    )
    await this.save({ copy: true })
    return true
  }

  /** Get what changed on the server since the copy. */
  async pull(): Promise<void> {
    const held = this.copy?.version
    const pulled = await this.reach(() => this.deps.remote.pull(held))
    const changed = await this.deps.exclusive(async () => {
      // Another tab may have moved on while this was on its way.
      await this.reload()
      return this.take(pulled)
    })
    if (changed) this.deps.onChange()
  }

  /** Send what waits, then get what's new. One at a time; never throws `Unreachable`. */
  sync(): Promise<void> {
    return (this.running ??= this.syncNow().finally(() => {
      this.running = null
    }))
  }

  private async syncNow(): Promise<void> {
    const { exclusive, onChange } = this.deps
    try {
      const before = JSON.stringify(this.queue)
      await exclusive(async () => {
        await this.reload()
        if (this.waiting.length) await this.flush()
      })
      if (JSON.stringify(this.queue) !== before) onChange()
      await this.pull()
    } catch (error) {
      if (!(error instanceof Unreachable || error instanceof ServerFailed)) throw error
    }
  }

  /** Try refused changes again (all of them, or one). */
  async retry(id?: string): Promise<void> {
    await this.edit((queue) =>
      queue.map(({ command, sent, ...item }) =>
        item.refused && (!id || command.id === id) ? { command } : { command, sent, ...item },
      ),
    )
    await this.sync()
  }

  /** Give a refused change up. */
  discard(id: string): Promise<void> {
    return this.edit((queue) => queue.filter((item) => !(item.refused && item.command.id === id)))
  }

  private async edit(change: (queue: Pending[]) => Pending[]): Promise<void> {
    await this.deps.exclusive(async () => {
      await this.reload()
      this.queue = change(this.queue)
      await this.save()
    })
    this.deps.onChange()
  }
}

type ErrorBody = {
  error?: { code?: string; message?: string; details?: { errors?: { msg?: string }[] } }
}

function reasonIn(body: unknown): { code: string; message: string } {
  const error = (body as ErrorBody | null)?.error
  return {
    code: error?.code ?? 'unknown',
    message:
      error?.details?.errors?.[0]?.msg ??
      error?.message ??
      'The server could not save this change.',
  }
}
