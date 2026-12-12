// The shop's database on its own computer: an embedded Postgres (PGlite) kept in the
// browser's storage, with the very same schema files that run on Supabase.
//
// Each schema file is applied once and written down in hri_local.migrations. A newer
// program finds the files this database has not had yet and applies only those, in order,
// inside one transaction: if any of them fails, nothing is changed and the data is as it was.
// Before such an upgrade the caller is given the chance to keep a safety copy.
import { PGlite } from '@electric-sql/pglite'

export interface SqlFile {
  name: string
  sql: string
  /** Run again whenever its text changes (the program's own functions), instead of once. */
  repeatable?: boolean
}

export interface EngineOptions {
  /** idb://name in a browser, a folder path under Node, nothing for memory. */
  dataDir?: string
  /** The schema files of this version of the program. */
  files?: SqlFile[]
  /** A database archive (from a backup) to start from. The storage must be empty. */
  loadDataDir?: Blob
  onStep?: (step: 'engine' | 'schema') => void
  /** Called before an existing database is upgraded, with the files about to be applied. */
  beforeUpgrade?: (db: PGlite, pending: string[]) => Promise<void>
}

export interface Engine {
  db: PGlite
  /** True when the database was empty before this start. */
  fresh: boolean
  /** The files applied by this start. */
  applied: string[]
}

export type EngineProblem = 'upgrade_failed' | 'newer_data'

/** The database could not be brought to this program's version. `db` is still open, with the data untouched. */
export class EngineError extends Error {
  problem: EngineProblem
  file: string | null
  db: PGlite
  constructor(problem: EngineProblem, db: PGlite, file: string | null, cause?: unknown) {
    super(`${problem}${file ? `: ${file}` : ''}${cause instanceof Error ? ` (${cause.message})` : ''}`)
    this.problem = problem
    this.file = file
    this.db = db
  }
}

const SHIM = 'local_auth_shim.sql'
const base = (path: string) => path.slice(path.lastIndexOf('/') + 1)

/** The schema files built into this program: the sign-in stand-in, the shared migrations, then the local-only files. */
export function programFiles(): SqlFile[] {
  const shared = import.meta.glob('../../../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
  const own = import.meta.glob('../../../db/local_*.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
  const byName = (o: Record<string, string>) => Object.keys(o).sort((a, b) => base(a).localeCompare(base(b))).map((p) => ({ name: base(p), sql: o[p] }))
  const local = byName(own)
  return [
    ...local.filter((f) => f.name === SHIM).map((f) => ({ ...f, repeatable: true })),
    ...byName(shared),
    ...local.filter((f) => f.name !== SHIM).map((f) => ({ ...f, repeatable: true })),
  ]
}

/** A short fingerprint of a file's text (FNV-1a), to notice that a repeatable file changed. */
export function checksum(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) }
  return `${(h >>> 0).toString(16).padStart(8, '0')}:${text.length}`
}

const LEDGER = `
  create schema if not exists hri_local;
  create table if not exists hri_local.migrations (
    name text primary key, checksum text not null, repeatable boolean not null default false,
    applied_at timestamptz not null default now());`

export async function openEngine(opts: EngineOptions = {}): Promise<Engine> {
  const files = opts.files ?? programFiles()
  opts.onStep?.('engine')
  const db = await PGlite.create(opts.dataDir, { relaxedDurability: false, ...(opts.loadDataDir ? { loadDataDir: opts.loadDataDir } : {}) })
  durable(db)
  await db.exec(LEDGER)
  const had = (await db.query<{ name: string; checksum: string; repeatable: boolean }>('select name, checksum, repeatable from hri_local.migrations')).rows
  const known = new Map(had.map((r) => [r.name, r]))
  const fresh = had.length === 0

  // Data written by a newer program than this one: its schema is not ours to guess.
  const ours = new Set(files.map((f) => f.name))
  const unknown = had.filter((r) => !r.repeatable && !ours.has(r.name)).map((r) => r.name).sort()
  if (unknown.length) throw new EngineError('newer_data', db, unknown[0])

  const pending = files.filter((f) => {
    const row = known.get(f.name)
    return !row || (f.repeatable && row.checksum !== checksum(f.sql))
  })
  if (pending.length === 0) return { db, fresh, applied: [] }

  opts.onStep?.('schema')
  if (!fresh && opts.beforeUpgrade) await opts.beforeUpgrade(db, pending.map((f) => f.name))
  let current: string | null = null
  try {
    await db.transaction(async (tx) => {
      for (const f of pending) {
        current = f.name
        await tx.exec(f.sql)
        await tx.query(
          `insert into hri_local.migrations (name, checksum, repeatable) values ($1, $2, $3)
           on conflict (name) do update set checksum = excluded.checksum, repeatable = excluded.repeatable, applied_at = now()`,
          [f.name, checksum(f.sql), !!f.repeatable])
      }
    })
  } catch (e) {
    throw new EngineError('upgrade_failed', db, current, e)
  }
  await flushDb(db)
  return { db, fresh, applied: pending.map((f) => f.name) }
}

// ───────── Writes that survive a power cut ─────────
//
// PGlite keeps the database in memory and copies the changed files to the browser's storage (IndexedDB)
// after each statement: its own syncToFs(), called at the end of every query. With relaxedDurability that
// copy is started but not waited for, so an answer can come back while the write is still only in memory;
// without it, every read waits for a full copy as well (the storage layer compares every file each time).
// The database is opened without relaxedDurability (its own start-up copies are waited for: overlapping
// ones could fail unseen), then PGlite's syncToFs is taken over: every statement still starts a copy in the background (reads never
// wait), copies never overlap, and flushDb(db) waits until everything written so far is in the storage.
// The shop calls flushDb after each call that changes data, before the screen is told it is done.
type Fs = { syncToFs: (relaxed?: boolean) => Promise<void> }
const flushers = new WeakMap<PGlite, () => Promise<void>>()
const closing = new WeakSet<PGlite>()

/** Takes over a database's copying to storage (once). */
export function durable(db: PGlite): () => Promise<void> {
  const known = flushers.get(db)
  if (known) return known
  const fs = (db as unknown as { fs?: Fs }).fs
  let last: Promise<void> = Promise.resolve()
  let waiting: Promise<void> | null = null          // a copy asked for and not yet started: later writes join it
  const sync = (): Promise<void> => {
    if (waiting) return waiting
    const next: Promise<void> = last.catch(() => undefined).then(async () => {
      waiting = null                               // from here on, a new write needs a new copy
      if (fs && !db.closed && !closing.has(db)) await fs.syncToFs(false)
    })
    waiting = next
    last = next
    return next
  }
  ;(db as unknown as { syncToFs: () => Promise<void> }).syncToFs = () => { sync().catch(() => { /* the next copy tries again */ }); return Promise.resolve() }
  flushers.set(db, sync)
  return sync
}

/** Closes a database once everything written is in storage (PGlite's own closing step starts no copy any more). */
export async function closeDb(db: PGlite): Promise<void> {
  if (db.closed) return
  await flushDb(db).catch(() => { /* closing anyway */ })
  closing.add(db)
  await db.close()
}

/** Waits until every change made so far is kept in the browser's storage. */
export function flushDb(db: PGlite): Promise<void> {
  return (flushers.get(db) ?? durable(db))()
}

// ───────── What only a real browser has. Each is small and does nothing where the browser lacks it. ─────────

/** Keeps this tab the only one on the database. False when another tab already holds it. */
export function holdTabLock(name: string): Promise<boolean> {
  const locks = (globalThis.navigator as { locks?: { request: (...a: unknown[]) => Promise<unknown> } } | undefined)?.locks
  if (!locks?.request) return Promise.resolve(true)
  return new Promise<boolean>((resolve) => {
    locks.request(name, { ifAvailable: true }, (lock: unknown) => {
      if (!lock) { resolve(false); return undefined }
      resolve(true)
      return new Promise(() => { /* held until the tab closes */ })
    }).catch(() => resolve(true))
  })
}

/** Asks the browser, once, never to clear this site's storage by itself. */
export async function askToPersist(): Promise<boolean | null> {
  try {
    const s = globalThis.navigator?.storage
    if (!s?.persist) return null
    return (await s.persisted?.()) || (await s.persist())
  } catch { return null }
}

/** Empties the place a database is kept, so that an archive can be loaded there. */
export async function wipeStorage(dataDir: string | undefined): Promise<void> {
  if (!dataDir) return
  if (!dataDir.startsWith('idb://')) throw new Error('This kind of storage cannot be emptied from here.')
  const name = `/pglite/${dataDir.slice('idb://'.length)}`
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(name)
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new Error('The storage is still in use by another tab.'))
  })
}
