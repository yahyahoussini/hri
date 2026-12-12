// Tools for the back office's own tests: a fresh database in memory with an owner,
// a salesperson and a support person, and a fixed day.
import { PGlite } from '@electric-sql/pglite'
import { expect } from 'vitest'
import { HriError } from '../../src/lib/api'
import { callOn, migrate, type TestConfig } from '../src/lib/store'

const g = globalThis as { __HRI_BO_TEST__?: TestConfig }

/** The day the back office believes it is. */
export const setDay = (day: string) => { g.__HRI_BO_TEST__ = { memory: true, iterations: 1000, ...g.__HRI_BO_TEST__, today: day } }

export interface Bo {
  pg: PGlite
  owner: string
  sales: string
  support: string
  /** Calls a function as nobody in particular (first start, sign-in). */
  call<T = any>(fn: string, args?: Record<string, unknown>): Promise<T>
  /** Calls a function as one account. */
  as<T = any>(actor: string, fn: string, args?: Record<string, unknown>): Promise<T>
  sql<T = any>(text: string, params?: unknown[]): Promise<T[]>
}

/** The rounds every new passphrase hash must have (the database refuses fewer). */
export const ROUNDS = 310_000
export const SALT = '0123456789abcdef0123456789abcdef'
export const hashOf = (letter: string) => letter.repeat(64)

export async function freshBo(day = '2027-01-15'): Promise<Bo> {
  setDay(day)
  const pg = new PGlite()
  await pg.waitReady
  await migrate(pg)
  const call = <T = any>(fn: string, args: Record<string, unknown> = {}) => callOn<T>(pg, fn, args)
  const as = <T = any>(actor: string, fn: string, args: Record<string, unknown> = {}) => callOn<T>(pg, fn, { p_actor: actor, ...args })
  const owner = (await call('bo_setup_owner', { p_name: 'Le vendeur', p_email: 'vendeur@hri.example', p_salt: SALT, p_iterations: ROUNDS, p_hash: hashOf('a') })).id as string
  const sales = (await as(owner, 'bo_account_save', { p_account: { name: 'Commerciale', email: 'ventes@hri.example', role: 'sales', salt: SALT, iterations: ROUNDS, hash: hashOf('b') } })).id as string
  const support = (await as(owner, 'bo_account_save', { p_account: { name: 'Assistance', email: 'aide@hri.example', role: 'support', salt: SALT, iterations: ROUNDS, hash: hashOf('c') } })).id as string
  const sql = async <T = any>(text: string, params: unknown[] = []) => (await pg.query<T>(text, params as any[])).rows
  return { pg, owner, sales, support, call, as, sql }
}

/** The promise must be refused with exactly this code. */
export async function refused(p: Promise<unknown>, code: string): Promise<HriError> {
  try {
    await p
  } catch (e) {
    if (e instanceof HriError) {
      expect(e.code).toBe(code)
      return e
    }
    throw e
  }
  throw new Error(`expected a refusal (${code}), but the call went through`)
}

let n = 0
export const newUuid = () => {
  n += 1
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
}

/** A client with a contract, saved by the owner. */
export async function addClient(bo: Bo, name: string, contract: Record<string, unknown> | null = null, more: Record<string, unknown> = {}): Promise<string> {
  const r = await bo.as(bo.owner, 'bo_client_save', { p_client: { shop_name: name, city: 'Casablanca', ...more }, p_contract: contract })
  return r.id as string
}
