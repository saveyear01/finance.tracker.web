/**
 * The data export: a period's data as a CSV, a zip of CSVs, or an .xlsx. Read
 * through the same rules the screens use, and written by hand — a workbook is
 * a zip of a few XML parts — so it works offline and needs no library.
 */
import type { Context } from './context.ts'
import { daysBetween } from './dates.ts'
import { allDebts } from './debts.ts'
import { unprocessable } from './errors.ts'
import { listFunds } from './funds.ts'
import { balancesOn, exportEntries } from './ledger.ts'
import { cents, compare, pretty } from './money.ts'
import { dueBetween, listExpenses } from './upcoming.ts'
import { date, list, object, oneOf, optional, parse, withDefault } from './validate.ts'
import { listWallets } from './wallets.ts'

type Cell =
  | { kind: 'money'; value: string }
  | { kind: 'date'; value: string }
  | string
  | number
  | null
type Table = { slug: string; title: string; columns: string[]; rows: Cell[][] }

export type ExportedFile = { filename: string; media_type: string; content: Uint8Array }

const money = (value: string | null): Cell => (value === null ? null : { kind: 'money', value })
const day = (value: string): Cell => ({ kind: 'date', value })
const yesNo = (value: unknown) => (value ? 'Yes' : 'No')

const TYPE_LABELS = {
  income: 'Income',
  income_auto_split: 'Income (split)',
  manual_adjustment: 'Adjustment',
  expense: 'Expense',
  reallocation: 'Move',
  transfer: 'Transfer',
  reversal: 'Reversal',
}
const WALLET_TYPES = { bank: 'Bank', ewallet: 'E-wallet', cash: 'Cash' }
const REPEATS = { none: 'Once', monthly: 'Monthly', yearly: 'Yearly' }
const STATUSES = {
  unpaid: 'Unpaid',
  partial: 'Partly paid',
  paid: 'Paid',
  skipped: 'Skipped',
  open: 'Open',
  paid_off: 'Paid off',
}

function transactions(ctx: Context, start: string | null, end: string): Table {
  return {
    slug: 'transactions',
    title: 'Transactions',
    columns: ['Date', 'Type', 'Wallet', 'Allocation', 'Amount', 'Note', 'By', 'Entry group'],
    rows: exportEntries(ctx, start, end).map((entry) => [
      day(entry.date),
      TYPE_LABELS[entry.type],
      entry.wallet_name,
      entry.fund_name,
      money(entry.amount),
      entry.note,
      entry.created_by_name,
      entry.group_id,
    ]),
  }
}

function balances(ctx: Context, end: string): Table {
  return {
    slug: 'balances',
    title: 'Balances',
    columns: ['As of', 'Wallet', 'Allocation', 'Balance'],
    rows: balancesOn(ctx, end).map((row) => [day(end), row.wallet, row.fund, money(row.balance)]),
  }
}

function upcoming(ctx: Context, from: string | null, end: string): Table {
  const table: Table = {
    slug: 'upcoming_expenses',
    title: 'Upcoming expenses',
    columns: [
      'Due date',
      'Bill',
      'Whole month',
      'Repeats',
      'Amount',
      'Paid',
      'Remaining',
      'Status',
      'Note',
    ],
    rows: [],
  }
  // No start: from the first bill's first due date — nothing falls before it.
  const start = from ?? listExpenses(ctx)[0]?.due_date
  if (!start || end < start) return table
  table.rows = dueBetween(ctx, {
    month: start.slice(0, 7),
    through: end.slice(0, 7),
    carry_overdue: false,
    exclude_monthly: false,
  })
    .filter((row) => row.due_date >= start && row.due_date <= end)
    .map((row) => [
      day(row.due_date),
      row.expense.name,
      yesNo(row.expense.whole_month),
      REPEATS[row.expense.recurrence],
      money(row.expense.amount),
      money(row.paid),
      money(row.remaining),
      STATUSES[row.status],
      row.expense.note,
    ])
  return table
}

function debts(ctx: Context, start: string | null, end: string): Table[] {
  const all = allDebts(ctx, ctx.today)
  const inPeriod = (on: string) => (!start || on >= start) && on <= end
  const activity = all
    .flatMap((debt) => [
      ...debt.payments.map((row) => ({
        on: row.paid_on,
        debt: debt.name,
        kind: 'Payment',
        amount: row.amount,
        note: null as string | null,
      })),
      ...debt.charges.map((row) => ({
        on: row.charged_on,
        debt: debt.name,
        kind: 'Charge',
        amount: row.amount,
        note: row.note,
      })),
    ])
    .filter((row) => inPeriod(row.on))
    .sort(
      (a, b) => compare(a.on, b.on) || compare(a.debt.toLowerCase(), b.debt.toLowerCase()),
    )
  return [
    {
      slug: 'debts',
      title: 'Debts',
      columns: [
        'Debt',
        'Lender',
        'Opened on',
        'Principal',
        'Interest',
        'Charges',
        'Paid',
        'Remaining',
        'Status',
        'Monthly payment',
        'Term (months)',
      ],
      rows: all.map((debt) => [
        debt.name,
        debt.lender,
        day(debt.opened_on),
        money(debt.principal),
        money(debt.interest),
        money(debt.charged),
        money(debt.paid),
        money(debt.remaining),
        STATUSES[debt.status],
        money(debt.monthly_payment),
        debt.tenure_months,
      ]),
    },
    {
      slug: 'debt_activity',
      title: 'Debt activity',
      columns: ['Date', 'Debt', 'Kind', 'Amount', 'Note'],
      rows: activity.map((row) => [day(row.on), row.debt, row.kind, money(row.amount), row.note]),
    },
  ]
}

function setup(ctx: Context): Table {
  const everything = { include_archived: true }
  return {
    slug: 'wallets_and_allocations',
    title: 'Wallets & allocations',
    columns: [
      'Kind',
      'Name',
      'Wallet type',
      'Income split %',
      'Counted on Home',
      'Archived',
      'Balance today',
    ],
    rows: [
      ...listWallets(ctx, everything).map((wallet): Cell[] => [
        'Wallet',
        wallet.name,
        WALLET_TYPES[wallet.type],
        null,
        null,
        yesNo(wallet.archived_at),
        money(wallet.balance),
      ]),
      ...listFunds(ctx, everything).map((fund): Cell[] => [
        'Allocation',
        fund.name,
        null,
        fund.allocation_percentage,
        yesNo(fund.in_total),
        yesNo(fund.archived_at),
        money(fund.balance),
      ]),
    ],
  }
}

const PARTS = ['transactions', 'balances', 'upcoming', 'debts', 'setup'] as const

export function buildExport(ctx: Context, query: Record<string, unknown>): ExportedFile {
  const include = query.include
  const parsed = parse(
    object({
      include: list(oneOf(...PARTS)),
      start: optional(date),
      end: date,
      format: withDefault(oneOf('csv', 'xlsx'), 'csv' as const),
    }),
    { ...query, include: typeof include === 'string' ? [include] : include },
    'query',
  )
  const { start, end } = parsed
  if (!parsed.include.length) {
    throw unprocessable('Pick at least one thing to export.', 'export_empty')
  }
  if (start && end < start) {
    throw unprocessable('The end date is before the start date.', 'export_window_invalid')
  }

  // In a fixed order, whatever order the boxes were ticked in.
  const tables = PARTS.filter((part) => parsed.include.includes(part)).flatMap((part) => {
    if (part === 'transactions') return [transactions(ctx, start, end)]
    if (part === 'balances') return [balances(ctx, end)]
    if (part === 'upcoming') return [upcoming(ctx, start, end)]
    if (part === 'debts') return debts(ctx, start, end)
    return [setup(ctx)]
  })

  const period = `${start ?? 'all'}_to_${end}`
  if (parsed.format === 'xlsx') {
    return {
      filename: `finance-export_${period}.xlsx`,
      media_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      content: toXlsx(tables),
    }
  }
  if (tables.length === 1) {
    return {
      filename: `${tables[0].slug}_${period}.csv`,
      media_type: 'text/csv; charset=utf-8',
      content: toCsv(tables[0]),
    }
  }
  return {
    filename: `finance-export_${period}.zip`,
    media_type: 'application/zip',
    content: toZip(tables.map((table) => [`${table.slug}.csv`, toCsv(table)])),
  }
}

// --- CSV --------------------------------------------------------------------

const utf8 = (value: string) => new TextEncoder().encode(value)
const plain = (cell: Cell): string =>
  cell === null ? '' : typeof cell === 'object' ? cell.value : String(cell)

/** With a byte-order mark, so Excel reads names like "Peña" right. */
function toCsv(table: Table): Uint8Array {
  const quote = (value: string) =>
    /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value
  const lines = [table.columns, ...table.rows.map((row) => row.map(plain))]
  return utf8('\ufeff' + lines.map((line) => line.map(quote).join(',') + '\r\n').join(''))
}

// --- zip --------------------------------------------------------------------

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let value = n
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  return value >>> 0
})

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/** Stored, not compressed: a year of entries is still a small file. */
function toZip(files: [string, Uint8Array][]): Uint8Array {
  const parts: Uint8Array[] = []
  const directory: Uint8Array[] = []
  let offset = 0
  const record = (signature: number, fields: [number, 2 | 4][]) => {
    const bytes = new Uint8Array(4 + fields.reduce((total, [, width]) => total + width, 0))
    const view = new DataView(bytes.buffer)
    view.setUint32(0, signature, true)
    let at = 4
    for (const [value, width] of fields) {
      if (width === 2) view.setUint16(at, value, true)
      else view.setUint32(at, value, true)
      at += width
    }
    return bytes
  }
  for (const [filename, content] of files) {
    const name = utf8(filename)
    // Version, UTF-8 names, stored, time, date (1980-01-01), CRC, sizes, name length, no extra.
    const shared: [number, 2 | 4][] = [
      [20, 2],
      [0x0800, 2],
      [0, 2],
      [0, 2],
      [0x21, 2],
      [crc32(content), 4],
      [content.length, 4],
      [content.length, 4],
      [name.length, 2],
      [0, 2],
    ]
    const header = record(0x04034b50, shared)
    parts.push(header, name, content)
    directory.push(
      record(0x02014b50, [[20, 2], ...shared, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]]),
      name,
    )
    offset += header.length + name.length + content.length
  }
  const size = directory.reduce((total, part) => total + part.length, 0)
  const end = record(0x06054b50, [
    [0, 2],
    [0, 2],
    [files.length, 2],
    [files.length, 2],
    [size, 4],
    [offset, 4],
    [0, 2],
  ])
  const all = [...parts, ...directory, end]
  const zip = new Uint8Array(all.reduce((total, part) => total + part.length, 0))
  let at = 0
  for (const part of all) {
    zip.set(part, at)
    at += part.length
  }
  return zip
}

// --- Excel ------------------------------------------------------------------

// Cell styles, by their index in styles.xml's cellXfs.
const HEADER = 1
const DATE = 2
const MONEY = 3
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const DOC_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006'

const STYLES =
  `${XML}<styleSheet xmlns="${MAIN}">` +
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>' +
  '<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill>' +
  '<fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '</cellXfs></styleSheet>'

/** 0 → A, 25 → Z, 26 → AA. */
function column(index: number): string {
  let label = ''
  for (let n = index + 1; n; n = Math.floor((n - 1) / 26)) {
    label = String.fromCharCode(65 + ((n - 1) % 26)) + label
  }
  return label
}

const escapeXml = (value: string) =>
  value
    // Characters XML 1.0 cannot carry at all, even escaped.
    // oxlint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')

function xlsxCell(ref: string, cell: Cell, header: boolean): string {
  if (cell === null) return ''
  if (typeof cell === 'number') return `<c r="${ref}"><v>${cell}</v></c>`
  if (typeof cell === 'object') {
    // Day 0 of Excel's 1900 calendar, allowing for its phantom 29 Feb 1900.
    const value = cell.kind === 'date' ? daysBetween('1899-12-30', cell.value) : cell.value
    return `<c r="${ref}" s="${cell.kind === 'date' ? DATE : MONEY}"><v>${value}</v></c>`
  }
  const text = `<is><t xml:space="preserve">${escapeXml(cell)}</t></is>`
  return `<c r="${ref}" t="inlineStr"${header ? ` s="${HEADER}"` : ''}>${text}</c>`
}

/** As Excel shows it: money with its thousands separated. */
const shown = (cell: Cell) =>
  cell !== null && typeof cell === 'object' && cell.kind === 'money'
    ? pretty(cents(cell.value))
    : plain(cell)

function sheet(table: Table): string {
  const rows: Cell[][] = [table.columns, ...table.rows]
  const width = (at: number) =>
    Math.min(rows.reduce((most, row) => Math.max(most, shown(row[at]).length), 0) + 2, 60)
  const cols = table.columns
    .map((_, i) => `<col min="${i + 1}" max="${i + 1}" width="${width(i)}" customWidth="1"/>`)
    .join('')
  const body = rows
    .map((row, r) => {
      const cells = row.map((cell, c) => xlsxCell(`${column(c)}${r + 1}`, cell, r === 0))
      return `<row r="${r + 1}">${cells.join('')}</row>`
    })
    .join('')
  return (
    `${XML}<worksheet xmlns="${MAIN}">` +
    // The header row stays in view while scrolling.
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2"' +
    ' activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    `<cols>${cols}</cols><sheetData>${body}</sheetData>` +
    `<autoFilter ref="A1:${column(table.columns.length - 1)}${rows.length}"/></worksheet>`
  )
}

function toXlsx(tables: Table[]): Uint8Array {
  const each = (render: (table: Table, n: number) => string) =>
    tables.map((table, index) => render(table, index + 1)).join('')
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
  const parts: [string, string][] = [
    [
      '[Content_Types].xml',
      `${XML}<Types xmlns="${PACKAGE}/content-types">` +
        '<Default Extension="rels" ContentType="application/' +
        'vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        `<Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/>` +
        each(
          (_, n) =>
            `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="${type}.worksheet+xml"/>`,
        ) +
        '</Types>',
    ],
    [
      '_rels/.rels',
      `${XML}<Relationships xmlns="${PACKAGE}/relationships">` +
        `<Relationship Id="rId1" Type="${DOC_REL}/officeDocument" Target="xl/workbook.xml"/>` +
        '</Relationships>',
    ],
    [
      'xl/workbook.xml',
      `${XML}<workbook xmlns="${MAIN}" xmlns:r="${DOC_REL}"><sheets>` +
        each(
          (table, n) =>
            `<sheet name="${escapeXml(table.title.slice(0, 31))}" sheetId="${n}" r:id="rId${n}"/>`,
        ) +
        '</sheets></workbook>',
    ],
    [
      'xl/_rels/workbook.xml.rels',
      `${XML}<Relationships xmlns="${PACKAGE}/relationships">` +
        each(
          (_, n) =>
            `<Relationship Id="rId${n}" Type="${DOC_REL}/worksheet" Target="worksheets/sheet${n}.xml"/>`,
        ) +
        `<Relationship Id="rId${tables.length + 1}" Type="${DOC_REL}/styles" Target="styles.xml"/>` +
        '</Relationships>',
    ],
    ['xl/styles.xml', STYLES],
    ...tables.map((table, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, sheet(table)]),
  ]
  return toZip(parts.map(([name, content]) => [name, utf8(content)]))
}
