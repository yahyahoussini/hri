// The app's only way to the data: named calls to the database's API functions.
// Two drivers answer them: Supabase (production) and an embedded Postgres in the
// browser (the demo). Both run the very same SQL.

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
  kind: 'demo' | 'cloud'
  rpc<T = any>(fn: string, args?: Record<string, unknown>): Promise<T>
}

let driver: Driver | null = null
export const setDriver = (d: Driver) => { driver = d }
export const getDriver = () => driver

export function rpc<T = any>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!driver) return Promise.reject(new Error('The data layer is not ready yet'))
  return driver.rpc<T>(fn, args)
}

/** Ids for sales and payments are made on the device, so a retry is never saved twice. */
export const newId = (): string => crypto.randomUUID()
