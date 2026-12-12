// The server's own calls to the database: the functions the shops and the payment company reach
// (platform.srv_*). The back office's screens can only name public.bo_* functions, so nothing typed
// in a browser reaches these.
import type { PGlite } from '@electric-sql/pglite'
import { HriError } from '../src/lib/api'
import { today as localToday } from '../src/lib/licence'
import { testConfig } from '../backoffice/src/lib/store'

export async function srvCall<T = any>(pg: PGlite, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!/^srv_[a-z_]+$/.test(fn)) throw new Error(`bad function name: ${fn}`)
  const keys = Object.keys(args)
  if (keys.some((k) => !/^p_[a-z_]+$/.test(k))) throw new Error('bad argument name')
  const text = `select platform.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`
  const params = keys.map((k) => {
    const v = args[k]
    return v !== null && typeof v === 'object' ? JSON.stringify(v) : v
  })
  try {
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

const hex = (bytes: Uint8Array): string => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')

/** The print of a secret: what the database keeps instead of the secret itself. */
export async function sha256Hex(text: string): Promise<string> {
  return hex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))))
}

export function randomHex(bytes = 32): string {
  return hex(globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(bytes))))
}

/** Compares two texts without telling, by the time it takes, where they differ. */
export function sameText(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a)
  const y = new TextEncoder().encode(b)
  let diff = x.length ^ y.length
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

export async function hmacHex(secret: string, text: string): Promise<string> {
  const key = await globalThis.crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return hex(new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text))))
}
