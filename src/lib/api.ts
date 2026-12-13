// The app's only way to the data: named calls to the database's API functions.
// Three drivers answer them: an embedded Postgres kept on the shop's own computer
// (local, the normal way), the same engine in memory with a made-up shop (demo),
// and Supabase (cloud). All three run the very same SQL.

import type { PictureBook } from './pictures'

/** A refusal from the back end, e.g. forbidden, approval_required, insufficient_stock. */
export class HriError extends Error {
  code: string
  detail: any
  constructor(code: string, detail: any = {}) {
    super(`hri:${code} ${JSON.stringify(detail ?? {})}`)
    this.code = code
    this.detail = detail ?? {}
  }
}

export interface Driver {
  kind: 'demo' | 'local' | 'cloud'
  rpc<T = any>(fn: string, args?: Record<string, unknown>): Promise<T>
  /** The products' pictures of this shop, kept beside its database (see lib/pictures.ts). */
  pictures?: PictureBook
}

let driver: Driver | null = null
export const setDriver = (d: Driver) => { driver = d }
export const getDriver = () => driver

export function rpc<T = any>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!driver) return Promise.reject(new Error('The data layer is not ready yet'))
  return driver.rpc<T>(fn, args)
}

/**
 * Ids for sales and payments are made on the device, so a retry is never saved twice.
 * crypto.randomUUID only exists on https and localhost; a phone opening the app over
 * the shop's Wi-Fi by plain http has no such function, hence the second way.
 */
export function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
