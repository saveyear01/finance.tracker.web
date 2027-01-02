/**
 * The database side of the API: load a household, let the engine decide, write
 * back what it changed — in one transaction, one change at a time.
 *
 * Kept apart from index.ts (Deno, auth, HTTP) so the tests can run exactly
 * this against a local Postgres.
 */
import type { Sql, TransactionSql } from 'postgres'
import { isDate } from './engine/dates.ts'
import { type Changes, type Method, run, type Snapshot, Store } from './engine/index.ts'
import { TABLE_NAMES, TABLES, type TableName } from './engine/tables.ts'

/** A change to make. Sent again with the same `id`, it is never made twice. */
export type Command = {
  id: string
  method: Method
  path: string
  query?: string
  body?: unknown
  /** The user's own calendar day. */
  today: string
  /** For a change made offline: when it was made, UTC to the microsecond. */
  at?: string
}

export type Operation =
  | { op: 'sync'; version?: number }
  | { op: 'command'; command: Command }
  | { op: 'logo'; walletId: string }

export type SyncAnswer = { version: number; snapshot: Snapshot | null }
export type CommandAnswer = {
  status: number
  body: unknown
  changes: Changes
  /** The version the changes apply on top of, and the one they lead to. */
  from: number
  version: number
  /** It had already been made; pull to see what it did. */
  duplicate?: boolean
}
export type Answer = { status: number; body: unknown }

const refusal = (status: number, code: string, message: string): Answer => ({
  status,
  body: { error: { code, message } },
})

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const MICROS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/
const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value)

const stamp = (value: string) =>
  `to_char(${value} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`

type Household = { id: string; version: number; now: string }

/** Answer one operation for the signed-in user. */
export async function answer(
  sql: Sql,
  who: { userId: string; sessionId: string },
  operation: Operation,
): Promise<Answer> {
  return (await sql.begin(async (tx) => {
    const writing = operation?.op === 'command'
    const [member] = await tx<{ household_id: string; is_active: boolean; live: boolean }[]>`
      select u.household_id, u.is_active,
        exists (select 1 from auth.sessions s
                where s.id = ${who.sessionId} and s.user_id = u.id) as live
      from public.users u where u.id = ${who.userId}`
    if (!member) return refusal(401, 'token_invalid', 'Token is invalid.')
    // Gone the moment the password changes or the session signs out, however
    // long its access token still had to run.
    if (!member.live) {
      return refusal(401, 'token_revoked', 'Your session has ended. Please sign in again.')
    }
    if (!member.is_active) {
      return refusal(
        401,
        'inactive_account',
        'This account is inactive. Contact an administrator.',
      )
    }

    // A change holds the household until it lands: two devices spending the
    // same money take turns, and the second sees what the first left. A read
    // holds it just enough that the version and the rows are of one moment.
    const [row] = await tx<{ version: string; now: string }[]>`
      select version::text as version, ${tx.unsafe(stamp('clock_timestamp()'))} as now
      from public.households where id = ${member.household_id}
      ${writing ? tx`for update` : tx`for share`}`
    const household = { id: member.household_id, version: Number(row.version), now: row.now }

    if (operation?.op === 'sync') return sync(tx, household, who.userId, operation.version)
    if (operation?.op === 'logo') return logo(tx, household, operation.walletId)
    if (operation?.op === 'command') return command(tx, household, who.userId, operation.command)
    return refusal(422, 'unprocessable', 'Unknown operation.')
  })) as Answer
}

async function sync(
  tx: TransactionSql,
  household: Household,
  userId: string,
  held: number | undefined,
): Promise<Answer> {
  const snapshot = held === household.version ? null : await load(tx, household, userId)
  return { status: 200, body: { version: household.version, snapshot } satisfies SyncAnswer }
}

async function logo(tx: TransactionSql, household: Household, walletId: string): Promise<Answer> {
  const [found] = isUuid(walletId)
    ? await tx`
        select l.media_type, l.content from public.wallet_logos l
        join public.wallets w on w.id = l.wallet_id
        where w.id = ${walletId} and w.household_id = ${household.id}`
    : []
  if (!found) return refusal(404, 'wallet_logo_not_found', 'This wallet has no logo.')
  return { status: 200, body: { media_type: found.media_type, content: found.content } }
}

async function command(
  tx: TransactionSql,
  household: Household,
  userId: string,
  request: Command,
): Promise<Answer> {
  if (
    !isUuid(request?.id) ||
    !['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method) ||
    typeof request.path !== 'string' ||
    typeof request.today !== 'string' ||
    !isDate(request.today) ||
    (request.query !== undefined && typeof request.query !== 'string') ||
    (request.at !== undefined && !(MICROS.test(request.at) && Date.parse(request.at)))
  ) {
    return refusal(422, 'unprocessable', 'That change is malformed.')
  }

  const from = household.version
  const [applied] = await tx`
    select 1 from public.applied_commands
    where id = ${request.id} and household_id = ${household.id}`
  if (applied) {
    const body: CommandAnswer = {
      status: 200,
      body: null,
      changes: {},
      from,
      version: from,
      duplicate: true,
    }
    return { status: 200, body }
  }

  const store = new Store(await load(tx, household, userId))
  // A change made offline keeps the moment it was made, but never a future one.
  const now = request.at && request.at < household.now ? request.at : household.now
  const result = run(store, userId, request, now)
  if (result.status >= 400) {
    return { status: 200, body: { ...result, from, version: from } satisfies CommandAnswer }
  }

  await write(tx, store, result.changes)
  await tx`insert into public.applied_commands (id, household_id)
           values (${request.id}, ${household.id})`
  const [bumped] = await tx<{ version: string }[]>`
    update public.households set version = version + 1 where id = ${household.id}
    returning version::text as version`
  return {
    status: 200,
    body: {
      ...result,
      changes: withoutHeavy(result.changes),
      from,
      version: Number(bumped.version),
    } satisfies CommandAnswer,
  }
}

/** What the caller applies to its copy: no logo files, as in a snapshot. */
function withoutHeavy(changes: Changes): Changes {
  const logos = changes.wallet_logos
  if (!logos) return changes
  return {
    ...changes,
    wallet_logos: { ...logos, put: logos.put.map(({ content: _, ...row }) => row) },
  }
}

// --- reading ----------------------------------------------------------------

/** Other members are only a name on what they recorded. */
const OWN_ONLY = ['email', 'last_name', 'last_login']

/** The household's rows of `table` this user may have, as `p`. */
function visibleTo(table: TableName): string {
  const personal = TABLES[table].personal
    ? ` and (p.visibility = 'everyone' or p.created_by_user_id = $2::uuid)`
    : ''
  return `p.household_id = $1::uuid${personal}`
}

function selectTable(table: TableName): string {
  const { columns, scope, key, heavy = [] } = TABLES[table]
  const fields = Object.entries(columns)
    .filter(([column]) => !heavy.includes(column))
    .map(([column, kind]) => {
      const name = `t."${column}"`
      let value = name
      if (kind === 'timestamp') value = stamp(name)
      if (kind === 'date') value = `to_char(${name}, 'YYYY-MM-DD')`
      if (kind === 'time') value = `to_char(${name}, 'HH24:MI:SS')`
      if (kind === 'decimal') value = `${name}::text`
      if (table === 'users' && OWN_ONLY.includes(column)) {
        value = `case when t.id = $2::uuid then ${value} ${kind === 'text' ? "else ''" : ''} end`
      }
      return `'${column}', ${value}`
    })
  const where =
    scope === 'household_id'
      ? visibleTo(table).replaceAll('p.', 't.')
      : `t."${scope.column}" in
          (select p.id from public.${scope.parent} p where ${visibleTo(scope.parent)})`
  const order = ['created_at', ...key].map((column) => `t."${column}"`).join(', ')
  return `'${table}', (select coalesce(json_agg(json_build_object(${fields.join(', ')})
    order by ${order}), '[]'::json) from public.${table} t where ${where})`
}

const SNAPSHOT = `select json_build_object(${TABLE_NAMES.map(selectTable).join(', ')}) as tables`

async function load(tx: TransactionSql, household: Household, userId: string): Promise<Snapshot> {
  const [{ tables }] = await tx.unsafe(SNAPSHOT, [household.id, userId])
  return { version: household.version, household_id: household.id, tables }
}

// --- writing ----------------------------------------------------------------

/**
 * Deletes go children first, writes parents first. New rows are plain inserts,
 * never "insert or update": the ids come from the request, and one that hit a
 * row of another household must fail, not overwrite it.
 */
async function write(tx: TransactionSql, store: Store, changes: Changes): Promise<void> {
  for (const table of [...TABLE_NAMES].reverse()) {
    const gone = changes[table]?.del
    if (!gone?.length) continue
    const key = TABLES[table].key.map((column) => `"${column}"::text`).join(` || '/' || `)
    await tx.unsafe(`delete from public.${table} where ${key} = any($1::text[])`, [gone as never])
  }

  for (const table of TABLE_NAMES) {
    const rows = changes[table]?.put
    if (!rows?.length) continue
    const { key, columns } = TABLES[table]
    const held = store.map(table)
    const keyOf = (row: object) => key.map((k) => (row as Record<string, string>)[k]).join('/')
    const from = `from jsonb_populate_recordset(null::public.${table}, $1::text::jsonb) r`
    const names = Object.keys(columns)

    const known = rows.filter((row) => held.has(keyOf(row)))
    if (known.length) {
      const set = names.filter((n) => !key.includes(n)).map((n) => `"${n}" = r."${n}"`)
      const match = key.map((k) => `t."${k}" = r."${k}"`).join(' and ')
      await tx.unsafe(`update public.${table} t set ${set.join(', ')} ${from} where ${match}`, [
        JSON.stringify(known),
      ])
    }
    const added = rows.filter((row) => !held.has(keyOf(row)))
    if (added.length) {
      const list = names.map((n) => `"${n}"`).join(', ')
      await tx.unsafe(
        `insert into public.${table} (${list}) select ${names.map((n) => `r."${n}"`).join(', ')} ${from}`,
        [JSON.stringify(added)],
      )
    }
  }
}
