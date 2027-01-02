/** Wallets: where money sits — and their logos. */
import type { Context } from './context.ts'
import { conflict, notFound, unprocessable } from './errors.ts'
import { ensureUnallocated } from './funds.ts'
import { postEntry } from './ledger.ts'
import { cents, compare, dec, sum } from './money.ts'
import type { WalletRow } from './tables.ts'
import {
  amountOrZero,
  bool,
  name,
  object,
  oneOf,
  parse,
  rawText,
  withDefault,
} from './validate.ts'

const NAME_TAKEN = 'You already have a wallet with this name.'

const holdings = (ctx: Context, walletId: string) =>
  ctx.db.all('wallet_fund_balances').filter((row) => row.wallet_id === walletId)

function read(ctx: Context, wallet: WalletRow) {
  const logo = ctx.db.get('wallet_logos', wallet.id)
  return {
    id: wallet.id,
    name: wallet.name,
    type: wallet.type,
    balance: dec(sum(holdings(ctx, wallet.id).map((row) => cents(row.balance)))),
    archived_at: wallet.archived_at,
    created_at: wallet.created_at,
    // Versioned, so a new logo is a new URL.
    logo_url: logo ? `/wallets/${wallet.id}/logo/?v=${Date.parse(logo.updated_at)}` : null,
  }
}

function find(ctx: Context, id: string): WalletRow {
  const wallet = ctx.db.get('wallets', id)
  if (!wallet) throw notFound('Wallet not found.')
  return wallet
}

function refuseTaken(ctx: Context, value: string, except: string | null, message: string): void {
  const taken = ctx.db
    .all('wallets')
    .some(
      (wallet) =>
        !wallet.archived_at &&
        wallet.id !== except &&
        wallet.name.toLowerCase() === value.toLowerCase(),
    )
  if (taken) throw conflict(message, 'wallet_name_taken')
}

const type = oneOf('bank', 'ewallet', 'cash')

export function listWallets(ctx: Context, query: unknown) {
  const { include_archived } = parse(
    object({ include_archived: withDefault(bool, false) }),
    query,
    'query',
  )
  return ctx.db
    .all('wallets')
    .filter((wallet) => include_archived || !wallet.archived_at)
    .sort((a, b) => compare(a.created_at, b.created_at))
    .map((wallet) => read(ctx, wallet))
}

export const getWallet = (ctx: Context, id: string) => read(ctx, find(ctx, id))

/** Any opening balance is a real entry, into Unallocated. */
export function createWallet(ctx: Context, body: unknown) {
  const data = parse(
    object({ name, type, opening_balance: withDefault(amountOrZero, '0.00') }),
    body,
    'body',
  )
  refuseTaken(ctx, data.name, null, NAME_TAKEN)
  const wallet = ctx.db.insert('wallets', {
    id: ctx.newId(),
    household_id: ctx.householdId,
    name: data.name,
    type: data.type,
    archived_at: null,
  })
  const opening = cents(data.opening_balance)
  if (opening > 0n) {
    postEntry(
      ctx,
      {
        type: 'manual_adjustment',
        walletId: wallet.id,
        fundId: ensureUnallocated(ctx).id,
        cents: opening,
      },
      { groupId: ctx.newId(), on: null, note: 'Opening balance' },
    )
  }
  return read(ctx, wallet)
}

export function updateWallet(ctx: Context, id: string, body: unknown) {
  const data = parse(object({ name, type }), body, 'body')
  const wallet = find(ctx, id)
  if (!wallet.archived_at) refuseTaken(ctx, data.name, wallet.id, NAME_TAKEN)
  return read(ctx, ctx.db.update('wallets', wallet, data))
}

/** Never deleted. Refused while it holds any of anything, owed money included. */
export function archiveWallet(ctx: Context, id: string): void {
  const wallet = find(ctx, id)
  if (wallet.archived_at) return
  if (holdings(ctx, id).some((row) => cents(row.balance) !== 0n)) {
    throw conflict("Move this wallet's balance out before archiving it.", 'wallet_has_balance')
  }
  const living = ctx.db.all('funds').filter((fund) => fund.wallet_id === id && !fund.archived_at)
  if (living.length) {
    throw conflict(
      `${living.map((fund) => fund.name).join(', ')} ${living.length === 1 ? 'uses' : 'use'} ` +
        'this wallet. Choose another wallet there before archiving this one.',
      'wallet_has_funds',
    )
  }
  ctx.db.update('wallets', wallet, { archived_at: ctx.now })
}

export function restoreWallet(ctx: Context, id: string) {
  const wallet = find(ctx, id)
  if (!wallet.archived_at) return read(ctx, wallet)
  refuseTaken(
    ctx,
    wallet.name,
    wallet.id,
    'An active wallet already uses this name. Rename one of them first.',
  )
  return read(ctx, ctx.db.update('wallets', wallet, { archived_at: null }))
}

// --- logos ------------------------------------------------------------------

const LOGO_MAX_BYTES = 256 * 1024
// Things a logo never needs and a hostile SVG would.
const SVG_UNSAFE = ['<script', '<foreignobject', 'javascript:', '<iframe', '<embed', '<object']
const SVG_HANDLER = /[ \t\n\r\f\v]on[a-z]+[ \t\n\r\f\v]*=/

/** What the file really is, read from its bytes — never from its name. */
function logoType(bytes: string): string {
  if (bytes.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'
  if (bytes.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  const lowered = bytes.toLowerCase()
  const head = lowered.slice(0, 2048).replace(/^[\xef\xbb\xbf \t\r\n]+/, '')
  if (/^(<\?xml|<svg|<!--)/.test(head) && lowered.slice(0, 4096).includes('<svg')) {
    if (SVG_UNSAFE.some((marker) => lowered.includes(marker)) || SVG_HANDLER.test(lowered)) {
      throw unprocessable(
        'That SVG has scripts or embedded content. Export it as a plain image.',
        'wallet_logo_unsafe',
      )
    }
    return 'image/svg+xml'
  }
  throw unprocessable('Upload a PNG, JPG or SVG image.', 'wallet_logo_type')
}

/** `content` is the file as base64. */
export function setLogo(ctx: Context, id: string, body: unknown) {
  // Bounded before anything is decoded; the exact limit is checked below.
  const { content } = parse(object({ content: rawText(LOGO_MAX_BYTES * 4) }), body, 'body')
  const wallet = find(ctx, id)
  let bytes: string
  try {
    bytes = atob(content)
  } catch {
    throw unprocessable('Upload a PNG, JPG or SVG image.', 'wallet_logo_type')
  }
  if (!bytes) throw unprocessable('That file is empty.', 'wallet_logo_type')
  if (bytes.length > LOGO_MAX_BYTES) {
    throw unprocessable('That image is too large. Use one under 256 KB.', 'wallet_logo_too_large')
  }
  const values = { content, media_type: logoType(bytes) }
  const logo = ctx.db.get('wallet_logos', id)
  if (logo) ctx.db.update('wallet_logos', logo, values)
  else ctx.db.insert('wallet_logos', { wallet_id: id, ...values })
  return read(ctx, wallet)
}

export function removeLogo(ctx: Context, id: string) {
  const wallet = find(ctx, id)
  const logo = ctx.db.get('wallet_logos', id)
  if (logo) ctx.db.delete('wallet_logos', logo)
  return read(ctx, wallet)
}
