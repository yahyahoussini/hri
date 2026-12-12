// A small safe next to the shop's database, in the browser's own storage (IndexedDB):
// the copy kept before an upgrade or a restore, the backup folder the owner chose,
// this computer's code. It is NOT inside the database, so restoring a backup does not
// change it. Where the browser has no IndexedDB (tests), it lives in memory.

export interface Vault {
  get<T = unknown>(key: string): Promise<T | undefined>
  set(key: string, value: unknown): Promise<void>
  del(key: string): Promise<void>
}

export function memoryVault(): Vault {
  const m = new Map<string, unknown>()
  return {
    get: async <T,>(k: string) => m.get(k) as T | undefined,
    set: async (k, v) => { m.set(k, v) },
    del: async (k) => { m.delete(k) },
  }
}

const STORE = 'kv'

function idbVault(name: string): Vault {
  let opening: Promise<IDBDatabase> | null = null
  const open = () => opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name, 1)
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE) }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  const run = async <T,>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest): Promise<T> => {
    const db = await open()
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const req = work(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(req.result as T)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  }
  return {
    get: <T,>(k: string) => run<T | undefined>('readonly', (s) => s.get(k)),
    set: async (k, v) => { await run('readwrite', (s) => s.put(v, k)) },
    del: async (k) => { await run('readwrite', (s) => s.delete(k)) },
  }
}

/** The safe of this installation. Falls back to memory when the browser's storage cannot be used. */
export function openVault(name = 'hri-vault'): Vault {
  if (typeof indexedDB === 'undefined') return memoryVault()
  const real = idbVault(name), spare = memoryVault()
  const guard = <A extends unknown[], R>(a: (...x: A) => Promise<R>, b: (...x: A) => Promise<R>) => async (...x: A): Promise<R> => {
    try { return await a(...x) } catch { return b(...x) }
  }
  return { get: guard(real.get, spare.get) as Vault['get'], set: guard(real.set, spare.set), del: guard(real.del, spare.del) }
}

// ───────── Small values the program must find again even before the database opens ─────────
const spare = new Map<string, string>()

export function recall(key: string): string | null {
  try { return localStorage.getItem(key) ?? spare.get(key) ?? null } catch { return spare.get(key) ?? null }
}
export function remember(key: string, value: string | null): void {
  if (value === null) spare.delete(key); else spare.set(key, value)
  try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value) } catch { /* storage may be unavailable */ }
}
