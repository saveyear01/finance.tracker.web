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
import { planAmounts } from '../functions/api/engine/savings-plan.ts'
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
const ada = { userId: me, sessionId: session }
function device(storage: Storage = memoryStorage(), who = ada) {
  const link: Link = { up: true, loseAnswers: false, fail: false }
  const call = async (operation: Operation) => {
    if (!link.up) throw new Unreachable()
    if (link.fail) throw new ServerFailed(500, { error: { code: 'internal_error', message: 'No' } })
    const reply = await answer(sql, who, operation)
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
    userId: who.userId,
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
  await b.post('/funds/', { name: 'Savings', wallet_id: bpi.id })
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

// --- an allocation lives in one wallet --------------------------------------

type Fund = {
  id: string
  name: string
  wallet_id: string | null
  balance: string
  holdings: { wallet_name: string; balance: string }[]
}
type Leg = { group_id: string; wallet_name: string; fund_name: string; amount: string }
type Device = ReturnType<typeof device>

const makeFund = (d: Device, name: string, wallet_id: string) =>
  d.post('/funds/', { name, wallet_id }) as unknown as Promise<Fund>
const fundNamed = async (d: Device, name: string) =>
  (await d.get<Fund[]>('/funds/')).find((fund) => fund.name === name)!
/** "BDO 100.00, Cash -5.00" */
const places = async (d: Device, name: string) =>
  (await fundNamed(d, name)).holdings.map((h) => `${h.wallet_name} ${h.balance}`).join(', ')
const change = async (d: Device, method: 'PUT' | 'DELETE', path: string, body?: unknown) => {
  const { status, body: answered } = await d.sync.change({ method, path, body })
  const code = (answered as { error?: { code: string } } | null)?.error?.code
  return { status, code, body: answered }
}
const legs = (answered: unknown) =>
  (answered as Leg[]).map((l) => `${l.wallet_name}/${l.fund_name} ${l.amount}`)
/** As before the rule: an entry in a wallet that isn't the allocation's. */
async function spread(d: Device, fund: Fund, wallet_id: string, type: string, amount: string) {
  const group = randomUUID()
  await sql`insert into public.transactions (id, wallet_id, fund_id, type, amount, date, group_id)
            values (${randomUUID()}, ${wallet_id}, ${fund.id}, ${type}, ${amount}, '2026-12-01', ${group})`
  await sql`insert into public.wallet_fund_balances (wallet_id, fund_id, balance)
            values (${wallet_id}, ${fund.id}, ${amount})
            on conflict (wallet_id, fund_id)
            do update set balance = wallet_fund_balances.balance + excluded.balance`
  await sql`update public.households set version = version + 1`
  await d.sync.sync()
  return group
}

test('income, expense and a split only need the allocation', async () => {
  const a = device()
  const bdo = await a.wallet('BDO', '0')
  const maya = await a.wallet('Maya', '0')
  const needs = await makeFund(a, 'Needs', bdo.id)
  const emergency = await makeFund(a, 'Emergency', maya.id)
  await change(a, 'PUT', '/allocation-rules/', {
    rules: [
      { fund_id: needs.id, percentage: 70 },
      { fund_id: emergency.id, percentage: 30 },
    ],
  })
  a.link.up = false // the browser's copy of the rules, then the server's
  const split = await a.post('/transactions/income/', { auto_allocate: true, amount: '100.01' })
  assert.deepEqual(legs(split).sort(), ['BDO/Needs 70.01', 'Maya/Emergency 30.00'])
  assert.deepEqual(
    legs(await a.post('/transactions/expense/', { fund_id: emergency.id, amount: '5' })),
    ['Maya/Emergency -5.00'],
  )
  // A wallet sent along doesn't change where it lives.
  assert.deepEqual(
    legs(
      await a.post('/transactions/income/', { fund_id: needs.id, wallet_id: maya.id, amount: '1' }),
    ),
    ['BDO/Needs 1.00'],
  )
  a.link.up = true
  await a.sync.sync()
  assert.equal(a.sync.pending.length, 0)
  const walletsNow = (await a.get('/wallets/')).map((w) => `${w.name} ${w.balance}`)
  assert.deepEqual(walletsNow, ['BDO 71.01', 'Maya 25.00'])

  // Editing the split keeps each share where it went, even after a change of wallet.
  await change(a, 'PUT', `/funds/${emergency.id}/wallet/`, { wallet_id: bdo.id })
  const group = (split as unknown as Leg[])[0].group_id
  const edited = await change(a, 'PUT', `/transactions/income/${group}/`, {
    auto_allocate: true, amount: '200.02',
  })
  assert.deepEqual(legs(edited.body).sort(), ['BDO/Needs 140.02', 'Maya/Emergency 60.00'])
  await settled(a.sync)
})

test('bills, debts and reminders are paid from the allocation alone', async () => {
  const a = device()
  const bdo = await a.wallet('BDO', '0')
  const needs = await makeFund(a, 'Needs', bdo.id)
  const bill = await a.post('/upcoming-expenses/', {
    name: 'Internet', amount: '100', due_date: '2026-12-20', recurrence: 'none',
  })
  await a.post(`/upcoming-expenses/${bill.id}/payments/`, {
    due_date: '2026-12-20', fund_id: needs.id, amount: '100',
  })
  const debt = await a.post('/debts/', {
    name: 'Car', lender: 'BDO', principal: '500', opened_on: '2026-12-01', rate_kind: 'fixed',
  })
  await a.post(`/debts/${debt.id}/payments/`, { fund_id: needs.id, amount: '50' })
  const reminder = (await a.post('/reminders/', {
    title: 'Card', due_date: '2026-12-31', action: { kind: 'expense', fund_id: needs.id },
  })) as unknown as { id: string; action: { wallet_name: string; complete: boolean } }
  assert.equal(reminder.action.wallet_name, 'BDO')
  assert.equal(reminder.action.complete, true)
  await a.post(`/reminders/${reminder.id}/done/`, {
    due_date: '2026-12-31', action: { kind: 'expense', fund_id: needs.id, amount: '7' },
  })
  assert.equal(await places(a, 'Needs'), 'BDO -157.00')
  await settled(a.sync)
})

test('choosing a wallet gathers everything there, borrowed money too', async () => {
  const a = device()
  const bdo = await a.wallet('BDO', '0')
  const landbank = await a.wallet('Landbank', '0')
  const cash = await a.wallet('Cash', '0')
  const debt = await makeFund(a, 'Debt', bdo.id)
  await a.post('/transactions/income/', { fund_id: debt.id, amount: '100' })
  await spread(a, debt, landbank.id, 'expense', '-130')
  await spread(a, debt, cash.id, 'income', '20')
  await sql`update public.funds set wallet_id = null where id = ${debt.id}`
  await sql`update public.households set version = version + 1`
  await a.sync.sync()

  const refused = await a.post(
    '/transactions/expense/', { fund_id: debt.id, amount: '1' }, 422,
  )
  assert.equal(
    (refused as unknown as { error: { code: string } }).error.code, 'fund_without_wallet',
  )

  assert.equal((await change(a, 'PUT', `/funds/${debt.id}/wallet/`, { wallet_id: bdo.id })).status, 200)
  assert.equal(await places(a, 'Debt'), 'BDO -10.00')
  assert.equal((await fundNamed(a, 'Debt')).wallet_id, bdo.id)
  const moved = await a.get<{ items: Leg[] }>('/transactions/', 'type=transfer')
  assert.equal(new Set(moved.items.map((l) => l.group_id)).size, 2, 'one transfer per wallet')
  // Again changes nothing.
  await change(a, 'PUT', `/funds/${debt.id}/wallet/`, { wallet_id: bdo.id })
  const again = await a.get<{ items: Leg[] }>('/transactions/', 'type=transfer')
  assert.equal(again.items.length, 4)
  await settled(a.sync)
})

test('an old entry keeps its wallet when edited; what a delete leaves can be gathered', async () => {
  const a = device()
  const bdo = await a.wallet('BDO', '0')
  const cash = await a.wallet('Cash', '0')
  const needs = await makeFund(a, 'Needs', bdo.id)
  const wants = await makeFund(a, 'Wants', bdo.id)
  const old = await spread(a, needs, cash.id, 'expense', '-30')
  await change(a, 'PUT', `/funds/${needs.id}/wallet/`, { wallet_id: bdo.id })
  const path = `/transactions/expense/${old}/`
  const same = await change(a, 'PUT', path, { fund_id: needs.id, amount: '30', note: 'Taxi' })
  assert.deepEqual(legs(same.body), ['Cash/Needs -30.00'])
  assert.equal(await places(a, 'Needs'), 'BDO -30.00')
  // Another allocation means another wallet: its own.
  const other = await change(a, 'PUT', path, { fund_id: wants.id, amount: '30' })
  assert.deepEqual(legs(other.body), ['BDO/Wants -30.00'])
  assert.equal(await places(a, 'Needs'), 'Cash 30.00, BDO -30.00')
  await change(a, 'PUT', `/funds/${needs.id}/wallet/`, { wallet_id: bdo.id })
  assert.equal(await places(a, 'Needs'), '')
  await settled(a.sync)
})

test('a move goes between wallets; only Unallocated is transferred', async () => {
  const a = device()
  const bdo = await a.wallet('BDO', '100')
  const maya = await a.wallet('Maya', '0')
  const needs = await makeFund(a, 'Needs', bdo.id)
  const saved = await makeFund(a, 'Saved', maya.id)
  const loose = await a.fund()
  const move = (body: object, status = 201) => a.post('/transactions/reallocation/', body, status)
  const code = (answered: unknown) => (answered as { error: { code: string } }).error.code

  assert.equal(
    code(await move({ from_fund_id: loose, to_fund_id: needs.id, amount: '1' }, 422)),
    'wallet_required',
  )
  await move({ wallet_id: bdo.id, from_fund_id: loose, to_fund_id: needs.id, amount: '80' })
  const across = await move({ from_fund_id: needs.id, to_fund_id: saved.id, amount: '50' })
  assert.deepEqual(legs(across), ['BDO/Needs -50.00', 'Maya/Saved 50.00'])
  assert.equal(
    code(await move({ from_fund_id: needs.id, to_fund_id: saved.id, amount: '31' }, 409)),
    'insufficient_funds',
  )
  // Back to Unallocated stays in the wallet it was in.
  const back = await move({ from_fund_id: saved.id, to_fund_id: loose, amount: '10' })
  assert.deepEqual(legs(back), ['Maya/Saved -10.00', 'Maya/Unallocated 10.00'])
  const group = (across as unknown as Leg[])[0].group_id
  const edited = await change(a, 'PUT', `/transactions/reallocation/${group}/`, {
    from_fund_id: needs.id, to_fund_id: saved.id, amount: '60',
  })
  assert.deepEqual(legs(edited.body), ['BDO/Needs -60.00', 'Maya/Saved 60.00'])

  const send = (fund_id: string, status: number) =>
    a.post('/transactions/transfer/', {
      from_wallet_id: bdo.id, to_wallet_id: maya.id, fund_id, amount: '5',
    }, status)
  assert.equal(code(await send(needs.id, 409)), 'fund_has_one_wallet')
  await send(loose, 201)
  await settled(a.sync)
})

test('a wallet an allocation lives in cannot be archived; Unallocated has none', async () => {
  const a = device()
  const bdo = await a.wallet('BDO', '0')
  const cash = await a.wallet('Cash', '0')
  const needs = await makeFund(a, 'Needs', bdo.id)
  assert.equal((await change(a, 'DELETE', `/wallets/${bdo.id}/`)).code, 'wallet_has_funds')
  await change(a, 'DELETE', `/funds/${needs.id}/`)
  assert.equal((await change(a, 'DELETE', `/wallets/${bdo.id}/`)).status, 204)
  // Back without a wallet: its old one is gone.
  const restored = await a.post(`/funds/${needs.id}/restore/`, undefined, 200)
  assert.equal(restored.wallet_id, null)
  assert.equal(
    (await change(a, 'PUT', `/funds/${needs.id}/wallet/`, { wallet_id: bdo.id })).code,
    'wallet_archived',
  )
  await a.post('/transactions/income/', { fund_id: needs.id, amount: '1' }, 422)
  await change(a, 'PUT', `/funds/${needs.id}/wallet/`, { wallet_id: cash.id })
  await a.post('/transactions/income/', { fund_id: needs.id, amount: '1' })
  await a.wallet('GCash', '5')
  assert.equal(
    (await change(a, 'PUT', `/funds/${await a.fund()}/wallet/`, { wallet_id: cash.id })).code,
    'fund_is_system',
  )
  await settled(a.sync)
})

test('the migration links only allocations whose money is in one wallet', async () => {
  const a = device()
  const bdo = await a.wallet('BDO', '50')
  const cash = await a.wallet('Cash', '0')
  for (const name of ['One', 'Two', 'Empty']) await makeFund(a, name, cash.id)
  const [one, two] = [await fundNamed(a, 'One'), await fundNamed(a, 'Two')]
  await spread(a, one, bdo.id, 'income', '10')
  await spread(a, two, bdo.id, 'income', '10')
  await spread(a, two, cash.id, 'expense', '-10') // nets to zero, still in both
  await sql`alter table public.funds drop column wallet_id`
  await sql.file(
    new URL('../migrations/20270102024157_fund_wallet.sql', import.meta.url).pathname,
  )
  await a.sync.sync()
  const linked = (await a.get<Fund[]>('/funds/')).map((f) => [f.name, f.wallet_id])
  assert.deepEqual(linked, [
    ['Unallocated', null], ['One', bdo.id], ['Two', null], ['Empty', null],
  ])
  await settled(a.sync)
})

// --- savings -----------------------------------------------------------------

test('the amounts always add up, whatever is asked for', () => {
  const random = (low: number, high: number) => low + Math.floor(Math.random() * (high - low + 1))
  for (let i = 0; i < 20_000; i++) {
    const times = random(1, 200)
    const smallest = random(1, 5000)
    const target = times * smallest + random(-50, 1_000_000)
    for (const spread of ['equal', 'climb', 'small'] as const) {
      const made = planAmounts(target, times, smallest, spread)
      if (target <= 0 || times * smallest > target) {
        assert.equal(made, null)
        continue
      }
      assert.equal(made!.length, times)
      assert.equal(made!.reduce((a, b) => a + b, 0), target)
      assert.ok(made!.every((n, k) => Number.isInteger(n) && n >= (made![k - 1] ?? smallest)))
    }
  }
})

type Saving = {
  id: string
  purpose: string
  description: string | null
  saved: string
  remaining: string
  reached: boolean
  ahead: number
  is_mine: boolean
  amounts: { id: string; amount: string; is_in: boolean }[]
  history: { id: string; amount: string; count: number; by_name: string; put_in_on: string }[]
}
const trip = {
  purpose: 'Japan', target: '1000', use_on: '2027-06-30', visibility: 'everyone',
  plan: { times: 10, smallest: '50', spread: 'climb' },
}
const save = async (d: Device, body: object) =>
  (await d.post('/savings/', body)) as unknown as Saving

test('a saving made, filled and changed offline lands the same on the server', async () => {
  const a = device()
  await a.wallet('BPI')
  a.link.up = false
  const made = await save(a, { ...trip, kept_in: 'Envelope', description: '' })
  assert.equal(made.amounts.length, 10)
  assert.equal(made.description, null)
  const ids = made.amounts.map((each) => each.id)
  const path = `/savings/${made.id}`
  const two = (await a.post(`${path}/put-ins/`, { amount_ids: [ids[0], ids[9], ids[0]] })) as unknown as Saving
  assert.equal(two.history.length, 1)
  assert.deepEqual([two.history[0].count, two.history[0].by_name], [2, 'Ada'])
  assert.equal(two.saved, two.history[0].amount)
  await a.post(`${path}/put-ins/`, { amount_ids: [ids[0]] }, 409)
  await a.post(`${path}/put-ins/`, { amount_ids: [] }, 422)

  // Words only: the amounts stay. A new target: what's in stays, the rest is new.
  const words = await change(a, 'PUT', `${path}/`, { ...trip, purpose: 'Osaka', plan: null })
  assert.deepEqual((words.body as Saving).amounts, two.amounts)
  assert.equal(
    (await change(a, 'PUT', `${path}/`, { ...trip, target: '2000', plan: null })).code,
    'saving_plan_required',
  )
  const more = await change(a, 'PUT', `${path}/`, {
    ...trip, target: '2000', plan: { times: 4, smallest: '100', spread: 'equal' },
  })
  const changed = more.body as Saving
  assert.equal(changed.amounts.length, 6)
  assert.equal(changed.saved, two.saved)
  assert.equal(changed.amounts.reduce((total, each) => total + Number(each.amount), 0), 2000)
  await a.post(`${path}/put-ins/`, { amount_ids: [ids[1]] }, 409)

  const rest = changed.amounts.filter((each) => !each.is_in).map((each) => each.id)
  const full = (await a.post(`${path}/put-ins/`, { amount_ids: rest })) as unknown as Saving
  assert.deepEqual([full.reached, full.remaining], [true, '0.00'])
  const out = await change(a, 'DELETE', `${path}/put-ins/${two.history[0].id}/`)
  assert.equal((out.body as Saving).reached, false)

  a.link.up = true
  await a.sync.sync()
  assert.equal(a.sync.pending.length, 0)
  // No money moved, and nothing in Activity.
  assert.equal((await a.get('/wallets/'))[0].balance, '1000.00')
  assert.equal((await a.get<{ items: Leg[] }>('/transactions/')).items.length, 1)
  await settled(a.sync)
  assert.equal((await change(a, 'DELETE', `${path}/`)).status, 204)
  const [{ count }] = await sql`select count(*)::int as count from public.saving_amounts`
  assert.equal(count, 0)
  await settled(a.sync)
})

test('a saving refuses what cannot add up', async () => {
  const a = device()
  const codeOf = async (body: object) =>
    ((await a.post('/savings/', { ...trip, ...body }, 422)) as unknown as {
      error: { code: string }
    }).error.code
  assert.equal(await codeOf({ use_on: '2026-12-31' }), 'saving_date_passed')
  assert.equal(
    await codeOf({ plan: { times: 21, smallest: '50', spread: 'equal' } }), 'saving_plan_too_much',
  )
  assert.equal(await codeOf({ target: '1000.50' }), 'validation_error')
  assert.equal(await codeOf({ purpose: ' ' }), 'validation_error')
  assert.equal(
    await codeOf({ plan: { times: 201, smallest: '1', spread: 'equal' } }), 'validation_error',
  )
})

test('"only me" never reaches anyone else, and only its maker can share or delete', async () => {
  const ben = randomUUID()
  const bens = randomUUID()
  const [home] = await sql`select id from public.households`
  await sql`insert into auth.users (id, email) values (${ben}, 'ben@example.com')`
  await sql`insert into auth.sessions (id, user_id) values (${bens}, ${ben})`
  await sql`insert into public.users (id, household_id, email, first_name, last_name, is_active)
            values (${ben}, ${home.id}, 'ben@example.com', 'Ben', 'X', true)`
  const a = device()
  const b = device(memoryStorage(), { userId: ben, sessionId: bens })
  const gift = await save(a, { ...trip, purpose: 'Gift for Ben', visibility: 'me' })
  const shared = await save(a, trip)

  const copy = await b.sync.current()
  assert.ok(!JSON.stringify(copy.snapshot()).includes('Gift for Ben'))
  assert.ok(!JSON.stringify(copy.snapshot()).includes(gift.id), 'nor its amounts')
  assert.deepEqual((await b.get<Saving[]>('/savings/')).map((s) => s.purpose), ['Japan'])
  // Asking the server outright, past the app's own copy.
  for (const [method, path, body] of [
    ['PUT', `/savings/${gift.id}/`, { ...trip, plan: null }],
    ['POST', `/savings/${gift.id}/put-ins/`, { amount_ids: [gift.amounts[0].id] }],
    ['DELETE', `/savings/${gift.id}/`, undefined],
  ] as const) {
    const reply = await answer(sql, { userId: ben, sessionId: bens }, {
      op: 'command', command: { id: randomUUID(), method, path, body, today: '2026-12-31' },
    })
    assert.equal((reply.body as CommandAnswer).status, 404, `${method} ${path}`)
  }

  // Shared: Ben can put money in, not hide it or delete it.
  const path = `/savings/${shared.id}/`
  const put = (await b.post(`${path}put-ins/`, { amount_ids: [shared.amounts[0].id] })) as unknown as Saving
  assert.deepEqual([put.is_mine, put.history[0].by_name], [false, 'Ben'])
  assert.equal((await change(b, 'PUT', path, { ...trip, visibility: 'me', plan: null })).code, 'saving_not_yours')
  assert.equal((await change(b, 'DELETE', path)).code, 'saving_not_yours')
  // Ada hides it: gone from Ben's device at the next sync, along with what he had waiting.
  await a.sync.sync()
  b.link.up = false
  await b.post(`${path}put-ins/`, { amount_ids: [shared.amounts[1].id] })
  await change(a, 'PUT', path, { ...trip, visibility: 'me', plan: null })
  b.link.up = true
  await b.sync.sync()
  assert.equal((await b.get<Saving[]>('/savings/')).length, 0)
  assert.equal(b.sync.refused[0].refused?.code, 'saving_not_found')
  await settled(a.sync)
})
