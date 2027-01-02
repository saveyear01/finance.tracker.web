/**
 * The whole API as one function: data in, a request, an answer out.
 *
 * It runs in two places, unchanged. In the `api` Edge Function it works on the
 * household loaded from Postgres and its changes are written back. In the
 * browser it works on the copy kept there, which is what makes every screen —
 * and every rule — the same with no connection. Change a rule here and both
 * change.
 *
 * It has no side effects of its own: `run` returns what WOULD change, and the
 * caller applies it.
 */
import { getAllocation, replaceAllocation } from './allocations.ts'
import { type Context, idsFrom } from './context.ts'
import * as debts from './debts.ts'
import { ApiError, notFound, unauthorized } from './errors.ts'
import { buildExport } from './exports.ts'
import * as funds from './funds.ts'
import * as ledger from './ledger.ts'
import * as reminders from './reminders.ts'
import * as savings from './savings.ts'
import { type Changes, Draft, type Store } from './store.ts'
import * as upcoming from './upcoming.ts'
import { readUser, signedIn, updateProfile } from './users.ts'
import { date, parse, uuid } from './validate.ts'
import * as wallets from './wallets.ts'

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export type Request = {
  /** Seeds the ids of anything it creates, and marks it applied on the server. */
  id: string
  method: Method
  /** Without the query, e.g. "/wallets/". */
  path: string
  /** The query as a URL carries it, e.g. "today=2026-12-31". */
  query?: string
  body?: unknown
  /** The user's own calendar day. */
  today: string
}

export type Result = { status: number; body: unknown; changes: Changes }

type Route = (ctx: Context, request: { ids: string[]; query: Query; body: unknown }) => unknown
type Query = Record<string, string | string[]>
type Entry = { method: Method; pattern: RegExp; status: number; handle: Route }

const ROUTES: Entry[] = []

/** `:id` matches a UUID and `:day` a date, checked before the handler runs. */
function route(method: Method, path: string, handle: Route, status = 200): void {
  const pattern = new RegExp(`^${path.replace(/:(id|day)/g, '([^/]+)')}$`)
  const kinds = [...path.matchAll(/:(id|day)/g)].map((match) => match[1])
  ROUTES.push({
    method,
    pattern,
    status,
    handle: (ctx, request) =>
      handle(ctx, {
        ...request,
        ids: request.ids.map((value, index) =>
          parse(kinds[index] === 'day' ? date : uuid, value, 'path'),
        ),
      }),
  })
}

const CREATED = 201
const EMPTY = 204

route('GET', '/users/me/', (ctx) => readUser(ctx.user))
route('PATCH', '/users/me/', (ctx, { body }) => updateProfile(ctx, body))
route('POST', '/users/me/signed-in/', (ctx) => signedIn(ctx))

route('GET', '/wallets/', (ctx, { query }) => wallets.listWallets(ctx, query))
route('POST', '/wallets/', (ctx, { body }) => wallets.createWallet(ctx, body), CREATED)
route('GET', '/wallets/:id/', (ctx, { ids: [id] }) => wallets.getWallet(ctx, id))
route('PUT', '/wallets/:id/', (ctx, { ids: [id], body }) => wallets.updateWallet(ctx, id, body))
route('DELETE', '/wallets/:id/', (ctx, { ids: [id] }) => wallets.archiveWallet(ctx, id), EMPTY)
route('POST', '/wallets/:id/restore/', (ctx, { ids: [id] }) => wallets.restoreWallet(ctx, id))
route('PUT', '/wallets/:id/logo/', (ctx, { ids: [id], body }) => wallets.setLogo(ctx, id, body))
route('DELETE', '/wallets/:id/logo/', (ctx, { ids: [id] }) => wallets.removeLogo(ctx, id))

route('GET', '/funds/', (ctx, { query }) => funds.listFunds(ctx, query))
route('POST', '/funds/', (ctx, { body }) => funds.createFund(ctx, body), CREATED)
route('GET', '/funds/:id/', (ctx, { ids: [id] }) => funds.getFund(ctx, id))
route('PUT', '/funds/:id/', (ctx, { ids: [id], body }) => funds.updateFund(ctx, id, body))
route('PUT', '/funds/:id/in-total/', (ctx, { ids: [id], body }) => funds.setInTotal(ctx, id, body))
route('PUT', '/funds/:id/wallet/', (ctx, { ids: [id], body }) => funds.setWallet(ctx, id, body))
route('DELETE', '/funds/:id/', (ctx, { ids: [id] }) => funds.archiveFund(ctx, id), EMPTY)
route('POST', '/funds/:id/restore/', (ctx, { ids: [id] }) => funds.restoreFund(ctx, id))

route('GET', '/allocation-rules/', (ctx) => getAllocation(ctx))
route('PUT', '/allocation-rules/', (ctx, { body }) => replaceAllocation(ctx, body))

route('GET', '/transactions/', (ctx, { query }) => ledger.listTransactions(ctx, query))
route('GET', '/transactions/notes/', (ctx, { query }) => ledger.listNotes(ctx, query))
route('GET', '/transactions/by-note/', (ctx, { query }) => ledger.totalsByNote(ctx, query))
route('GET', '/transactions/by-note/days/', (ctx, { query }) => ledger.noteByDay(ctx, query))
route('GET', '/transactions/summary/', (ctx, { query }) => ledger.summary(ctx, query))
route('GET', '/transactions/groups/:id/', (ctx, { ids: [id] }) => ledger.getAction(ctx, id))
route(
  'POST',
  '/transactions/income/',
  (ctx, { body }) => ledger.recordIncome(ctx, parse(ledger.incomeCreate, body, 'body')),
  CREATED,
)
route(
  'POST',
  '/transactions/expense/',
  (ctx, { body }) => ledger.recordExpense(ctx, parse(ledger.expenseCreate, body, 'body')),
  CREATED,
)
route(
  'POST',
  '/transactions/reallocation/',
  (ctx, { body }) => ledger.reallocate(ctx, parse(ledger.reallocationCreate, body, 'body')),
  CREATED,
)
route(
  'POST',
  '/transactions/transfer/',
  (ctx, { body }) => ledger.transfer(ctx, parse(ledger.transferCreate, body, 'body')),
  CREATED,
)
route('PUT', '/transactions/income/:id/', (ctx, { ids: [id], body }) =>
  ledger.editIncome(ctx, id, body),
)
route('PUT', '/transactions/expense/:id/', (ctx, { ids: [id], body }) =>
  ledger.editExpense(ctx, id, body),
)
route('PUT', '/transactions/reallocation/:id/', (ctx, { ids: [id], body }) =>
  ledger.editReallocation(ctx, id, body),
)
route('PUT', '/transactions/transfer/:id/', (ctx, { ids: [id], body }) =>
  ledger.editTransfer(ctx, id, body),
)
route('PUT', '/transactions/adjustment/:id/', (ctx, { ids: [id], body }) =>
  ledger.editAdjustment(ctx, id, body),
)
route('DELETE', '/transactions/:id/', (ctx, { ids: [id] }) => ledger.deleteAction(ctx, id), EMPTY)

const BILLS = '/upcoming-expenses'
route('GET', `${BILLS}/`, (ctx) => upcoming.listExpenses(ctx))
route('POST', `${BILLS}/`, (ctx, { body }) => upcoming.createExpense(ctx, body), CREATED)
route('GET', `${BILLS}/due/`, (ctx, { query }) => upcoming.listDue(ctx, query))
route('GET', `${BILLS}/:id/`, (ctx, { ids: [id] }) => upcoming.getExpense(ctx, id))
route('PUT', `${BILLS}/:id/`, (ctx, { ids: [id], body }) => upcoming.updateExpense(ctx, id, body))
route('DELETE', `${BILLS}/:id/`, (ctx, { ids: [id] }) => upcoming.deleteExpense(ctx, id), EMPTY)
route('GET', `${BILLS}/:id/occurrences/:day/`, (ctx, { ids: [id, day] }) =>
  upcoming.getOccurrence(ctx, id, day),
)
route(
  'POST',
  `${BILLS}/:id/payments/`,
  (ctx, { ids: [id], body }) => upcoming.pay(ctx, id, body),
  CREATED,
)
route(
  'POST',
  `${BILLS}/:id/skips/`,
  (ctx, { ids: [id], body }) => upcoming.skip(ctx, id, body),
  CREATED,
)
route(
  'DELETE',
  `${BILLS}/:id/skips/:day/`,
  (ctx, { ids: [id, day] }) => upcoming.undoSkip(ctx, id, day),
  EMPTY,
)

route('GET', '/debts/', (ctx, { query }) => debts.listDebts(ctx, query))
route('PUT', '/debts/order/', (ctx, { query, body }) => debts.reorderDebts(ctx, query, body))
route('POST', '/debts/', (ctx, { body }) => debts.createDebt(ctx, body), CREATED)
route('GET', '/debts/:id/', (ctx, { ids: [id], query }) => debts.getDebt(ctx, id, query))
route('PUT', '/debts/:id/', (ctx, { ids: [id], body }) => debts.updateDebt(ctx, id, body))
route('DELETE', '/debts/:id/', (ctx, { ids: [id] }) => debts.deleteDebt(ctx, id), EMPTY)
route(
  'POST',
  '/debts/:id/rates/',
  (ctx, { ids: [id], body }) => debts.addRate(ctx, id, body),
  CREATED,
)
route('PUT', '/debts/:id/rates/:id/', (ctx, { ids: [id, rateId], body }) =>
  debts.updateRate(ctx, id, rateId, body),
)
route('DELETE', '/debts/:id/rates/:id/', (ctx, { ids: [id, rateId] }) =>
  debts.deleteRate(ctx, id, rateId),
)
route(
  'POST',
  '/debts/:id/charges/',
  (ctx, { ids: [id], body }) => debts.addCharge(ctx, id, body),
  CREATED,
)
route('PUT', '/debts/:id/charges/:id/', (ctx, { ids: [id, chargeId], body }) =>
  debts.updateCharge(ctx, id, chargeId, body),
)
route('DELETE', '/debts/:id/charges/:id/', (ctx, { ids: [id, chargeId] }) =>
  debts.deleteCharge(ctx, id, chargeId),
)
route(
  'POST',
  '/debts/:id/payments/',
  (ctx, { ids: [id], body }) => debts.pay(ctx, id, body),
  CREATED,
)

route('GET', '/reminders/', (ctx, { query }) => reminders.listReminders(ctx, query))
route(
  'POST',
  '/reminders/',
  (ctx, { query, body }) => reminders.createReminder(ctx, query, body),
  CREATED,
)
route('GET', '/reminders/occurrences/', (ctx, { query }) => reminders.listOccurrences(ctx, query))
route('GET', '/reminders/:id/', (ctx, { ids: [id], query }) =>
  reminders.getReminder(ctx, id, query),
)
route('PUT', '/reminders/:id/', (ctx, { ids: [id], query, body }) =>
  reminders.updateReminder(ctx, id, query, body),
)
route('DELETE', '/reminders/:id/', (ctx, { ids: [id] }) => reminders.deleteReminder(ctx, id), EMPTY)
route(
  'POST',
  '/reminders/:id/done/',
  (ctx, { ids: [id], query, body }) => reminders.markDone(ctx, id, query, body),
  CREATED,
)
route(
  'DELETE',
  '/reminders/:id/done/:day/',
  (ctx, { ids: [id, day] }) => reminders.undoDone(ctx, id, day),
  EMPTY,
)
route(
  'POST',
  '/reminders/:id/snoozes/',
  (ctx, { ids: [id], body }) => reminders.snooze(ctx, id, body),
  CREATED,
)

route('GET', '/savings/', (ctx) => savings.listSavings(ctx))
route('POST', '/savings/', (ctx, { body }) => savings.createSaving(ctx, body), CREATED)
route('GET', '/savings/:id/', (ctx, { ids: [id] }) => savings.getSaving(ctx, id))
route('PUT', '/savings/:id/', (ctx, { ids: [id], body }) => savings.updateSaving(ctx, id, body))
route('DELETE', '/savings/:id/', (ctx, { ids: [id] }) => savings.deleteSaving(ctx, id), EMPTY)
route(
  'POST',
  '/savings/:id/put-ins/',
  (ctx, { ids: [id], body }) => savings.putIn(ctx, id, body),
  CREATED,
)
route('DELETE', '/savings/:id/put-ins/:id/', (ctx, { ids: [id, putInId] }) =>
  savings.takeOut(ctx, id, putInId),
)

route('GET', '/export/', (ctx, { query }) => buildExport(ctx, query))

/** A repeated key becomes a list, like `include=…&include=…`. */
function readQuery(query = ''): Query {
  const params = new URLSearchParams(query)
  return Object.fromEntries(
    [...new Set(params.keys())].map((key) => {
      const values = params.getAll(key)
      return [key, values.length > 1 ? values : values[0]]
    }),
  )
}

/**
 * Answer one request against `store`, as `userId`, without changing it.
 * A refusal is an answer like any other, with no changes.
 */
export function run(store: Store, userId: string, request: Request, now: string): Result {
  try {
    const user = store.map('users').get(userId)
    if (!user?.is_active) throw unauthorized()
    const match = ROUTES.filter(({ method }) => method === request.method)
      // A fixed path before one with an id: "/debts/order/" is not a debt.
      .sort((a, b) => Number(a.pattern.source.includes('(')) - Number(b.pattern.source.includes('(')))
      .map((entry) => ({ entry, found: entry.pattern.exec(request.path) }))
      .find(({ found }) => found)
    if (!match) throw notFound('Not Found')

    const db = new Draft(store, now)
    const ctx: Context = {
      db,
      user,
      householdId: store.householdId,
      now,
      today: request.today,
      newId: idsFrom(request.id),
    }
    const body = match.entry.handle(ctx, {
      ids: match.found!.slice(1),
      query: readQuery(request.query),
      body: request.body,
    })
    return {
      status: match.entry.status,
      body: match.entry.status === EMPTY ? null : body,
      changes: db.changes(),
    }
  } catch (error) {
    if (error instanceof ApiError) {
      return { status: error.status, body: error.toBody(), changes: {} }
    }
    throw error
  }
}

export { Store } from './store.ts'
export type { Changes, Snapshot } from './store.ts'
export type { ExportedFile } from './exports.ts'
