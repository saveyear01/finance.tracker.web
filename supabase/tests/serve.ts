/**
 * The Supabase backend behind the old API's URLs, so the API's own test suite
 * can be run against it (see run.sh). Local Postgres only.
 *
 * It does what the web app does: reads are answered by the engine from a
 * pulled copy, changes go through the same `answer` the Edge Function calls.
 * After every change it also checks that applying the returned changes to the
 * copy gives exactly what a fresh pull does — which is what offline relies on.
 */
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { isDeepStrictEqual } from 'node:util'
import postgres from 'postgres'
import {
  type ExportedFile,
  type Method,
  run,
  Store,
} from '../functions/api/engine/index.ts'
import {
  answer,
  type Command,
  type CommandAnswer,
  type SyncAnswer,
} from '../functions/api/server.ts'

const url = process.env.TEST_DATABASE_URL!
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('The tests wipe their database: only a local one is allowed.')
}
const sql = postgres(url, { prepare: false, onnotice: () => undefined })

type Reply = { status: number; body?: unknown; headers?: Record<string, string> }
const error = (status: number, code: string, message: string): Reply => ({
  status,
  body: { error: { code, message } },
})

const localToday = () => new Date().toLocaleDateString('en-CA')
const sorted = (store: Store) =>
  Object.fromEntries(
    Object.entries(store.snapshot().tables).map(([table, rows]) => [
      table,
      rows.map((row) => JSON.stringify(row, Object.keys(row).sort())).sort(),
    ]),
  )

async function pull(who: { userId: string; sessionId: string }) {
  const { status, body } = await answer(sql, who, { op: 'sync' })
  return { status, body: body as SyncAnswer }
}

async function change(
  who: { userId: string; sessionId: string },
  request: Omit<Command, 'id' | 'today'>,
): Promise<Reply> {
  const before = await pull(who)
  if (before.status !== 200) return before
  const command = { ...request, id: randomUUID(), today: localToday() }
  const reply = await answer(sql, who, { op: 'command', command })
  if (reply.status !== 200) return reply
  const result = reply.body as CommandAnswer
  const copy = new Store(before.body.snapshot!)
  copy.apply(result.changes)
  const after = new Store((await pull(who)).body.snapshot!)
  if (!isDeepStrictEqual(sorted(copy), sorted(after))) {
    console.error('DIVERGED', request.method, request.path)
    return error(500, 'diverged', 'The copy and the database disagree.')
  }
  return { status: result.status, body: result.body }
}

/**
 * The API's suite is older than "an allocation lives in one wallet": it makes
 * allocations without one, and names a wallet on every entry. So an allocation
 * made without a wallet starts as one from before the rule — none chosen — and
 * is linked to the first wallet an entry uses it in. Everything after that is
 * the engine's own doing; the rule itself is tested in sync.test.ts.
 */
async function createUnlinked(
  who: { userId: string; sessionId: string },
  body: Record<string, unknown>,
): Promise<Reply> {
  const wallet_id = randomUUID()
  await sql`insert into public.wallets (id, household_id, name, type)
            select ${wallet_id}, household_id, ${wallet_id}, 'bank'
            from public.users where id = ${who.userId}`
  const reply = await change(who, { method: 'POST', path: '/funds/', body: { ...body, wallet_id } })
  await sql`update public.funds set wallet_id = null where wallet_id = ${wallet_id}`
  await sql`delete from public.wallets where id = ${wallet_id}`
  return reply
}

async function linkFirstUse(userId: string, body: Record<string, unknown>): Promise<void> {
  const wallet = body.wallet_id
  const funds = [body.fund_id, body.from_fund_id, body.to_fund_id].filter(Boolean).map(String)
  if (typeof wallet !== 'string' || !(funds.length || body.auto_allocate)) return
  await sql`
    update public.funds f set wallet_id = w.id
    from public.wallets w, public.users u
    where w.id::text = ${wallet} and u.id = ${userId}
      and f.household_id = u.household_id and w.household_id = u.household_id
      and f.wallet_id is null and not f.is_unallocated
      and (f.id::text = any(${funds}) or ${body.auto_allocate === true})`
}

async function route(
  method: string,
  target: URL,
  raw: Buffer,
  type: string,
  cookie: string,
): Promise<Reply> {
  const path = target.pathname.replace(/^\/api/, '')
  let body: unknown
  if (type.includes('json') && raw.length) body = JSON.parse(raw.toString())

  if (path === '/auth/login/') {
    const { email = '', password = '' } = body as Record<string, string>
    const [user] = await sql`
      select id from auth.users where email = ${email.toLowerCase()} and password = ${password}`
    if (!user) return error(401, 'invalid_credentials', 'Invalid email or password.')
    const sessionId = randomUUID()
    await sql`insert into auth.sessions (id, user_id) values (${sessionId}, ${user.id})`
    const reply = await change(
      { userId: user.id, sessionId },
      { method: 'POST', path: '/users/me/signed-in/' },
    )
    const session = `access_token=${user.id}.${sessionId}; Path=/; HttpOnly`
    return reply.status === 200 ? { ...reply, headers: { 'set-cookie': session } } : reply
  }
  if (path === '/auth/logout/') {
    return { status: 204, headers: { 'set-cookie': 'access_token=; Path=/; Max-Age=0' } }
  }

  const [, userId, sessionId] = /access_token=([0-9a-f-]+)\.([0-9a-f-]+)/.exec(cookie) ?? []
  if (!userId) return error(401, 'not_authenticated', 'Authentication is required.')
  const who = { userId, sessionId }

  const logo = /^\/wallets\/([^/]+)\/logo\/$/.exec(path)
  if (logo && method === 'GET') {
    const reply = await answer(sql, who, { op: 'logo', walletId: logo[1] })
    if (reply.status !== 200) return reply
    const { media_type, content } = reply.body as { media_type: string; content: string }
    return {
      status: 200,
      body: Buffer.from(content, 'base64'),
      headers: {
        'content-type': media_type,
        'content-security-policy': 'sandbox',
        'x-content-type-options': 'nosniff',
      },
    }
  }
  if (logo && method === 'PUT') {
    const form = await new Response(new Uint8Array(raw), { headers: { 'content-type': type } }).formData()
    const file = form.get('file') as File
    body = { content: Buffer.from(await file.arrayBuffer()).toString('base64') }
  }

  const query = target.search.slice(1)
  if (method !== 'GET' && body && typeof body === 'object') {
    const fields = body as Record<string, unknown>
    if (method === 'POST' && path === '/funds/' && !('wallet_id' in fields)) {
      return createUnlinked(who, fields)
    }
    await linkFirstUse(userId, (fields.action ?? fields) as Record<string, unknown>)
  }
  if (method !== 'GET') return change(who, { method: method as Method, path, query, body })

  const pulled = await pull(who)
  if (pulled.status !== 200) return pulled
  const result = run(
    new Store(pulled.body.snapshot!),
    userId,
    { id: randomUUID(), method, path, query, today: localToday() },
    new Date().toISOString().replace('Z', '000Z'),
  )
  if (path === '/export/' && result.status === 200) {
    const file = result.body as ExportedFile
    return {
      status: 200,
      body: Buffer.from(file.content),
      headers: {
        'content-type': file.media_type,
        'content-disposition': `attachment; filename="${file.filename}"`,
      },
    }
  }
  return result
}

createServer(async (request, response) => {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  let reply: Reply
  try {
    reply = await route(
      request.method!,
      new URL(request.url!, 'http://test'),
      Buffer.concat(chunks),
      request.headers['content-type'] ?? '',
      request.headers.cookie ?? '',
    )
  } catch (failure) {
    console.error(request.method, request.url, failure)
    reply = error(500, 'internal_error', String(failure))
  }
  const binary = Buffer.isBuffer(reply.body)
  response.writeHead(reply.status, { 'content-type': 'application/json', ...reply.headers })
  if (reply.status === 204) response.end()
  else response.end(binary ? (reply.body as Buffer) : JSON.stringify(reply.body))
}).listen(Number(process.env.PORT), '127.0.0.1', () => console.log('ready'))
