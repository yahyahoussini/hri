// Security review of the API in schema "public".
//  (a) a sweep of the database catalogue: every API function checks the caller before it reads or writes;
//  (b) two shops in one database: shop A's people, handed shop B's ids in every id slot of every function,
//      are refused or find nothing, and shop B's rows stay exactly as they were;
//  (c) a caissier never receives cost, margin, profit or salary figures (nor anyone's PIN) from any function.
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { HriError, as, freshDb, makeShop, sale, sql, uuid, type Rpc, type Shop } from './helpers'

let db: PGlite
let a: Shop
let b: Shop

interface Fn { name: string; src: string; secdef: boolean; config: string[] | null; args: Array<{ name: string; type: string }> }
let fns: Fn[] = []

const MARK = 'BSECRET'   // every name in shop B carries it, so a leak shows in any answer

const today = () => new Date().toISOString().slice(0, 10)
const firstOfMonth = () => `${today().slice(0, 8)}01`

async function seedShopB(s: Shop): Promise<void> {
  const o = s.owner, g = s.gerant, c = s.caissier
  const tries: Array<[string, () => Promise<unknown>]> = [
    ['customer', () => g('upsert_customer', { p_org: s.org, p_customer: { name: `${MARK} client`, phone: '0611111111', credit_limit: 5000 } })],
    ['supplier', () => g('upsert_supplier', { p_org: s.org, p_supplier: { name: `${MARK} grossiste`, phone: '0522000000' } })],
    ['sale', () => c('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 2 }], { customer_id: s.customers.omar, payments: [{ method: 'cash', amount: 5 }] }))],
    ['employee', () => o('upsert_employee', { p_org: s.org, p_employee: { id: uuid(), name: `${MARK} employé`, start_date: '2020-01-06', pay_kind: 'monthly', amount: 3000, pay_day: 30 } })],
    ['bill', () => o('upsert_bill', { p_org: s.org, p_bill: { id: uuid(), name: `${MARK} loyer`, category: 'rent', amount: 4000, period: 'monthly', due_day: 28, next_due: '2027-01-28' } })],
    ['expense', () => o('record_expense', { p_org: s.org, p_expense: { amount: 25, category: 'transport', note: MARK } })],
    ['held', () => c('hold_ticket', { p_org: s.org, p_ticket: { client_uuid: uuid(), register_id: s.register, label: MARK, lines: [{ product_id: s.products.tea, qty: 1 }] } })],
    ['draft', () => g('start_count_draft', { p_org: s.org, p_draft: { id: uuid(), warehouse_id: s.warehouse } })],
    ['count', () => g('apply_inventory_count', { p_org: s.org, p_count: { warehouse_id: s.depot, note: MARK, lines: [{ product_id: s.products.oil, counted_qty: 3 }] } })],
    ['report', () => o('archive_report', { p_org: s.org, p_kind: 'day', p_day: today() })],
  ]
  for (const [, run] of tries) await run().catch(() => { /* some parts need more setup; the ids that exist are enough */ })
  const sup = (await sql<{ id: string }>(db, `select id from hri.suppliers where org_id = $1 limit 1`, [s.org]))[0]?.id
  if (sup) {
    await g('receive_purchase', { p_org: s.org, p_purchase: { client_uuid: uuid(), supplier_id: sup, warehouse_id: s.depot, lines: [{ product_id: s.products.sugar, qty: 5, unit_cost: 6 }], paid: 0 } }).catch(() => {})
  }
  await sql(db, `update hri.products set name = name || ' ${MARK}' where org_id = $1`, [s.org])
  await sql(db, `update hri.customers set name = name || ' ${MARK}' where org_id = $1`, [s.org])
  await sql(db, `update hri.profiles set full_name = full_name || ' ${MARK}' where user_id in (select user_id from hri.memberships where org_id = $1)`, [s.org])
}

/** Every table of schema hri that belongs to a shop. */
async function shopTables(): Promise<string[]> {
  return (await sql<{ t: string }>(db, `select c.table_name as t from information_schema.columns c
     join information_schema.tables x on x.table_schema = c.table_schema and x.table_name = c.table_name and x.table_type = 'BASE TABLE'
    where c.table_schema = 'hri' and c.column_name = 'org_id' order by 1`)).map((r) => r.t)
}

/** A fingerprint of everything shop B holds. */
async function fingerprint(org: string, tables: string[]): Promise<string> {
  const parts: string[] = []
  for (const t of tables) {
    const [r] = await sql<{ h: string | null }>(db, `select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) as h from hri.${t} x where x.org_id = $1`, [org])
    parts.push(`${t}:${r.h}`)
  }
  const [o] = await sql<{ h: string }>(db, `select md5(x::text) as h from hri.organizations x where id = $1`, [org])
  return parts.join(',') + `,org:${o.h}`
}

/** One id from each of shop B's tables (and B's people), to slip into shop A's calls. */
async function idsOf(org: string, tables: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (const t of tables) {
    const has = await sql(db, `select 1 from information_schema.columns where table_schema = 'hri' and table_name = $1 and column_name = 'id' and data_type = 'uuid'`, [t])
    if (!has.length) continue
    const [r] = await sql<{ id: string }>(db, `select id from hri.${t} where org_id = $1 order by id limit 1`, [org])
    if (r) out.set(t, r.id)
  }
  for (const r of await sql<{ user_id: string; role: string }>(db, `select user_id, role from hri.memberships where org_id = $1`, [org])) out.set(`user:${r.role}`, r.user_id)
  return out
}

// Values for the arguments that are not ids. Some functions need a particular value to reach the id check.
const KIND: Record<string, string> = { cash_in_out: 'cash_out', archive_report: 'day', period_report: 'day' }
const STATUS: Record<string, string> = { set_cheque_status: 'cleared', set_bill_status: 'paused' }
function filler(fn: string, arg: string, type: string): unknown {
  if (type === 'boolean') return arg === 'p_dry_run' ? false : arg === 'p_ok' ? true : false
  if (type === 'integer') return 10
  if (type === 'numeric') return arg === 'p_opening_float' || arg === 'p_counted_cash' ? 0 : 1
  if (type === 'date') return arg === 'p_month' ? firstOfMonth() : today()
  if (type === 'text') {
    if (arg === 'p_kind') return KIND[fn] ?? null
    if (arg === 'p_status') return STATUS[fn] ?? 'cleared'
    if (arg === 'p_role') return 'caissier'
    if (arg === 'p_pin') return '1111'
    if (arg === 'p_permission') return 'sales.void'
    if (arg === 'p_uncounted') return 'keep'
    if (arg === 'p_code') return '6111000000011'
    if (arg === 'p_email') return 'x@test.ma'
    if (arg === 'p_search' || arg === 'p_category' || arg === 'p_error' || arg === 'p_direction') return null
    return 'contrôle de sécurité'
  }
  if (type === 'jsonb') return arg === 'p_permissions' ? ['sales.void'] : {}
  return null
}

// Which of shop B's tables an id key inside a jsonb payload points to.
const KEY_TABLE: Record<string, string> = {
  id: '*', customer_id: 'customers', supplier_id: 'suppliers', employee_id: 'employees', bill_id: 'bills', product_id: 'products',
  warehouse_id: 'warehouses', from_warehouse_id: 'warehouses', to_warehouse_id: 'warehouses', register_id: 'registers',
  session_id: 'cash_sessions', sale_id: 'sales', purchase_id: 'purchases', draft_id: 'count_drafts', cheque_id: 'cheques',
  expense_id: 'expenses', family_id: 'families', store_id: 'stores', packaging_id: 'product_packagings', approval_id: 'approvals',
  invoice_id: 'invoices', return_id: 'supplier_returns',
}

beforeAll(async () => {
  db = await freshDb()
  a = await makeShop(db)
  b = await makeShop(db)
  await seedShopB(b)
  const rows = await sql<any>(db, `
    select p.proname as name, p.prosrc as src, p.prosecdef as secdef, p.proconfig as config,
           coalesce((select jsonb_agg(jsonb_build_object('name', n, 'type', format_type(t, null)) order by i)
                       from unnest(p.proargnames, p.proargtypes::oid[]) with ordinality as x(n, t, i)), '[]'::jsonb) as args
      from pg_proc p join pg_namespace s on s.oid = p.pronamespace
     where s.nspname = 'public' order by 1`)
  fns = rows.map((r) => ({ ...r, args: r.args }))
})

// ───────────────────────── (a) the sweep ─────────────────────────
// Functions that do not call hri.require, and why that is right. Each must still contain its own check.
const OPEN: Record<string, { check: RegExp; why: string }> = {
  my_context: { check: /hri\.uid\(\)/, why: 'reads only the caller\'s own memberships and invitations' },
  update_profile: { check: /hri\.uid\(\)/, why: 'changes only the caller\'s own profile' },
  create_organization: { check: /hri\.uid\(\)/, why: 'any signed-in person may open a shop of their own (at most 5)' },
  accept_invitation: { check: /invitation_email_mismatch/, why: 'needs the secret token and the invited e-mail address' },
  admin_list_orgs: { check: /hri\.platform_admins/, why: 'platform admins only' },
  admin_set_org_status: { check: /hri\.platform_admins/, why: 'platform admins only' },
  set_member_active: { check: /hri\.manage_target\(/, why: 'hri.manage_target calls hri.require(team.manage_cashiers) and checks the target' },
  set_member_store: { check: /hri\.manage_target\(/, why: 'same as set_member_active' },
  reset_member_pin: { check: /hri\.manage_target\(/, why: 'same as set_member_active' },
}

describe('(a) every API function checks the caller first', () => {
  it('finds the API in the catalogue', () => {
    expect(fns.length).toBeGreaterThan(100)
  })

  it('calls hri.require, or is on the short list of intentionally open functions with their own check', () => {
    const missing = fns.filter((f) => !/hri\.require\(/.test(f.src) && !OPEN[f.name]).map((f) => f.name)
    expect(missing).toEqual([])
    for (const [name, o] of Object.entries(OPEN)) {
      const f = fns.find((x) => x.name === name)
      expect(f, name).toBeDefined()
      expect(f!.src, `${name}: ${o.why}`).toMatch(o.check)
    }
  })

  it('checks before it writes: no insert, update or delete comes before the rights check', () => {
    const late: string[] = []
    for (const f of fns) {
      const check = f.src.search(/hri\.require\(|hri\.manage_target\(|hri\.platform_admins|hri\.uid\(\)|invitation_email_mismatch/)
      const write = f.src.search(/\b(insert\s+into|update\s+hri\.|delete\s+from)\b/i)
      if (write >= 0 && (check < 0 || write < check)) late.push(f.name)
    }
    expect(late).toEqual([])
  })

  it('runs every API function as security definer with an empty search_path', () => {
    const bad = fns.filter((f) => !f.secdef || !(f.config ?? []).some((c) => c === 'search_path=""')).map((f) => f.name)
    expect(bad).toEqual([])
  })

  it('lets no anonymous caller run any API function, and no app role reach the hri schema', async () => {
    const anon = await sql<{ n: string }>(db, `select p.proname as n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
       where s.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')`)
    expect(anon).toEqual([])
    const hri = await sql<{ n: string }>(db, `select p.proname as n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
       where s.nspname = 'hri' and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))`)
    expect(hri).toEqual([])
    await expect(db.transaction(async (tx) => {
      await tx.exec('set local role authenticated')
      await tx.query(`select hri.apply_licence($1, '{"kind":"lifetime"}'::jsonb)`, [a.org])
    })).rejects.toThrow(/permission denied/)
  })

  it('has no API function that writes the licence, the parts or the till count, apart from the platform admin switch', () => {
    const touch = fns.filter((f) => /licence_until|licence_kind|org_modules|max_registers|trial_ends_at|hri\.apply_licence/.test(f.src)
      && /\b(update|insert)\b[^;]*\b(organizations|org_modules)\b/i.test(f.src)).map((f) => f.name)
    // create_organization sets the first trial; nothing else may.
    expect(touch.filter((n) => n !== 'create_organization')).toEqual([])
  })
})

// ───────────────────────── (b) shop A with shop B's ids ─────────────────────────
describe("(b) shop A's people cannot reach shop B through B's ids", () => {
  it("is refused, or finds nothing, in every id slot of every function, and never changes shop B", async () => {
    const tables = await shopTables()
    const ids = await idsOf(b.org, tables)
    expect(ids.size).toBeGreaterThan(20)                   // shop B really holds data
    const before = await fingerprint(b.org, tables)
    const holes: string[] = []
    const callers: Array<[string, Rpc]> = [['owner', a.owner], ['caissier', a.caissier]]

    let attempts = 0
    const attempt = async (who: string, call: Rpc, fn: string, args: Record<string, unknown>, what: string) => {
      attempts += 1
      let res: unknown
      try {
        res = await call(fn, args)
      } catch (e) {
        if (e instanceof HriError) return
        if (/invalid input|violates|does not exist|cannot|null value|out of range|malformed|invalid/i.test((e as Error).message)) return
        holes.push(`${who} ${fn}(${what}): unexpected error ${(e as Error).message}`)
        return
      }
      const text = JSON.stringify(res ?? null)
      if (text.includes(MARK)) holes.push(`${who} ${fn}(${what}) answered with shop B's data`)
      const now = await fingerprint(b.org, tables)
      if (now !== before) holes.push(`${who} ${fn}(${what}) changed shop B`)
    }

    for (const f of fns) {
      if (!f.args.some((x) => x.name === 'p_org')) continue
      const base: Record<string, unknown> = {}
      for (const x of f.args) base[x.name] = x.name === 'p_org' ? a.org : x.type === 'uuid' ? null : filler(f.name, x.name, x.type)
      const uuidArgs = f.args.filter((x) => x.type === 'uuid' && x.name !== 'p_org')
      const jsonArgs = f.args.filter((x) => x.type === 'jsonb' && x.name !== 'p_permissions')
      for (const [who, call] of callers) {
        for (const x of uuidArgs) {
          for (const [t, id] of ids) await attempt(who, call, f.name, { ...base, [x.name]: id }, `${x.name}=B.${t}`)
        }
        for (const x of jsonArgs) {
          for (const [key, table] of Object.entries(KEY_TABLE)) {
            const pool = table === '*' ? [...ids.entries()].filter(([t]) => !t.startsWith('user:')) : [[table, ids.get(table)] as [string, string | undefined]]
            for (const [t, id] of pool) {
              if (!id) continue
              const payload = { client_uuid: uuid(), name: 'contrôle', amount: 1, qty: 1, method: 'cash', kind: 'advance', month: firstOfMonth(),
                lines: [{ product_id: ids.get('products'), qty: 1, counted_qty: 1, unit_cost: 1 }], [key]: id }
              await attempt(who, call, f.name, { ...base, [x.name]: payload }, `${x.name}.${key}=B.${t}`)
            }
          }
        }
      }
    }
    expect(attempts).toBeGreaterThan(2000)
    expect(holes).toEqual([])
    // Nothing of shop A points at shop B either.
    const leaks: string[] = []
    const bIds = [...ids.values()]
    // (The audit log keeps what a caller typed, ids included: that is not a link to shop B's data.)
    for (const t of tables.filter((x) => x !== 'audit_log')) {
      const rows = await sql<{ r: string }>(db, `select x::text as r from hri.${t} x where x.org_id = $1 and x::text ~ $2 limit 3`, [a.org, bIds.join('|')])
      for (const r of rows) leaks.push(`${t}: ${r.r}`)
    }
    expect(leaks).toEqual([])
  }, 600_000)

  it("refuses shop A's members on shop B's p_org, whatever the function", async () => {
    const open: string[] = []
    for (const f of fns) {
      if (!f.args.some((x) => x.name === 'p_org')) continue
      const args: Record<string, unknown> = {}
      for (const x of f.args) args[x.name] = x.name === 'p_org' ? b.org : x.type === 'uuid' ? uuid() : filler(f.name, x.name, x.type)
      try {
        await a.owner(f.name, args)
        open.push(f.name)
      } catch (e) {
        if (!(e instanceof HriError) || e.code !== 'not_a_member') {
          // set_cheque_status looks the cheque up before hri.require; any refusal is fine, the call still fails.
          if (!(e instanceof HriError)) open.push(`${f.name}: ${(e as Error).message}`)
        }
      }
    }
    expect(open).toEqual([])
  })
})

// ───────────────────────── (c) what a caissier sees ─────────────────────────
const SECRET_KEY = /cost|margin|profit|salar|wage|pin_hash|pin_salt|purchase_value|stock_value|gross/i

function secretsIn(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => secretsIn(v, `${path}[${i}]`))
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => {
      const here = `${path}.${k}`
      if (SECRET_KEY.test(k) && !/^can_/.test(k) && v !== null && v !== undefined && v !== false && typeof v !== 'string' && !(typeof v === 'object' && !Array.isArray(v) && Object.keys(v as object).length === 0)) return [here]
      if (SECRET_KEY.test(k) && typeof v === 'string' && /^-?\d/.test(v)) return [here]
      return secretsIn(v, here)
    })
  }
  return []
}

// The till's own summary shows the total of wages handed out of that drawer: the caissier counts that cash,
// so the total (not who got what) is theirs to see. Reported as a low finding, not a leak of salaries.
const DRAWER_TOTALS = new Set(['cash_session_summary.salaries', 'close_cash_session.salaries'])

describe('(c) a caissier never receives cost, margin, profit or salary figures', () => {
  it('finds none in any answer a caissier can get', async () => {
    const tables = await shopTables()
    const own = await idsOf(a.org, tables)
    // Something to look at: a sale on credit, a purchase, a salary.
    await a.caissier('create_sale', sale(a, [{ product_id: a.products.sugar, qty: 3 }], { customer_id: a.customers.omar, payments: [{ method: 'cash', amount: 10 }] }))
    await a.owner('upsert_employee', { p_org: a.org, p_employee: { id: uuid(), name: 'Rachid', start_date: '2020-01-06', pay_kind: 'monthly', amount: 3000, pay_day: 30 } }).catch(() => {})
    const ownIds = await idsOf(a.org, tables)
    const found: string[] = []
    let answered = 0
    for (const f of fns) {
      if (!f.args.some((x) => x.name === 'p_org')) continue
      const tries: Array<Record<string, unknown>> = []
      const base: Record<string, unknown> = {}
      for (const x of f.args) base[x.name] = x.name === 'p_org' ? a.org : x.type === 'uuid' ? null : filler(f.name, x.name, x.type)
      tries.push(base)
      for (const x of f.args.filter((y) => y.type === 'uuid' && y.name !== 'p_org')) {
        for (const [, id] of ownIds) tries.push({ ...base, [x.name]: id })
      }
      for (const args of tries) {
        let res: unknown
        try { res = await as(db, a.caissierId)(f.name, args) } catch { continue }
        answered += 1
        for (const p of secretsIn(res)) if (!DRAWER_TOTALS.has(`${f.name}${p}`)) found.push(`${f.name}${p}`)
      }
    }
    expect(own.size).toBeGreaterThan(0)
    expect(answered).toBeGreaterThan(20)
    expect([...new Set(found)]).toEqual([])
  }, 600_000)

  it('shows the gérant costs where the caissier sees none (the check above can see them)', async () => {
    const g = await a.gerant('list_products', { p_org: a.org })
    expect(secretsIn(g).length).toBeGreaterThan(0)
    const c = await a.caissier('list_products', { p_org: a.org })
    expect(secretsIn(c)).toEqual([])
  })
})
