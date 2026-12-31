/**
 * Offline and back: the app's sync code against the function's own server
 * code, with a connection the tests can cut. Local Postgres only (sync.sh).
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, beforeEach, test } from 'node:test'
import postgres from 'postgres'
import { memoryStorage, type Storage } from '../../src/lib/offline/storage.ts'
import {
  type CommandAnswer,
  type Remote,
  ServerFailed,
  SessionEnded,
  Sync,
  Unreachable,
} from '../../src/lib/offline/sync.ts'
import type { Store } from '../functions/api/engine/index.ts'
import { answer, type Operation } from '../functions/api/server.ts'

const url = process.env.TEST_DATABASE_URL!
assert.ok(['localhost', '127.0.0.1'].includes(new URL(url).hostname), 'local databases only')
const sql = postgres(url, { prepare: false, onnotice: () => undefined })
after(() => sql.end())

type Row = Record<string, never> & { id: string; name: string; balance: string }
type Link = { up: boolean; loseAnswers: boolean; fail: boolean }

const me = randomUUID()
const session = randomUUID()

beforeEach(async () => {
  await sql`truncate auth.users, public.households cascade`
  const [home] = await sql`
    insert into public.households (id, name) values (${randomUUID()}, 'Home') returning id`
  await sql`insert into auth.users (id, email) values (${me}, 'ada@example.com')`
  await sql`insert into auth.sessions (id, user_id) values (${session}, ${me})`
  await sql`insert into public.users (id, household_id, email, first_name, last_name, is_active)
            values (${me}, ${home.id}, 'ada@example.com', 'Ada', 'Lovelace', true)`
})

let clock = Date.now()
function device(storage: Storage = memoryStorage()) {
  const link: Link = { up: true, loseAnswers: false, fail: false }
  const call = async (operation: Operation) => {
    if (!link.up) throw new Unreachable()
    if (link.fail) throw new ServerFailed(500, { error: { code: 'internal_error', message: 'No' } })
    const reply = await answer(sql, { userId: me, sessionId: session }, operation)
    if (link.loseAnswers) throw new Unreachable()
    if (reply.status === 401) throw new SessionEnded(reply.body)
    assert.equal(reply.status, 200, JSON.stringify(reply.body))
    // Over the wire and back.
    return JSON.parse(JSON.stringify(reply.body))
  }
  const remote: Remote = {
    pull: (version) => call({ op: 'sync', version }),
    command: (command) => call({ op: 'command', command }) as Promise<CommandAnswer>,
  }
  let last: Promise<unknown> = Promise.resolve()
  const sync = new Sync({
    userId: me,
    storage,
    remote,
    exclusive: (work) => {
      const next = last.then(work, work)
      last = next.catch(() => undefined)
      return next
    },
    onChange: () => undefined,
    newId: randomUUID,
    now: () => new Date((clock += 1)).toISOString().replace('Z', '000Z'),
    today: () => '2026-12-31',
  })
  const get = async <T = Row[]>(path: string, query?: string) =>
    (await sync.read({ method: 'GET', path, query })).body as T
  const post = async (path: string, body: unknown, status = 201) => {
    const result = await sync.change({ method: 'POST', path, body })
    assert.equal(result.status, status, JSON.stringify(result.body))
    return result.body as Row & Row[]
  }
  const wallet = (name: string, opening = '1000') =>
    post('/wallets/', { name, type: 'bank', opening_balance: opening })
  const fund = async () => (await get('/funds/'))[0].id
  const spend = async (wallet_id: string, amount: string, note = 'Food') =>
    post('/transactions/expense/', { wallet_id, fund_id: await fund(), amount, note })
  return { sync, link, storage, get, post, wallet, fund, spend }
}

const rows = (store: Store) =>
  Object.fromEntries(
    Object.entries(store.snapshot().tables).map(([table, all]) => [
      table,
      all.map((row) => JSON.stringify(row, Object.keys(row).sort())).sort(),
    ]),
  )

/** The device holds exactly what a brand new one pulls, and it reconciles. */
async function settled(sync: Sync) {
  const fresh = device()
  assert.deepEqual(rows(await sync.current()), rows(await fresh.sync.current()))
  const off = await sql`
    select 1 from public.wallet_fund_balances b
    full join (select wallet_id, fund_id, sum(amount) as total
               from public.transactions group by 1, 2) t using (wallet_id, fund_id)
    where coalesce(b.balance, 0) <> coalesce(t.total, 0)`
  assert.equal(off.length, 0, 'every balance is the sum of its entries')
}

test('changes made offline show at once and sync in order when back', async () => {
  const a = device()
  await a.wallet('BPI')
  a.link.up = false
  // Everything here hangs on ids made up offline: a wallet, an entry in it,
  // an edit of that entry, a bill and its payment.
  const cash = await a.wallet('Cash', '500')
  const [entry] = await a.spend(cash.id, '120')
  const edit = await a.sync.change({
    method: 'PUT',
    path: `/transactions/expense/${(entry as unknown as { group_id: string }).group_id}/`,
    body: { wallet_id: cash.id, fund_id: await a.fund(), amount: '150', note: 'Dinner' },
  })
  assert.equal(edit.status, 200)
  const bill = await a.post('/upcoming-expenses/', {
    name: 'Internet', amount: '100', due_date: '2026-12-20', recurrence: 'monthly',
  })
  await a.post(`/upcoming-expenses/${bill.id}/payments/`, {
    due_date: '2026-12-20', wallet_id: cash.id, fund_id: await a.fund(), amount: '100',
  })
  assert.equal((await a.get('/wallets/')).find((w) => w.name === 'Cash')?.balance, '250.00')
  assert.equal(a.sync.waiting.length, 5)
  const [{ count }] = await sql`select count(*)::int as count from public.wallets`
  assert.equal(count, 1, 'nothing has reached the server')

  a.link.up = true
  await a.sync.sync()
  assert.equal(a.sync.pending.length, 0)
  assert.equal((await a.get('/wallets/')).find((w) => w.id === cash.id)?.balance, '250.00')
  await settled(a.sync)
})

test('offline changes survive the app being closed', async () => {
  const a = device()
  const bpi = await a.wallet('BPI')
  a.link.up = false
  await a.spend(bpi.id, '40')
  const reopened = device(a.storage)
  reopened.link.up = false
  assert.equal((await reopened.get('/wallets/'))[0].balance, '960.00')
  reopened.link.up = true
  await reopened.sync.sync()
  assert.equal(reopened.sync.pending.length, 0)
  await settled(reopened.sync)
})

test('a change whose answer is lost is never applied twice', async () => {
  const a = device()
  const bpi = await a.wallet('BPI')
  a.link.loseAnswers = true
  await a.spend(bpi.id, '40')
  assert.equal((await a.get('/wallets/'))[0].balance, '960.00')
  assert.equal(a.sync.waiting.length, 1)
  a.link.loseAnswers = false
  await a.sync.sync()
  await a.sync.sync()
  assert.equal(a.sync.pending.length, 0)
  const [{ count }] = await sql`
    select count(*)::int as count from public.transactions where type = 'expense'`
  assert.equal(count, 1)
  await settled(a.sync)
})

test('what the server refuses is kept with its reason; the rest syncs', async () => {
  const a = device()
  const b = device()
  const bpi = await a.wallet('BPI')
  const cash = await a.wallet('Cash', '0')
  await b.sync.current()
  const move = async (d: typeof a, amount: string) =>
    d.post('/transactions/transfer/', {
      from_wallet_id: bpi.id, to_wallet_id: cash.id, fund_id: await d.fund(), amount,
    })
  a.link.up = false
  await move(a, '800')
  await a.spend(cash.id, '10')
  await move(b, '700')

  a.link.up = true
  await a.sync.sync()
  assert.equal(a.sync.waiting.length, 0)
  assert.equal(a.sync.refused.length, 1)
  assert.deepEqual(a.sync.refused[0].refused, {
    code: 'insufficient_funds',
    message: 'BPI only has 300.00 in Unallocated.',
  })
  // Off the balances while it waits.
  const balances = async () => (await a.get('/wallets/')).map((w) => w.balance)
  assert.deepEqual(await balances(), ['300.00', '690.00'])

  await a.sync.retry()
  assert.equal(a.sync.refused.length, 1, 'still not enough')
  await b.post('/transactions/income/', {
    wallet_id: bpi.id, fund_id: await b.fund(), amount: '1000',
  })
  await a.sync.retry(a.sync.refused[0].command.id)
  assert.equal(a.sync.pending.length, 0)
  assert.deepEqual(await balances(), ['500.00', '1490.00'])
  await settled(a.sync)
})

test('discarding a refused change leaves everything else alone', async () => {
  const a = device()
  const b = device()
  const bpi = await a.wallet('BPI', '0')
  a.link.up = false
  await a.sync.change({ method: 'DELETE', path: `/wallets/${bpi.id}/` })
  assert.equal((await a.get('/wallets/')).length, 0)
  await b.post('/funds/', { name: 'Savings' })
  await b.post('/transactions/income/', {
    wallet_id: bpi.id,
    fund_id: (await b.get('/funds/')).find((f) => f.name === 'Savings')!.id,
    amount: '5',
  })
  a.link.up = true
  await a.sync.sync()
  assert.equal(a.sync.refused[0].refused?.code, 'wallet_has_balance')
  await a.sync.discard(a.sync.refused[0].command.id)
  assert.equal(a.sync.pending.length, 0)
  assert.equal((await a.get('/wallets/'))[0].balance, '5.00')
  await settled(a.sync)
})

test('a refusal offline is told at once and not queued', async () => {
  const a = device()
  const bpi = await a.wallet('BPI')
  const cash = await a.wallet('Cash', '0')
  a.link.up = false
  const refused = await a.post(
    '/transactions/transfer/',
    { from_wallet_id: bpi.id, to_wallet_id: cash.id, fund_id: await a.fund(), amount: '5000' },
    409,
  )
  assert.equal((refused as unknown as { error: { code: string } }).error.code, 'insufficient_funds')
  assert.equal(a.sync.pending.length, 0)
})

test('an online change on a stale copy also brings in what it missed', async () => {
  const a = device()
  const b = device()
  await a.wallet('BPI')
  await b.wallet('Cash', '20')
  await a.wallet('GCash', '30')
  assert.deepEqual((await a.get('/wallets/')).map((w) => w.name), ['BPI', 'Cash', 'GCash'])
  assert.equal(a.sync.pending.length, 0)
  await settled(a.sync)
})

test('two devices starting out offline agree on Unallocated', async () => {
  const a = device()
  const b = device()
  await a.sync.current()
  await b.sync.current()
  a.link.up = b.link.up = false
  const first = await a.wallet('BPI', '100')
  const second = await b.wallet('Cash', '50')
  await a.spend(first.id, '10')
  await b.spend(second.id, '20')
  a.link.up = b.link.up = true
  await a.sync.sync()
  await b.sync.sync()
  await a.sync.sync()
  assert.equal(a.sync.pending.length + b.sync.pending.length, 0)
  assert.equal((await a.get('/funds/'))[0].balance, '120.00')
  await settled(a.sync)
  await settled(b.sync)
})

test('two devices spending the same money at the same moment take turns', async () => {
  const a = device()
  const bpi = await a.wallet('BPI', '100')
  const cash = await a.wallet('Cash', '0')
  const fund_id = await a.fund()
  const results = await Promise.all(
    Array.from({ length: 6 }, () =>
      device().sync.change({
        method: 'POST',
        path: '/transactions/transfer/',
        body: { from_wallet_id: bpi.id, to_wallet_id: cash.id, fund_id, amount: '60' },
      }),
    ),
  )
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409, 409, 409, 409])
  await a.sync.sync()
  await settled(a.sync)
})

test('a change that keeps failing the server stops blocking the queue', async () => {
  const a = device()
  const bpi = await a.wallet('BPI')
  a.link.up = false
  await a.spend(bpi.id, '10')
  a.link.up = a.link.fail = true
  for (let i = 0; i < 5; i++) await a.sync.sync()
  assert.equal(a.sync.refused.length, 1)
  a.link.fail = false
  await a.sync.retry()
  assert.equal(a.sync.pending.length, 0)
  await settled(a.sync)
})

test('an ended session keeps the waiting changes', async () => {
  const a = device()
  const bpi = await a.wallet('BPI')
  a.link.up = false
  await a.spend(bpi.id, '10')
  a.link.up = true
  await sql`delete from auth.sessions`
  await assert.rejects(a.sync.sync(), SessionEnded)
  assert.equal(a.sync.waiting.length, 1)
  await sql`insert into auth.sessions (id, user_id) values (${session}, ${me})`
  await a.sync.sync()
  assert.equal(a.sync.pending.length, 0)
  await settled(a.sync)
})

test('ids chosen to hit another household can neither read nor overwrite it', async () => {
  const a = device()
  await a.wallet('BPI')
  const [entry] = await sql`select group_id from public.transactions`
  const other = randomUUID()
  const [home] = await sql`
    insert into public.households (id, name) values (${randomUUID()}, 'Other') returning id`
  const theirs = randomUUID()
  await sql`insert into auth.users (id, email) values (${other}, 'eve@example.com')`
  await sql`insert into auth.sessions (id, user_id) values (${theirs}, ${other})`
  await sql`insert into public.users (id, household_id, email, first_name, last_name, is_active)
            values (${other}, ${home.id}, 'eve@example.com', 'Eve', 'X', true)`
  const [applied] = await sql`select id from public.applied_commands limit 1`
  const command = (id: string, method: 'POST' | 'DELETE', path: string, body?: unknown) =>
    answer(sql, { userId: other, sessionId: theirs }, {
      op: 'command', command: { id, method, path, body, today: '2026-12-31' },
    })
  // The same command id draws the same wallet id as Ada's.
  await assert.rejects(
    command(applied.id, 'POST', '/wallets/', { name: 'Mine', type: 'bank' }),
    /duplicate key/,
  )
  const reply = await command(randomUUID(), 'DELETE', `/transactions/${entry.group_id}/`)
  assert.equal((reply.body as CommandAnswer).status, 404)
  assert.deepEqual((await sql`select name from public.wallets`).map((w) => w.name), ['BPI'])
})
