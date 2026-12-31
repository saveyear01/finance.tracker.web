/**
 * A small key-value store on the device (IndexedDB), for the copy of the data,
 * the changes waiting to sync and the wallets' logos. Several keys can be
 * written at once, and either all of them land or none do.
 */
export type Storage = {
  get<T>(key: string): Promise<T | undefined>
  /** `undefined` deletes the key. */
  set(entries: Record<string, unknown>): Promise<void>
  keys(prefix: string): Promise<string[]>
}

const DATABASE = 'finance-tracker'
const STORE = 'kv'

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function open(): Promise<IDBDatabase> {
  const request = indexedDB.open(DATABASE, 1)
  request.onupgradeneeded = () => request.result.createObjectStore(STORE)
  return done(request)
}

export function memoryStorage(): Storage {
  const map = new Map<string, unknown>()
  return {
    get: async <T>(key: string) => map.get(key) as T | undefined,
    set: async (entries) => {
      for (const [key, value] of Object.entries(entries)) {
        if (value === undefined) map.delete(key)
        else map.set(key, structuredClone(value))
      }
    },
    keys: async (prefix) => [...map.keys()].filter((key) => key.startsWith(prefix)),
  }
}

/** The device's storage — or just memory where a browser allows none. */
export function deviceStorage(): Storage {
  let connection: Promise<IDBDatabase> | null = null
  const fallback = memoryStorage()
  const connect = () => (connection ??= open())
  const attempt = async <T>(
    work: (db: IDBDatabase) => Promise<T>,
    otherwise: () => Promise<T>,
  ): Promise<T> => {
    let db: IDBDatabase
    try {
      db = await connect()
    } catch {
      return otherwise()
    }
    try {
      return await work(db)
    } catch (error) {
      // The browser may close an idle connection (iOS does): open it again once.
      if (!(error instanceof DOMException && error.name === 'InvalidStateError')) throw error
      connection = null
      return work(await connect())
    }
  }

  return {
    get: <T>(key: string) =>
      attempt<T | undefined>(
        (db) => done(db.transaction(STORE).objectStore(STORE).get(key)),
        () => fallback.get<T>(key),
      ),
    set: (entries) =>
      attempt(
        (db) =>
          new Promise<void>((resolve, reject) => {
            const transaction = db.transaction(STORE, 'readwrite')
            const store = transaction.objectStore(STORE)
            for (const [key, value] of Object.entries(entries)) {
              if (value === undefined) store.delete(key)
              else store.put(value, key)
            }
            transaction.oncomplete = () => resolve()
            transaction.onerror = () => reject(transaction.error)
            transaction.onabort = () => reject(transaction.error)
          }),
        () => fallback.set(entries),
      ),
    keys: (prefix) =>
      attempt(
        async (db) => {
          const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`)
          const keys = await done(db.transaction(STORE).objectStore(STORE).getAllKeys(range))
          return keys.map(String)
        },
        () => fallback.keys(prefix),
      ),
  }
}
