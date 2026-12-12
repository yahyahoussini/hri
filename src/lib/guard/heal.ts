// Self-healing rules: the database functions that decide whether the shop may write (the licence gate),
// who may do what, and the installed program's own licence functions are compared at every start with
// the SQL this program ships. A function changed by hand, dropped, or given a second version is put back
// as shipped, and the journal says so. Between starts, a cheap fingerprint is compared every few minutes.
import type { PGlite } from '@electric-sql/pglite'
import { programFiles, type SqlFile } from '../local/engine'

/** The functions that hold the locks. */
export const CRITICAL = [
  'auth.uid', 'hri.uid', 'hri.fail', 'hri.has_module', 'hri.role_allows', 'hri.licence_state', 'hri.require', 'hri.apply_licence',
  'hri.audit', 'hri.audit_seal', 'hri.audit_line_seal', 'hri.audit_check', 'hri.audit_last_code', 'hri.guard_event', 'hri.guard_refusal',
  'hri_local.get', 'hri_local.put', 'hri_local.apply_licence', 'hri_local.settle_licence', 'hri_local.set_stopped',
] as const

export interface Shipped { name: string; sql: string; types: string[] | null }

const HEAD = /create\s+or\s+replace\s+function\s+([a-z_]+\.[a-z_]+)\s*\(/gi

/** The argument types of a function's header, as Postgres prints them, or null when unsure. */
function argTypes(head: string): string[] | null {
  const open = head.indexOf('(')
  let depth = 0, close = -1
  for (let i = open; i < head.length; i++) {
    if (head[i] === '(') depth++
    else if (head[i] === ')' && --depth === 0) { close = i; break }
  }
  if (close < 0) return null
  const inner = head.slice(open + 1, close).trim()
  if (!inner) return []
  const out: string[] = []
  for (const arg of inner.split(',')) {
    const words = arg.trim().split(/\s+default\s+|\s*=\s*/i)[0].trim().split(/\s+/)
    if (words.length !== 2) return null
    out.push(words[1].toLowerCase())
  }
  return out
}

/** The last definition of each critical function in the program's SQL files, in the order they run. */
export function shippedDefinitions(files: SqlFile[] = programFiles()): Map<string, Shipped> {
  const wanted = new Set<string>(CRITICAL)
  const found = new Map<string, Shipped>()
  for (const f of files) {
    for (const m of f.sql.matchAll(HEAD)) {
      const name = m[1].toLowerCase()
      if (!wanted.has(name)) continue
      const start = m.index!
      const a = f.sql.indexOf('$$', start)
      const b = a < 0 ? -1 : f.sql.indexOf('$$', a + 2)
      const end = b < 0 ? -1 : f.sql.indexOf(';', b + 2)
      if (end < 0) continue
      found.set(name, { name, sql: f.sql.slice(start, end + 1), types: argTypes(f.sql.slice(start, a)) })
    }
  }
  return found
}

/** One fingerprint per critical function as the database holds it now (all versions of each name). */
export async function fingerprints(db: Pick<PGlite, 'query'>, names: string[]): Promise<string> {
  const rows = (await db.query<{ sig: string; h: string }>(
    `select p.oid::regprocedure::text as sig, md5(pg_get_functiondef(p.oid)) as h
       from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where n.nspname || '.' || p.proname = any($1::text[])
      order by 1`, [names])).rows
  const trig = (await db.query<{ s: string | null }>(
    `select string_agg(t.tgname || ':' || t.tgenabled::text, ',' order by t.tgname) as s from pg_catalog.pg_trigger t
      where t.tgrelid = 'hri.audit_log'::regclass and not t.tgisinternal`)).rows[0]?.s ?? ''
  return [...rows.map((r) => `${r.sig}=${r.h}`), `triggers=${trig}`].join('\n')
}

class Unchanged extends Error {}

export interface HealResult { repaired: string[]; print: string; ms: number }

/**
 * Puts the critical functions back as shipped when they differ, in one transaction. When nothing differs
 * the transaction is undone and nothing is written. Returns the names that had to be repaired.
 */
export async function heal(db: PGlite, shipped = shippedDefinitions()): Promise<HealResult> {
  const t0 = performance.now()
  // Only the schemas this database has (a database without the installed program's own schema has nothing of it to repair).
  const schemas = new Set((await db.query<{ n: string }>('select nspname as n from pg_catalog.pg_namespace')).rows.map((r) => r.n))
  shipped = new Map([...shipped].filter(([name]) => schemas.has(name.slice(0, name.indexOf('.')))))
  const names = [...shipped.keys()]
  const per = async (q: Pick<PGlite, 'query'>) => {
    const rows = (await q.query<{ name: string; h: string }>(
      `select n.nspname || '.' || p.proname as name, string_agg(oidvectortypes(p.proargtypes) || '=' || md5(pg_get_functiondef(p.oid)), ';' order by p.oid) as h
         from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
        where n.nspname || '.' || p.proname = any($1::text[]) group by 1`, [names])).rows
    return new Map(rows.map((r) => [r.name, r.h]))
  }
  let repaired: string[] = []
  try {
    await db.transaction(async (tx) => {
      const before = await per(tx)
      for (const s of shipped.values()) await tx.exec(s.sql)
      // A second version of a critical function (same name, other arguments) is taken away, when the
      // shipped version's arguments are known for sure.
      for (const s of shipped.values()) {
        if (!s.types) continue
        const versions = (await tx.query<{ oid: number; types: string }>(
          `select p.oid, oidvectortypes(p.proargtypes) as types
             from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
            where n.nspname || '.' || p.proname = $1`, [s.name])).rows
        const want = s.types.join(', ')
        if (!versions.some((v) => v.types === want)) continue
        for (const v of versions) {
          if (v.types === want) continue
          // The function is named by its number; Postgres itself writes its name back, quoted, for the drop.
          await tx.query(`select pg_catalog.set_config('hri.guard_drop', $1::oid::regprocedure::text, true)`, [v.oid])
          await tx.exec(`do $$ begin execute 'drop function ' || current_setting('hri.guard_drop')::regprocedure::text; end $$`)
        }
      }
      const after = await per(tx)
      repaired = names.filter((n) => before.get(n) !== after.get(n)).sort()
      // The trigger that seals each new journal line must be there and switched on.
      if (shipped.has('hri.audit_seal')) {
        const trig = (await tx.query<{ on: boolean }>(
          `select t.tgenabled <> 'D' as on from pg_catalog.pg_trigger t
            where t.tgrelid = 'hri.audit_log'::regclass and t.tgname = 'audit_seal' and not t.tgisinternal`)).rows[0]
        if (!trig?.on) {
          await tx.exec(`drop trigger if exists audit_seal on hri.audit_log;
            create trigger audit_seal before insert on hri.audit_log for each row execute function hri.audit_seal();`)
          repaired.push('hri.audit_log:audit_seal')
        }
      }
      if (!repaired.length) throw new Unchanged()
      // A function made again gets the rights it had: none for the screens' roles.
      await tx.exec('revoke all on all functions in schema hri from public, anon, authenticated')
      if (schemas.has('hri_local')) await tx.exec('revoke execute on all functions in schema hri_local from public, anon, authenticated')
    })
  } catch (e) {
    if (!(e instanceof Unchanged)) throw e
  }
  return { repaired, print: await fingerprints(db, names), ms: performance.now() - t0 }
}
