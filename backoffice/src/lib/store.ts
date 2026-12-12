// The back office's own database: an embedded Postgres kept in this browser
// (IndexedDB), with its own schema "platform" and API functions bo_*.
// Nothing here talks to a server. Tests run the very same thing in memory.
import { PGlite } from '@electric-sql/pglite'
import { HriError } from '../../../src/lib/api'
import { today as localToday } from '../../../src/lib/licence'
import { openBytes, sealBytes, type Sealed } from '../../../src/lib/strongbox'

/** Tests set this before the program starts: memory instead of IndexedDB, fewer rounds, a fixed day. */
export interface TestConfig { memory?: boolean; iterations?: number; today?: string }
export const testConfig = (): TestConfig => (globalThis as { __HRI_BO_TEST__?: TestConfig }).__HRI_BO_TEST__ ?? {}

/** The day as the back office sees it (tests fix it). */
export const boToday = (): string => testConfig().today ?? localToday()

const FILES = import.meta.glob('../../../platform/migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
export const MIGRATIONS = Object.keys(FILES).sort().map((path) => ({ name: path.slice(path.lastIndexOf('/') + 1), sql: FILES[path] }))

const BASE = 'hri-backoffice-v1'
const POINTER = 'hri.bo.store'        // which stored database is the current one (changes after a restore)
const EXPORT_FORMAT = 'hri-backoffice-1'

let db: PGlite | null = null
let dirName = BASE

const remembered = (): string => {
  try { return localStorage.getItem(POINTER) || BASE } catch { return BASE }
}

async function start(name: string, load?: Blob): Promise<PGlite> {
  const options = load ? { loadDataDir: load } : {}
  const pg = testConfig().memory ? new PGlite(options) : new PGlite(`idb://${name}`, options)
  await pg.waitReady
  await migrate(pg)
  return pg
}

/** Applies the SQL files that this database has not seen yet, in order, each one whole or not at all. */
export async function migrate(pg: PGlite): Promise<void> {
  await pg.exec('create table if not exists public.bo_migrations (name text primary key, applied_at timestamptz not null default now())')
  const done = new Set((await pg.query<{ name: string }>('select name from public.bo_migrations')).rows.map((r) => r.name))
  for (const m of MIGRATIONS) {
    if (done.has(m.name)) continue
    await pg.transaction(async (tx) => {
      await tx.exec(m.sql)
      await tx.query('insert into public.bo_migrations (name) values ($1)', [m.name])
    })
  }
}

export async function openStore(): Promise<void> {
  if (db) return
  dirName = remembered()
  db = await start(dirName)
}

export async function closeStore(): Promise<void> {
  const pg = db
  db = null
  if (pg) await pg.close()
}

/** For tests and for reading: the open database. */
export const rawDb = (): PGlite => {
  if (!db) throw new Error('The back office database is not open yet')
  return db
}

/** Calls an API function. A refusal comes back as an HriError whose code starts with bo_. */
export async function call<T = any>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  return callOn<T>(rawDb(), fn, args)
}

export async function callOn<T = any>(pg: PGlite, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!/^bo_[a-z_]+$/.test(fn)) throw new Error(`bad function name: ${fn}`)
  const keys = Object.keys(args)
  if (keys.some((k) => !/^p_[a-z_]+$/.test(k))) throw new Error('bad argument name')
  const text = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`
  const params = keys.map((k) => {
    const v = args[k]
    return v !== null && typeof v === 'object' ? JSON.stringify(v) : v
  })
  try {
    // The day is the one on the seller's clock, not the database's.
    await pg.query(`select set_config('platform.today', $1, false)`, [testConfig().today ?? localToday()])
    const res = await pg.query<{ r: T }>(text, params)
    return res.rows[0].r
  } catch (e: any) {
    const m = /^bo:([a-z_]+)$/.exec(e?.message ?? '')
    if (m) {
      let detail: any = {}
      try { detail = JSON.parse(e.detail ?? '{}') } catch { /* keep {} */ }
      throw new HriError(m[1], detail)
    }
    throw e
  }
}

// ── The back office's own safety copy ─────────────────────────────────────────────────────

export interface ExportFile { format: typeof EXPORT_FORMAT; made_at: string; box: Sealed }

/** Everything (clients, contracts, codes, payments, backups received, journal, the sealed key) in one sealed text. */
export async function exportAll(passphrase: string): Promise<string> {
  const dump = await rawDb().dumpDataDir('gzip')
  const bytes = new Uint8Array(await dump.arrayBuffer())
  const file: ExportFile = { format: EXPORT_FORMAT, made_at: new Date().toISOString(), box: await sealBytes(bytes, passphrase, testConfig().iterations) }
  return JSON.stringify(file)
}

export function readExportLabel(text: string): { made_at: string } {
  let file: any
  try { file = JSON.parse(text) } catch { throw new HriError('bo_not_an_export') }
  if (!file || file.format !== EXPORT_FORMAT || !file.box) throw new HriError('bo_not_an_export')
  return { made_at: String(file.made_at ?? '') }
}

/**
 * Puts a safety copy back. The copy is opened in a new database first; only when it opens and
 * answers does it take the place of the current one, which is then removed.
 */
export async function restoreAll(text: string, passphrase: string): Promise<void> {
  readExportLabel(text)
  let bytes: Uint8Array<ArrayBuffer>
  try {
    bytes = await openBytes((JSON.parse(text) as ExportFile).box, passphrase)
  } catch (e: any) {
    throw new HriError(e?.message === 'wrong_passphrase' ? 'bo_wrong_file_passphrase' : 'bo_not_an_export')
  }
  const name = `${BASE}-r${Date.now()}`
  let fresh: PGlite
  try {
    fresh = await start(name, new Blob([bytes]))
    await callOn(fresh, 'bo_state')
  } catch {
    throw new HriError('bo_not_an_export')
  }
  const old = db
  const oldName = dirName
  db = fresh
  dirName = name
  if (!testConfig().memory) {
    try { localStorage.setItem(POINTER, name) } catch { /* the copy stays usable until the page is closed */ }
  }
  if (old) {
    try { await old.close() } catch { /* already closed */ }
    if (!testConfig().memory) {
      try { indexedDB.deleteDatabase(`/pglite/${oldName}`) } catch { /* left behind: harmless */ }
    }
  }
}
