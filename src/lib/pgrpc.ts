// Calls an API function on a Postgres connection exactly the way Supabase does it
// for the app: as the "authenticated" role, with the user's id in the token claims.
// Used by the automated tests, by the in-browser demo and by the program installed
// on the shop's own computer.
import type { PGlite } from '@electric-sql/pglite'
import { HriError } from './api'

export interface CallOptions {
  /** public: the shared API. hri_local: the installed program's own functions, which the app's roles cannot reach. */
  schema?: 'public' | 'hri_local'
  /** The role to act as; null keeps the connection's own (the database owner). */
  role?: 'authenticated' | 'anon' | null
  /** Run in a transaction that may read but not write. */
  readOnly?: boolean
}

/** A refusal raised by hri.fail travels as the message "hri:<code>" with its detail as JSON. */
export function asRefusal(e: any): HriError | null {
  const m = /^hri:([a-z_]+)$/.exec(e?.message ?? '')
  if (!m) return null
  let detail: any = {}
  try { detail = JSON.parse(e.detail ?? '{}') } catch { /* keep {} */ }
  return new HriError(m[1], detail)
}

/** True when Postgres refused a write because the transaction was opened read-only. */
export const isReadOnlyRefusal = (e: any): boolean =>
  e?.code === '25006' || /read-only transaction/i.test(String(e?.message ?? ''))

export async function callFn<T = any>(
  db: PGlite,
  userId: string | null,
  fn: string,
  args: Record<string, unknown> = {},
  opts: CallOptions = {},
): Promise<T> {
  const schema = opts.schema ?? 'public'
  const role = opts.role === undefined ? 'authenticated' : opts.role
  if (!/^[a-z_]+$/.test(fn)) throw new Error(`bad function name: ${fn}`)
  const keys = Object.keys(args)
  if (keys.some((k) => !/^[a-z_]+$/.test(k))) throw new Error('bad argument name')
  const sql = `select ${schema}.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`
  const params = keys.map((k) => {
    const v = args[k]
    return v !== null && typeof v === 'object' ? JSON.stringify(v) : v
  })
  try {
    return (await db.transaction(async (tx) => {
      if (opts.readOnly) await tx.exec('set transaction read only')
      if (role) await tx.exec(`set local role ${role}`)
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [userId ? JSON.stringify({ sub: userId }) : ''])
      const res = await tx.query<{ r: T }>(sql, params)
      return res.rows[0].r
    })) as T
  } catch (e: any) {
    throw asRefusal(e) ?? e
  }
}

export function callAs<T = any>(
  db: PGlite,
  userId: string | null,
  role: 'authenticated' | 'anon',
  fn: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  return callFn<T>(db, userId, fn, args, { role })
}
