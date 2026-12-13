// Fills the demo shop: its people, products, customers and a week of activity.
// Everything goes through the same API functions the app uses, called as the
// demo's owner, gérant and caissier, so the demo obeys every rule of the back end.
// Only two things are done directly as the database owner: creating the demo
// sign-ins, and moving past days' activity back in time.
import type { PGlite } from '@electric-sql/pglite'
import { HriError, newId } from './api'
import { callAs } from './pgrpc'
import { SEED_PARTS, type SeedCtx } from './seed'
import { withCheckDigit } from './barcode'

export type Role = 'owner' | 'gerant' | 'caissier'
export interface DemoUser { id: string; role: Role; name: string; email: string; pin?: string }
export interface DemoInfo { org: string; users: DemoUser[] }

export type Call = <T = any>(fn: string, args?: Record<string, unknown>) => Promise<T>

const FAMILIES = [
  { key: 'epicerie', name: 'Épicerie', name_ar: 'بقالة', color: '#1A1BBF' },
  { key: 'boissons', name: 'Boissons', name_ar: 'مشروبات', color: '#3A6BFF' },
  { key: 'conserves', name: 'Conserves', name_ar: 'مصبرات', color: '#B54708' },
  { key: 'hygiene', name: 'Hygiène', name_ar: 'نظافة', color: '#067647' },
  { key: 'vrac', name: 'Vrac (au poids)', name_ar: 'بالميزان', color: '#6B4BD6' },
]

// name, Arabic name, family, prices détail / demi-gros / gros, cost, VAT, stock, alert level, pack
const PRODUCTS: Array<[string, string, string, number, number | null, number | null, number, number, number, number, [string, string, number, number]?, boolean?]> = [
  ['Sucre pain 2 kg', 'قالب السكر 2 كغ', 'epicerie', 14, 13.5, 13, 12.2, 10, 180, 40, ['Carton ×12', 'كرطونة ×12', 12, 154]],
  ['Sucre granulé 1 kg', 'سكر سنيدة 1 كغ', 'epicerie', 7, 6.7, 6.5, 5.9, 10, 240, 50, ['Sac ×10', 'خنشة ×10', 10, 64]],
  ['Huile de table 1 L', 'زيت المائدة 1 ل', 'epicerie', 19, 18.5, 18, 16.8, 10, 96, 24, ['Carton ×12', 'كرطونة ×12', 12, 214]],
  ['Huile de table 5 L', 'زيت المائدة 5 ل', 'epicerie', 92, 90, 88, 83, 10, 30, 8],
  ['Thé vert 200 g', 'أتاي 200 غ', 'epicerie', 16, 15, 14.5, 12.5, 20, 120, 30, ['Carton ×20', 'كرطونة ×20', 20, 286]],
  ['Farine 5 kg', 'دقيق 5 كغ', 'epicerie', 32, 31, 30, 27.5, 10, 60, 15],
  ['Semoule fine 1 kg', 'سميدة رقيقة 1 كغ', 'epicerie', 9, 8.5, 8.2, 7.2, 10, 85, 20],
  ['Riz 1 kg', 'أرز 1 كغ', 'epicerie', 13, 12.5, 12, 10.4, 10, 75, 20],
  ['Lait UHT 1 L', 'حليب 1 ل', 'boissons', 7.5, 7.2, 7, 6.4, 10, 144, 36, ['Pack ×12', 'باك ×12', 12, 83]],
  ['Eau minérale 1,5 L', 'ماء معدني 1.5 ل', 'boissons', 6, 5.5, 5.2, 4.3, 20, 300, 60, ['Pack ×6', 'باك ×6', 6, 30]],
  ['Limonade 1 L', 'مشروب غازي 1 ل', 'boissons', 8, 7.5, 7.2, 6.1, 20, 90, 24],
  ['Concentré de tomate 400 g', 'مطيشة مصبرة 400 غ', 'conserves', 9.5, 9, 8.7, 7.5, 20, 110, 30],
  ['Sardines à l’huile 125 g', 'سردين مصبر 125 غ', 'conserves', 6.5, 6.2, 6, 5, 20, 200, 50],
  ['Savon de ménage 400 g', 'صابون 400 غ', 'hygiene', 5, 4.7, 4.5, 3.8, 20, 14, 30],
  ['Lessive en poudre 1 kg', 'مسحوق الغسيل 1 كغ', 'hygiene', 22, 21, 20, 17.5, 20, 0, 12],
  ['Eau de javel 1 L', 'جافيل 1 ل', 'hygiene', 7, 6.5, 6.2, 5, 20, 70, 20],
  ['Lentilles (vrac)', 'عدس بالميزان', 'vrac', 16, 15, 14.5, 12, 20, 85.5, 20, undefined, true],
  ['Pois chiches (vrac)', 'حمص بالميزان', 'vrac', 22, 21, 20, 17, 20, 60, 15, undefined, true],
]

const CUSTOMERS = [
  { key: 'amal', name: 'Épicerie Al Amal', phone: '0661 20 30 40', city: 'Casablanca', price_level: 'demi_gros', credit_limit: 5000, opening_balance: 1200 },
  { key: 'anfa', name: 'Supérette Anfa', phone: '0522 36 10 22', city: 'Casablanca', price_level: 'gros', credit_limit: 20000, opening_balance: 6400 },
  { key: 'atlas', name: 'Café Atlas', phone: '0662 11 80 05', city: 'Casablanca', price_level: 'demi_gros', credit_limit: 3000 },
  { key: 'brahim', name: 'Hanout Si Brahim', phone: '0670 44 19 73', city: 'Mohammedia', price_level: 'demi_gros', credit_limit: 2000, opening_balance: 1650 },
  { key: 'snack', name: 'Snack Bab Marrakech', phone: '0655 90 12 34', city: 'Casablanca', price_level: 'detail', credit_limit: 1500 },
  { key: 'naima', name: 'Mme Naïma (voisine)', phone: '0667 08 21 16', city: 'Casablanca', price_level: 'detail', credit_limit: 300 },
]

/** The notes and coins a drawer of this amount may hold, largest first; null when no Moroccan coin makes the last centimes. */
function drawerOf(amount: number): Array<{ value: number; count: number }> | null {
  let left = Math.round(amount * 100)
  const out: Array<{ value: number; count: number }> = []
  for (const c of [20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5]) {
    const n = Math.floor(left / c)
    if (n > 0) { out.push({ value: c / 100, count: n }); left -= n * c }
  }
  return left === 0 ? out : null
}

export async function seedDemo(db: PGlite): Promise<DemoInfo> {
  const q = async <T = any>(text: string, params: unknown[] = []) => (await db.query<T>(text, params)).rows
  const addUser = async (email: string) => (await q<{ id: string }>('insert into auth.users (email) values ($1) returning id', [email]))[0].id
  const as = (id: string): Call => (fn, args = {}) => callAs(db, id, 'authenticated', fn, args)

  const users: DemoUser[] = [
    { id: await addUser('hassan@hri.example'), role: 'owner', name: 'Hassan El Amrani', email: 'hassan@hri.example', pin: '1111' },
    { id: await addUser('salma@hri.example'), role: 'gerant', name: 'Salma Bennani', email: 'salma@hri.example', pin: '2222' },
    { id: await addUser('youssef@hri.example'), role: 'caissier', name: 'Youssef Idrissi', email: 'youssef@hri.example' },
    { id: await addUser('khadija@hri.example'), role: 'caissier', name: 'Khadija Alaoui', email: 'khadija@hri.example' },
  ]
  const [ownerU, gerantU, youssefU, khadijaU] = users
  const owner = as(ownerU.id), gerant = as(gerantU.id), youssef = as(youssefU.id), khadija = as(khadijaU.id)

  // ── The shop and its people ──
  const created = await owner('create_organization', { p_name: 'Hri Al Baraka', p_city: 'Casablanca', p_owner_name: ownerU.name })
  const org = created.org_id as string
  const shop = created.warehouse_id as string
  const till = created.register_id as string
  await owner('update_org_settings', { p_org: org, p_settings: { phone: '0522 00 00 00' } })
  const join = async (inviter: Call, u: DemoUser, call: Call) => {
    const inv = await inviter('invite_member', { p_org: org, p_email: u.email, p_role: u.role, p_full_name: u.name })
    await call('accept_invitation', { p_token: inv.token })
  }
  await join(owner, gerantU, gerant)
  await join(gerant, youssefU, youssef)
  await join(gerant, khadijaU, khadija)
  await gerant('invite_member', { p_org: org, p_email: 'mehdi@hri.example', p_role: 'caissier', p_full_name: 'Mehdi Tazi' })
  await owner('set_my_pin', { p_org: org, p_pin: ownerU.pin })
  await gerant('set_my_pin', { p_org: org, p_pin: gerantU.pin })

  // ── Stock rooms, families, products ──
  const depot = (await owner('upsert_warehouse', { p_org: org, p_warehouse: { name: 'Dépôt', kind: 'depot' } })).id as string
  const fam: Record<string, string> = {}
  for (const [i, f] of FAMILIES.entries()) {
    fam[f.key] = (await gerant('upsert_family', { p_org: org, p_family: { name: f.name, name_ar: f.name_ar, color: f.color, sort: i } })).id
  }
  interface P { id: string; prices: Record<string, number>; weight: boolean; pack?: string }
  const products: P[] = []
  for (const [i, [name, name_ar, family, detail, demi, gros, cost, vat, stock, min, pack, weight]] of PRODUCTS.entries()) {
    const res = await gerant('upsert_product', { p_org: org, p_product: {
      name, name_ar, family_id: fam[family], sku: `HRI-${String(i + 1).padStart(3, '0')}`,
      unit: weight ? 'kg' : 'piece', sold_by_weight: !!weight, vat_rate: vat,
      price_detail: detail, price_demi_gros: demi, price_gros: gros, cost_price: cost, min_stock: min,
      barcodes: [withCheckDigit(`61110000${String(i + 1).padStart(4, '0')}`)],
      packagings: pack ? [{ label: pack[0], label_ar: pack[1], units: pack[2], price_gros: pack[3], barcode: withCheckDigit(`61120000${String(i + 1).padStart(4, '0')}`) }] : [],
      opening_stock: stock > 0 ? { warehouse_id: shop, qty: stock } : undefined,
    } })
    products.push({ id: res.id, prices: { detail, demi_gros: demi ?? detail, gros: gros ?? demi ?? detail }, weight: !!weight })
  }

  // ── Customers, with what they already owed in the paper book ──
  const cust: Record<string, { id: string; level: string; limit: number; owes: number }> = {}
  for (const c of CUSTOMERS) {
    const { key, ...data } = c
    const res = await gerant('upsert_customer', { p_org: org, p_customer: data })
    cust[key] = { id: res.id, level: c.price_level, limit: c.credit_limit, owes: c.opening_balance ?? 0 }
  }

  // ── A supplier and a delivery to the depot ──
  const supplier = (await gerant('upsert_supplier', { p_org: org, p_supplier: { name: 'Grossiste Central Derb Omar', phone: '0522 44 55 66', city: 'Casablanca' } })).id
  const supplier2 = (await gerant('upsert_supplier', { p_org: org, p_supplier: { name: 'Distribution Atlas', phone: '0523 31 20 10', city: 'Mohammedia' } })).id
  await gerant('receive_purchase', { p_org: org, p_purchase: { client_uuid: newId(), supplier_id: supplier, warehouse_id: depot, ref_no: 'BL-2041',
    lines: [{ product_id: products[0].id, qty: 240, unit_cost: 12.2 }, { product_id: products[2].id, qty: 120, unit_cost: 16.8 },
            { product_id: products[4].id, qty: 100, unit_cost: 12.5 }, { product_id: products[9].id, qty: 360, unit_cost: 4.3 }], paid: 3000 } })

  // ── A week of selling ──
  let seed = 20261212
  const rnd = (max: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % max }
  const sellable = products.filter((_, i) => i !== 14)            // the washing powder is out of stock
  const keys = Object.keys(cust)
  const sell = async (who: Call, payload: Record<string, unknown>) => {
    try {
      return await who('create_sale', { p_org: org, p_sale: payload })
    } catch (e) {
      if (!(e instanceof HriError) || e.code !== 'approval_required') throw e
      // The manager types her PIN on the cashier's screen.
      const ok = await who('request_approval', { p_org: org, p_approver: gerantU.id, p_pin: gerantU.pin, p_permissions: e.detail.permissions })
      return await who('create_sale', { p_org: org, p_sale: { ...payload, approval_id: ok.approval_id } })
    }
  }
  const randomSale = async (who: Call) => {
    const withCustomer = rnd(10) < 6
    const key = withCustomer ? keys[rnd(keys.length)] : null
    const c = key ? cust[key] : null
    const level = c?.level ?? 'detail'
    const big = level !== 'detail'
    const lines: Array<{ product_id: string; qty: number }> = []
    let total = 0
    const picked = new Set<number>()
    for (let n = 0, count = 1 + rnd(big ? 4 : 3); n < count; n++) {
      const i = rnd(sellable.length)
      if (picked.has(i)) continue
      picked.add(i)
      const p = sellable[i]
      const qty = p.weight ? (1 + rnd(8)) / 2 : big ? 2 + rnd(9) : 1 + rnd(3)
      lines.push({ product_id: p.id, qty })
      total += Math.round(qty * p.prices[level] * 100) / 100
    }
    total = Math.round(total * 100) / 100
    const payments: Array<Record<string, unknown>> = []
    const mode = rnd(10)
    if (c && mode < 4 && c.owes + total <= c.limit) {
      const down = mode === 0 ? Math.floor(total / 2) : 0        // sometimes half now, half on account
      if (down > 0) payments.push({ method: 'cash', amount: down })
      c.owes += total - down
    } else if (mode === 9) {
      payments.push({ method: 'card', amount: total })
    } else {
      payments.push({ method: 'cash', amount: Math.ceil(total / 10) * 10 })   // a round note, change given back
    }
    await sell(who, { client_uuid: newId(), register_id: till, customer_id: c?.id ?? null, lines, payments })
  }
  const collect = async (who: Call, key: string, amount: number, method = 'cash', cheque?: Record<string, unknown>) => {
    await who('record_customer_payment', { p_org: org, p_payment: { client_uuid: newId(), customer_id: cust[key].id, amount, method, register_id: till, cheque } })
    cust[key].owes -= amount
  }
  const dateIn = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10)

  // What the paper book and the shelves already held is older than the week played below.
  await q(`update hri.customer_ledger set created_at = created_at - make_interval(days => 30) where kind = 'opening'`)
  await q(`update hri.stock_movements set created_at = created_at - make_interval(days => 30) where kind = 'opening'`)

  for (let daysAgo = 6; daysAgo >= 1; daysAgo--) {
    const [mark] = await q<{ ledger: string; stock: string; cash: string; audit: string }>(
      `select (select coalesce(max(id), 0) from hri.customer_ledger) as ledger, (select coalesce(max(id), 0) from hri.stock_movements) as stock,
              (select coalesce(max(id), 0) from hri.cash_movements) as cash, (select coalesce(max(id), 0) from hri.audit_log) as audit`)
    const cashier = daysAgo % 2 ? youssef : khadija
    const session = (await cashier('open_cash_session', { p_org: org, p_register: till, p_opening_float: 300 })).session_id as string
    for (let n = 0, count = 7 + rnd(6); n < count; n++) await randomSale(cashier)
    if (daysAgo === 5) await collect(cashier, 'amal', 800)
    if (daysAgo === 3) await collect(cashier, 'anfa', 2500, 'cheque', { bank: 'Banque Populaire', number: '4410982', due_date: dateIn(3) })
    if (daysAgo === 2) {
      await gerant('record_expense', { p_org: org, p_expense: { category: 'transport', amount: 120, session_id: session, note: 'Livraison dépôt' } })
      await collect(cashier, 'brahim', 300)
    }
    const expected = (await gerant('cash_session_summary', { p_org: org, p_session: session })).expected_cash as number
    // The drawer is counted note by note on the last four days (the till's grid), as one total before; 300 DH stay
    // in the drawer for the next morning and the rest goes to the bank.
    const counted = Math.round((daysAgo === 4 ? expected - 20 : expected) * 100) / 100
    const detail = daysAgo <= 4 ? drawerOf(counted) : null
    await cashier('close_cash_session_counted', { p_org: org, p_session: session,
      p_count: detail ? { detail, keep: Math.min(300, counted) } : { counted, keep: Math.min(300, counted) } })
    // Move this day's activity back to its date. It is spread over the shop's day, 09:00 to 19:00 on the shop's
    // own clock, in the order it was played, so the hours look right whatever time the demo is opened at.
    const [win] = await q<{ t0: string; span: number; base: string }>(
      `select cs.opened_at::text as t0, greatest(extract(epoch from (cs.closed_at - cs.opened_at)), 0.001)::float8 as span,
              ((date_trunc('day', now() at time zone o.timezone) - make_interval(days => $1) + interval '9 hours') at time zone o.timezone)::text as base
         from hri.cash_sessions cs join hri.organizations o on o.id = cs.org_id where cs.id = $2`, [daysAgo, session])
    const at = `$1::timestamptz + (extract(epoch from (created_at - $2::timestamptz)) / $3::float8) * interval '10 hours'`
    const day = [win.base, win.t0, win.span]
    for (const table of ['sales', 'customer_payments', 'sale_returns', 'expenses'])
      await q(`update hri.${table} set created_at = ${at} where cash_session_id = $4`, [...day, session])
    await q(`update hri.customer_ledger set created_at = ${at} where id > $4`, [...day, mark.ledger])
    await q(`update hri.stock_movements set created_at = ${at} where id > $4`, [...day, mark.stock])
    await q(`update hri.cash_movements set created_at = ${at} where id > $4`, [...day, mark.cash])
    await q(`update hri.audit_log set created_at = ${at} where id > $4`, [...day, mark.audit])
    await q(`update hri.cash_sessions set opened_at = $1::timestamptz - interval '30 minutes', closed_at = $1::timestamptz + interval '10 hours 20 minutes' where id = $2`, [win.base, session])
  }

  // ── Today: the till is open and the morning has started ──
  const [todayMark] = await q<{ ledger: string; stock: string; cash: string; audit: string }>(
    `select (select coalesce(max(id), 0) from hri.customer_ledger) as ledger, (select coalesce(max(id), 0) from hri.stock_movements) as stock,
            (select coalesce(max(id), 0) from hri.cash_movements) as cash, (select coalesce(max(id), 0) from hri.audit_log) as audit`)
  const todaySession = (await youssef('open_cash_session', { p_org: org, p_register: till, p_opening_float: 300 })).session_id as string
  for (let n = 0; n < 6; n++) await randomSale(youssef)
  await collect(youssef, 'amal', 400)
  // Si Brahim is already close to his limit: this ticket goes over it, so Salma approved it with her PIN.
  await sell(youssef, { client_uuid: newId(), register_id: till, customer_id: cust.brahim.id,
    lines: [{ product_id: products[0].id, qty: 24 }, { product_id: products[4].id, qty: 20 }, { product_id: products[3].id, qty: 4 }], payments: [] })
  // A cheque taken at the till, to cash in five days.
  await sell(youssef, { client_uuid: newId(), register_id: till, customer_id: cust.atlas.id,
    lines: [{ product_id: products[8].id, qty: 24 }, { product_id: products[9].id, qty: 30 }],
    payments: [{ method: 'cheque', amount: 24 * 7.2 + 30 * 5.5, cheque: { bank: 'Attijariwafa bank', number: '7733021', due_date: dateIn(5) } }] })

  // Spread this morning's activity over the shop's hours so far, in the order it was played: from 09:00 on the shop's
  // own clock (or three hours ago, if the demo is opened early) to a minute ago, never before midnight nor in the future.
  const [tw] = await q<{ t0: string; span: number; base: string; len: number; opened: string }>(
    `select cs.opened_at::text as t0, greatest(extract(epoch from (clock_timestamp() - cs.opened_at)), 0.001)::float8 as span,
            w.base::text as base, greatest(extract(epoch from (clock_timestamp() - interval '1 minute' - w.base)), 0)::float8 as len,
            greatest(w.base - interval '30 minutes', w.midnight)::text as opened
       from hri.cash_sessions cs join hri.organizations o on o.id = cs.org_id
       cross join lateral (select (date_trunc('day', clock_timestamp() at time zone o.timezone) at time zone o.timezone) as midnight) m
       cross join lateral (select m.midnight,
              least(greatest(m.midnight + interval '1 minute',
                             least(((date_trunc('day', clock_timestamp() at time zone o.timezone) + interval '9 hours') at time zone o.timezone), clock_timestamp() - interval '3 hours')),
                    clock_timestamp() - interval '1 minute') as base) w
      where cs.id = $1`, [todaySession])
  const atToday = `$1::timestamptz + (extract(epoch from (created_at - $2::timestamptz)) / $3::float8) * $5::float8 * interval '1 second'`
  const today = [tw.base, tw.t0, tw.span]
  for (const table of ['sales', 'customer_payments', 'sale_returns', 'expenses'])
    await q(`update hri.${table} set created_at = ${atToday} where cash_session_id = $4`, [...today, todaySession, tw.len])
  await q(`update hri.customer_ledger set created_at = ${atToday} where id > $4`, [...today, todayMark.ledger, tw.len])
  await q(`update hri.stock_movements set created_at = ${atToday} where id > $4`, [...today, todayMark.stock, tw.len])
  await q(`update hri.cash_movements set created_at = ${atToday} where id > $4`, [...today, todayMark.cash, tw.len])
  await q(`update hri.audit_log set created_at = ${atToday} where id > $4`, [...today, todayMark.audit, tw.len])
  await q(`update hri.cash_sessions set opened_at = $1::timestamptz where id = $2`, [tw.opened, todaySession])

  // ── The other parts of the program add their own made-up records (suppliers' invoices, bills, salaries, reports…) ──
  const ctx: SeedCtx = {
    db, q, org, shop, depot, till, owner, gerant, youssef, khadija, users,
    products: products.map((p, i) => ({ id: p.id, name: PRODUCTS[i][0], cost: PRODUCTS[i][6], prices: p.prices, weight: p.weight })),
    customers: Object.fromEntries(Object.entries(cust).map(([k, c]) => [k, c.id])),
    suppliers: { central: supplier, atlas: supplier2 },
    dateIn, newId,
  }
  for (const part of SEED_PARTS) await part(ctx)

  // The other parts moved their own records back to the day they tell, but not the journal lines those records
  // wrote: give each line the time of its event, so the journal reads in date order (lines with no event of
  // their own, like a setting changed this morning, keep their time). The shop's setting-up comes the day before
  // the oldest event.
  await q(`
    with ev as (
      select a.id, case a.action
        when 'purchase.received' then (select x.created_at from hri.purchases x where x.id = a.entity_id)
        when 'supplier.returned' then (select x.created_at from hri.supplier_returns x where x.id = a.entity_id)
        when 'supplier.paid' then (select max(x.created_at) from hri.supplier_payments x where x.org_id = a.org_id and x.supplier_id = a.entity_id and x.amount = (a.data->>'amount')::numeric)
        when 'supplier.credited' then (select max(x.created_at) from hri.supplier_credits x where x.org_id = a.org_id and x.supplier_id = a.entity_id and x.doc_no is not distinct from a.data->>'doc_no')
        when 'deposit.moved' then (select x.created_at from hri.deposit_moves x where x.id = a.entity_id)
        when 'deposit.item_saved' then (select min(x.created_at) - interval '1 hour' from hri.deposit_moves x where x.item_id = a.entity_id)
        when 'expense.recorded' then (select x.created_at from hri.expenses x where x.id = a.entity_id)
        when 'bill.paid' then (select max(x.created_at) from hri.expenses x where x.bill_id = a.entity_id and x.bill_due = (a.data->>'due')::date)
        when 'bill.saved' then (select min(x.created_at) - interval '1 hour' from hri.expenses x where x.bill_id = a.entity_id)
        when 'staff.entry' then (select max(x.created_at) from hri.staff_entries x where x.employee_id = a.entity_id and x.kind = a.data->>'kind' and x.month = (a.data->>'month')::date)
        when 'salary.paid' then (select max(x.created_at) from hri.expenses x where x.employee_id = a.entity_id and x.amount = (a.data->>'amount')::numeric)
        when 'employee.saved' then (select min(x.created_at) - interval '1 hour' from hri.staff_entries x where x.employee_id = a.entity_id)
        when 'stock.loss' then (select max(x.created_at) from hri.stock_losses x where x.product_id = a.entity_id and x.note is not distinct from a.data->>'note')
        when 'customer.payment' then (select x.created_at from hri.customer_payments x where x.id = a.entity_id)
        when 'customer.reminded' then (select max(x.created_at) from hri.customer_reminders x where x.customer_id = a.entity_id)
      end as at
      from hri.audit_log a where a.org_id = $1
    ), setup as (
      select a.id, date_trunc('day', (select min(e.at) from ev e)) - interval '1 day' + interval '9 hours' + a.id * interval '2 minutes' as at
        from hri.audit_log a
       where a.org_id = $1 and a.id < (select min(id) from hri.audit_log where org_id = $1 and action = 'purchase.received')
    )
    update hri.audit_log a set created_at = least(coalesce(s.at, e.at), clock_timestamp())
      from ev e left join setup s on s.id = e.id
     where a.id = e.id and coalesce(s.at, e.at) is not null`, [org])

  // The price by quantity, written once the history is in (the past tickets keep the prices they were sold at):
  // the gros price from a carton's worth of units, the demi-gros price from half a dozen.
  await q(`update hri.products p set gros_from = g.n,
      demi_gros_from = case when p.price_demi_gros is null then null else least(case when p.sold_by_weight then 5 else 6 end, coalesce(g.n, 1000000)) end
    from (select x.id, case when x.price_gros is null then null
                            else coalesce((select min(k.units) from hri.product_packagings k where k.product_id = x.id and k.is_active),
                                          case when x.sold_by_weight then 25 else 12 end) end as n
            from hri.products x where x.org_id = $1) g
   where p.id = g.id`, [org])

  // Dates were moved into the past above: seal the journal again so the demo shows it intact.
  await q('select hri.audit_reseal($1)', [org])

  return { org, users }
}
