// Test helpers: a real Postgres (PGlite, in memory) loaded with the same
// migrations that run on Supabase, and a way to call the API "as" a given user.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..')

export class HriError extends Error {
  code: string
  detail: any
  constructor(code: string, detail: any) {
    super(`hri:${code} ${JSON.stringify(detail ?? {})}`)
    this.code = code
    this.detail = detail
  }
}

export async function freshDb(): Promise<PGlite> {
  const db = new PGlite()
  await db.exec(readFileSync(join(root, 'db/local_auth_shim.sql'), 'utf8'))
  const dir = join(root, 'supabase/migrations')
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    try {
      await db.exec(readFileSync(join(dir, f), 'utf8'))
    } catch (e: any) {
      throw new Error(`${f}: ${e.message}`)
    }
  }
  return db
}

export type Rpc = <T = any>(fn: string, args?: Record<string, unknown>) => Promise<T>

/** Calls an API function exactly as the app does: as the "authenticated" role, with the user's id in the token claims. */
export function as(db: PGlite, userId: string | null, role: 'authenticated' | 'anon' = 'authenticated'): Rpc {
  return async (fn, args = {}) => {
    const keys = Object.keys(args)
    const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`
    const params = keys.map((k) => {
      const v = args[k]
      return v !== null && typeof v === 'object' ? JSON.stringify(v) : v
    })
    try {
      return await db.transaction(async (tx) => {
        await tx.exec(`set local role ${role}`)
        await tx.query(`select set_config('request.jwt.claims', $1, true)`, [userId ? JSON.stringify({ sub: userId }) : ''])
        const res = await tx.query<{ r: any }>(sql, params)
        return res.rows[0].r
      })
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
}

/** Runs raw SQL as the database owner (only tests and the demo seed do this). */
export async function sql<T = any>(db: PGlite, text: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(text, params)).rows
}

export async function newUser(db: PGlite, email: string): Promise<string> {
  const [u] = await sql<{ id: string }>(db, 'insert into auth.users (email) values ($1) returning id', [email])
  return u.id
}

export const uuid = () => randomUUID()

/** Expects a refusal with the given code and returns the error (for its detail). */
export async function refused(p: Promise<unknown>, code: string): Promise<HriError> {
  try {
    await p
  } catch (e) {
    if (e instanceof HriError && e.code === code) return e
    throw new Error(`expected refusal "${code}", got: ${(e as Error).message}`)
  }
  throw new Error(`expected refusal "${code}", but the call went through`)
}

export interface Shop {
  db: PGlite
  org: string
  store: string
  warehouse: string   // the shop floor
  depot: string
  register: string
  owner: Rpc; ownerId: string
  gerant: Rpc; gerantId: string
  caissier: Rpc; caissierId: string
  products: Record<string, string>
  packs: Record<string, string>
  customers: Record<string, string>
}

let n = 0
/** A small shop with one owner, one gérant, one caissier, a few products and customers. */
export async function makeShop(db: PGlite, opts: { openTill?: boolean } = {}): Promise<Shop> {
  n += 1
  const ownerId = await newUser(db, `owner${n}@test.ma`)
  const gerantId = await newUser(db, `gerant${n}@test.ma`)
  const caissierId = await newUser(db, `caissier${n}@test.ma`)
  const owner = as(db, ownerId), gerant = as(db, gerantId), caissier = as(db, caissierId)

  const created = await owner('create_organization', { p_name: `Hri Test ${n}`, p_city: 'Casablanca', p_owner_name: 'Hassan' })
  const org = created.org_id as string

  const g = await owner('invite_member', { p_org: org, p_email: `gerant${n}@test.ma`, p_role: 'gerant', p_full_name: 'Salma' })
  await gerant('accept_invitation', { p_token: g.token })
  const c = await gerant('invite_member', { p_org: org, p_email: `caissier${n}@test.ma`, p_role: 'caissier', p_full_name: 'Youssef' })
  await caissier('accept_invitation', { p_token: c.token })
  await owner('set_my_pin', { p_org: org, p_pin: '1111' })
  await gerant('set_my_pin', { p_org: org, p_pin: '2222' })

  const depot = (await owner('upsert_warehouse', { p_org: org, p_warehouse: { name: 'Dépôt', kind: 'depot' } })).id as string
  const fam = (await gerant('upsert_family', { p_org: org, p_family: { name: 'Épicerie', name_ar: 'بقالة' } })).id

  const products: Record<string, string> = {}
  const add = async (key: string, p: Record<string, unknown>) => {
    products[key] = (await gerant('upsert_product', { p_org: org, p_product: { family_id: fam, ...p } })).id
  }
  // Sugar: three price levels, sold by the unit or by a sack of 10
  await add('sugar', { name: 'Sucre 1 kg', price_detail: 8, price_demi_gros: 7.5, price_gros: 7, cost_price: 6, vat_rate: 7,
    opening_stock: { warehouse_id: created.warehouse_id, qty: 100 }, min_stock: 20, barcodes: ['6111000000011'],
    packagings: [{ label: 'Sac ×10', units: 10, price_gros: 68, barcode: '6111000000028' }] })
  // Oil: only a retail price (other levels fall back to it)
  await add('oil', { name: 'Huile 1 L', price_detail: 18, cost_price: 15, vat_rate: 10, opening_stock: { warehouse_id: created.warehouse_id, qty: 5 }, min_stock: 6 })
  // Lentils: loose, sold by weight
  await add('lentils', { name: 'Lentilles (vrac)', unit: 'kg', sold_by_weight: true, price_detail: 14, price_demi_gros: 13, cost_price: 10,
    vat_rate: 20, opening_stock: { warehouse_id: created.warehouse_id, qty: 50 } })
  // Tea: 20% VAT
  await add('tea', { name: 'Thé vert 200 g', price_detail: 15, price_demi_gros: 14, price_gros: 13.5, cost_price: 11, vat_rate: 20,
    opening_stock: { warehouse_id: created.warehouse_id, qty: 40 } })

  const packs: Record<string, string> = {}
  const list = await gerant('list_products', { p_org: org })
  packs.sugarSack = list.find((p: any) => p.id === products.sugar).packagings[0].id

  const customers: Record<string, string> = {}
  customers.ahmed = (await gerant('upsert_customer', { p_org: org, p_customer: { name: 'Ahmed (détail)', phone: '0600000001', price_level: 'detail', credit_limit: 500 } })).id
  customers.fatima = (await gerant('upsert_customer', { p_org: org, p_customer: { name: 'Fatima (demi-gros)', price_level: 'demi_gros', credit_limit: 2000 } })).id
  customers.omar = (await gerant('upsert_customer', { p_org: org, p_customer: { name: 'Omar (gros)', price_level: 'gros', credit_limit: 10000 } })).id

  if (opts.openTill !== false) {
    await caissier('open_cash_session', { p_org: org, p_register: created.register_id, p_opening_float: 200 })
  }
  return { db, org, store: created.store_id, warehouse: created.warehouse_id, depot, register: created.register_id,
    owner, ownerId, gerant, gerantId, caissier, caissierId, products, packs, customers }
}

/** Shorthand for a sale payload. */
export function sale(s: Shop, lines: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) {
  return { p_org: s.org, p_sale: { client_uuid: uuid(), register_id: s.register, lines, payments: [], ...extra } }
}

export async function stockOf(s: Shop, product: string, warehouse = s.warehouse): Promise<number> {
  const rows = await sql<{ qty: string }>(s.db, 'select qty from hri.stock_levels where warehouse_id = $1 and product_id = $2', [warehouse, product])
  return rows.length ? Number(rows[0].qty) : 0
}

export async function balanceOf(s: Shop, customer: string): Promise<number> {
  const [r] = await sql<{ balance: string }>(s.db, 'select balance from hri.customers where id = $1', [customer])
  return Number(r.balance)
}

/** The books must always agree: a customer's balance = carried-over debt + what is unpaid on their tickets = the sum of their ledger. */
export async function booksAgree(s: Shop): Promise<void> {
  const rows = await sql<any>(s.db, `
    select c.name, c.balance, c.opening_due,
           coalesce((select sum(due_remaining) from hri.sales x where x.customer_id = c.id and x.status = 'completed'), 0) as due,
           coalesce((select sum(amount) from hri.customer_ledger l where l.customer_id = c.id), 0) as ledger
      from hri.customers c where c.org_id = $1`, [s.org])
  for (const r of rows) {
    const bal = Number(r.balance)
    if (Math.abs(bal - (Number(r.opening_due) + Number(r.due))) > 0.001) throw new Error(`${r.name}: balance ${bal} ≠ opening ${r.opening_due} + unpaid tickets ${r.due}`)
    if (Math.abs(bal - Number(r.ledger)) > 0.001) throw new Error(`${r.name}: balance ${bal} ≠ ledger ${r.ledger}`)
  }
  const stock = await sql<any>(s.db, `
    select p.name, sl.qty, (select coalesce(sum(qty_delta), 0) from hri.stock_movements m where m.warehouse_id = sl.warehouse_id and m.product_id = sl.product_id) as moved
      from hri.stock_levels sl join hri.products p on p.id = sl.product_id where sl.org_id = $1`, [s.org])
  for (const r of stock) {
    if (Math.abs(Number(r.qty) - Number(r.moved)) > 0.0005) throw new Error(`${r.name}: stock ${r.qty} ≠ movements ${r.moved}`)
  }
}
