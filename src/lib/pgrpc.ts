// Calls an API function on a Postgres connection exactly the way Supabase does it
// for the app: as the "authenticated" role, with the user's id in the token claims.
// Used by the automated tests and by the in-browser demo.
import type { PGlite } from '@electric-sql/pglite'
import { HriError } from './api'

export async function callAs<T = any>(
  db: PGlite,
  userId: string | null,
  role: 'authenticated' | 'anon',
  fn: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  if (!/^[a-z_]+$/.test(fn)) throw new Error(`bad function name: ${fn}`)
  const keys = Object.keys(args)
  if (keys.some((k) => !/^[a-z_]+$/.test(k))) throw new Error('bad argument name')
  const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`
  const params = keys.map((k) => {
    const v = args[k]
    return v !== null && typeof v === 'object' ? JSON.stringify(v) : v
  })
  try {
    return (await db.transaction(async (tx) => {
      await tx.exec(`set local role ${role}`)
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [userId ? JSON.stringify({ sub: userId }) : ''])
      const res = await tx.query<{ r: T }>(sql, params)
      return res.rows[0].r
    })) as T
  } catch (e: any) {
    const m = /^hri:([a-z_]+)$/.exec(e?.message ?? '')
    if (m) {
      let detail: any = {}
      try { detail = JSON.parse(e.detail ?? '{}') } catch { /* keep {} */ }
      throw new HriError(m[1], detail)
    }
    throw e
  }
}
