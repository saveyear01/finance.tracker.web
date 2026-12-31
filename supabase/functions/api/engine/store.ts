/**
 * One household's data in memory, and the changes a request makes to it.
 *
 * A request never touches the data itself: it works on a `Draft` laid over it,
 * which is either committed whole or thrown away. That is what a database
 * transaction gave the API — every leg of an action lands, or none does — and
 * it works the same in the browser, where there is no database.
 */
import { TABLE_NAMES, TABLES, type TableName, type Tables } from './tables.ts'

export type Rows = { [T in TableName]: Tables[T][] }

/** A household's data at one version, as it travels and is kept offline. */
export type Snapshot = { version: number; household_id: string; tables: Rows }

/** What a request changed: rows as they now read, and the keys of deleted ones. */
export type Changes = {
  [T in TableName]?: { put: Tables[T][]; del: string[] }
}

export function keyOf<T extends TableName>(table: T, row: Tables[T]): string {
  const values = row as unknown as Record<string, string>
  return TABLES[table].key.map((column) => values[column]).join('/')
}

export class Store {
  readonly householdId: string
  version: number
  private readonly tables: Map<TableName, Map<string, Tables[TableName]>>

  constructor(snapshot: Snapshot) {
    this.householdId = snapshot.household_id
    this.version = snapshot.version
    this.tables = new Map(
      TABLE_NAMES.map((table) => [
        table,
        new Map(
          (snapshot.tables[table] ?? []).map((row) => [keyOf(table, row as never), row] as const),
        ),
      ]),
    )
  }

  /** The table's rows by key. Read it; change it only through a `Draft`. */
  map<T extends TableName>(table: T): ReadonlyMap<string, Tables[T]> {
    return this.tables.get(table) as Map<string, Tables[T]>
  }

  apply(changes: Changes): void {
    for (const table of TABLE_NAMES) {
      const change = changes[table]
      if (!change) continue
      const rows = this.tables.get(table)!
      for (const key of change.del) rows.delete(key)
      for (const row of change.put) rows.set(keyOf(table, row as never), row)
    }
  }

  snapshot(): Snapshot {
    const tables = Object.fromEntries(
      TABLE_NAMES.map((table) => [table, [...this.map(table).values()]]),
    ) as unknown as Rows
    return { version: this.version, household_id: this.householdId, tables }
  }
}

export class Draft {
  private readonly base: Store
  private readonly touched = new Map<TableName, Map<string, Tables[TableName] | null>>()
  private readonly now: string

  constructor(base: Store, now: string) {
    this.base = base
    this.now = now
  }

  private edits(table: TableName) {
    let edits = this.touched.get(table)
    if (!edits) this.touched.set(table, (edits = new Map()))
    return edits
  }

  all<T extends TableName>(table: T): Tables[T][] {
    const edits = this.touched.get(table)
    const base = this.base.map(table)
    if (!edits?.size) return [...base.values()]
    const rows: Tables[T][] = []
    for (const [key, row] of base) {
      const edited = edits.get(key)
      if (edited === undefined) rows.push(row)
      else if (edited !== null) rows.push(edited as Tables[T])
    }
    for (const [key, row] of edits) if (row && !base.has(key)) rows.push(row as Tables[T])
    return rows
  }

  get<T extends TableName>(table: T, key: string): Tables[T] | undefined {
    const edited = this.touched.get(table)?.get(key)
    if (edited !== undefined) return (edited as Tables[T] | null) ?? undefined
    return this.base.map(table).get(key)
  }

  /** Add a row. `created_at` may be given, to keep an action's legs together. */
  insert<T extends TableName>(
    table: T,
    row: Omit<Tables[T], 'created_at' | 'updated_at'> & { created_at?: string },
  ): Tables[T] {
    const stamped = { created_at: this.now, ...row, updated_at: this.now } as unknown as Tables[T]
    this.edits(table).set(keyOf(table, stamped), stamped)
    return stamped
  }

  update<T extends TableName>(table: T, row: Tables[T], patch: Partial<Tables[T]>): Tables[T] {
    const changed = { ...row, ...patch, updated_at: this.now }
    this.edits(table).set(keyOf(table, changed), changed)
    return changed
  }

  delete<T extends TableName>(table: T, row: Tables[T]): void {
    const key = keyOf(table, row)
    if (this.base.map(table).has(key)) this.edits(table).set(key, null)
    else this.edits(table).delete(key)
  }

  changes(): Changes {
    const changes: Record<string, { put: unknown[]; del: string[] }> = {}
    for (const [table, edits] of this.touched) {
      if (!edits.size) continue
      const change = { put: [] as unknown[], del: [] as string[] }
      for (const [key, row] of edits) {
        if (row) change.put.push(row)
        else change.del.push(key)
      }
      changes[table] = change
    }
    return changes as Changes
  }
}
