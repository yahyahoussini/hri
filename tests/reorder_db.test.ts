// Orders to suppliers ("Bon de commande"), in the database: which products belong to a supplier, what to order
// (under the alert level, or out within N days at the pace of the last 4 weeks), rounded up to whole packs; the
// numbering BC-2026-0001 per shop and per year; sending; receiving through the purchase itself, once, in parts;
// closing and cancelling; and who may do what. The sales history is made of whole days before today, at noon on
// the shop's clock, so the figures are the same whatever the weekday or the hour the test runs at.
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { freshDb, makeShop, refused, sale, sql, stockOf, uuid, type Shop } from './helpers'

let db: PGlite
let s: Shop
let A = ''   // Grossiste A: tea is its product (usual supplier), sugar came from it last, in sacks
let B = ''   // Distributeur B: oil came from it last
let rice = ''
let year = 0

/** Puts a sale k whole days back, at noon on the shop's clock. */
const back = async (id: string, k: number) => {
  await sql(db, `update hri.sales x set created_at = ((hri.shop_today(x.org_id) - $2::int)::timestamp + time '12:00') at time zone o.timezone
                   from hri.organizations o where o.id = x.org_id and x.id = $1`, [id, k])
}
const sell = async (product: string, qty: number, price: number, daysAgo: number | null) => {
  const r = await s.caissier('create_sale', sale(s, [{ product_id: product, qty }], { payments: [{ method: 'cash', amount: qty * price }] }))
  if (daysAgo !== null) await back(r.id, daysAgo)
  return r
}
const line = (r: any, id: string) => r.lines.find((l: any) => l.product_id === id)
const n = (v: unknown) => Number(v)

beforeAll(async () => {
  db = await freshDb()
  s = await makeShop(db)
  year = Number((await sql(db, `select extract(year from hri.shop_today($1))::int as y`, [s.org]))[0].y)
  A = (await s.gerant('upsert_supplier', { p_org: s.org, p_supplier: { name: 'Grossiste A', phone: '0522 11 22 33' } })).id
  B = (await s.gerant('upsert_supplier', { p_org: s.org, p_supplier: { name: 'Distributeur B', phone: '0661 00 00 01' } })).id
  // What came in: tea 150 from A, sugar 2 sacks of 10 from A at 60 DH the sack, oil 1 from B.
  await s.gerant('receive_purchase', { p_org: s.org, p_purchase: { client_uuid: uuid(), supplier_id: A, warehouse_id: s.warehouse,
    lines: [{ product_id: s.products.tea, qty: 150, unit_cost: 11 }, { product_id: s.products.sugar, packaging_id: s.packs.sugarSack, qty: 2, unit_cost: 60 }] } })
  await s.gerant('receive_purchase', { p_org: s.org, p_purchase: { client_uuid: uuid(), supplier_id: B, warehouse_id: s.warehouse,
    lines: [{ product_id: s.products.oil, qty: 1, unit_cost: 15.5 }] } })
  // A product with no supplier at all, empty and under its alert level.
  rice = (await s.gerant('upsert_product', { p_org: s.org, p_product: { name: 'Riz 1 kg', price_detail: 12, min_stock: 5 } })).id
  // The sales: one old big one (30 days back) that is outside the 4 weeks; 28 teas and 112 sugars inside; today's
  // sales, which the pace leaves out.
  await sell(s.products.tea, 100, 15, 30)
  for (const k of [2, 5, 9, 13, 17, 21, 26]) await sell(s.products.tea, 4, 15, k)
  for (const k of [1, 4, 7, 10, 14, 18, 22, 27]) await sell(s.products.sugar, 14, 8, k)
  await sell(s.products.tea, 50, 15, null)
  await sell(s.products.sugar, 3, 8, null)
  await s.gerant('set_product_supplier', { p_org: s.org, p_product: s.products.tea, p_supplier: A, p_ref: 'TH-200' })
}, 180_000)

describe('the suggestion', () => {
  it('starts from the stock the sales left', async () => {
    expect(await stockOf(s, s.products.tea)).toBe(12)     // 40 + 150 − 100 − 28 − 50
    expect(await stockOf(s, s.products.sugar)).toBe(5)    // 100 + 20 − 112 − 3
    expect(await stockOf(s, s.products.oil)).toBe(6)      // 5 + 1, its alert level is 6
  })

  it('proposes what is under the alert level, at the pace of the last 4 weeks, rounded up to whole sacks', async () => {
    const r = await s.gerant('reorder_suggest', { p_org: s.org, p_supplier: A })
    expect(r.days).toBe(7)
    const sugar = line(r, s.products.sugar)
    // 112 sold in 28 days: 4 a day, 28 a week. 7 days of sales + the alert level 20 − the stock 5 = 43 → 5 sacks = 50.
    expect(sugar).toMatchObject({ source: 'last', alert: true, runs_out: true, suggested: true, days_window: 28, days_left: 1 })
    expect([n(sugar.per_week), n(sugar.need), n(sugar.packs), n(sugar.qty), n(sugar.unit_cost), n(sugar.amount)]).toEqual([28, 43, 5, 50, 6, 300])
    expect(sugar.pack).toMatchObject({ id: s.packs.sugarSack, units: 10 })
    expect(sugar.barcode).toBe('6111000000028')           // the sack's own code, for the supplier's paper
    // Tea: 28 in 4 weeks is 1 a day; 12 in stock last 12 days: nothing to order for a week.
    const tea = line(r, s.products.tea)
    expect(tea).toMatchObject({ source: 'usual', suggested: false, alert: false, days_left: 12, supplier_ref: 'TH-200' })
    expect([n(tea.per_week), n(tea.qty)]).toEqual([7, 0])
    expect(r.lines[0].product_id).toBe(s.products.sugar)  // the suggested lines come first
    // Oil belongs to B, the rice to nobody.
    expect(line(r, s.products.oil)).toBeUndefined()
    expect(line(r, rice)).toBeUndefined()
  })

  it('covers the days asked for: 14 days bring the tea in', async () => {
    const r = await s.gerant('reorder_suggest', { p_org: s.org, p_supplier: A, p_days: 14 })
    const tea = line(r, s.products.tea)
    expect(tea).toMatchObject({ suggested: true, alert: false, runs_out: true, pack: null })
    expect([n(tea.need), n(tea.qty), n(tea.unit_cost), n(tea.amount)]).toEqual([2, 2, 11, 22])     // 14 × 1 − 12
    const sugar = line(r, s.products.sugar)
    expect([n(sugar.need), n(sugar.packs), n(sugar.qty)]).toEqual([71, 8, 80])                       // 56 + 20 − 5
    await refused(s.gerant('reorder_suggest', { p_org: s.org, p_supplier: A, p_days: 0 }), 'bad_value')
    await refused(s.gerant('reorder_suggest', { p_org: s.org, p_supplier: uuid() }), 'supplier_not_found')
  })

  it('brings a product at its alert level back above it, even with no sales', async () => {
    const r = await s.gerant('reorder_suggest', { p_org: s.org, p_supplier: B })
    const oil = line(r, s.products.oil)
    expect(oil).toMatchObject({ source: 'last', alert: true, runs_out: false, suggested: true, pack: null, days_left: null })
    expect([n(oil.qty), n(oil.unit_cost), n(oil.amount)]).toEqual([1, 15.5, 15.5])
  })

  it('counts, per supplier, what to order and what is under alert, and the products with no supplier', async () => {
    const o = await s.gerant('reorder_overview', { p_org: s.org })
    expect(o.alert_suppliers).toBe(2)
    expect(o.no_supplier).toBe(1)
    expect(o.suppliers.find((x: any) => x.id === A)).toMatchObject({ suggested: 1, alert: 1, open_orders: 0 })
    expect(o.suppliers.find((x: any) => x.id === B)).toMatchObject({ suggested: 1, alert: 1 })
    expect((await s.gerant('reorder_overview', { p_org: s.org, p_days: 14 })).suppliers.find((x: any) => x.id === A).suggested).toBe(2)
  })

  it('takes a short history as it is: a shop selling for 3 days has a pace over 3 days', async () => {
    const db2 = await freshDb()
    const t = await makeShop(db2)
    const sup = (await t.gerant('upsert_supplier', { p_org: t.org, p_supplier: { name: 'Neuf' } })).id
    await t.gerant('set_product_supplier', { p_org: t.org, p_product: t.products.tea, p_supplier: sup })
    for (const k of [3, 2, 1]) {
      const r = await t.caissier('create_sale', sale(t, [{ product_id: t.products.tea, qty: 5 }], { payments: [{ method: 'cash', amount: 75 }] }))
      await sql(db2, `update hri.sales x set created_at = ((hri.shop_today(x.org_id) - $2::int)::timestamp + time '12:00') at time zone o.timezone
                        from hri.organizations o where o.id = x.org_id and x.id = $1`, [r.id, k])
    }
    const tea = line(await t.gerant('reorder_suggest', { p_org: t.org, p_supplier: sup }), t.products.tea)
    // 15 in 3 days: 5 a day, 35 a week; 25 left, gone in 5 days: 35 − 25 = 10 to order.
    expect(tea).toMatchObject({ days_window: 3, days_left: 5, suggested: true })
    expect([n(tea.per_week), n(tea.qty)]).toEqual([35, 10])
    await db2.close()
  }, 120_000)
})

let first: any
describe('an order', () => {
  it('is numbered BC-<year>-0001, then 0002, whatever was numbered the year before', async () => {
    await sql(db, 'insert into hri.supplier_order_counters (org_id, year, last_no) values ($1, $2, 57)', [s.org, year - 1])
    const client = uuid()
    first = await s.gerant('save_supplier_order', { p_org: s.org, p_order: { client_uuid: client, supplier_id: A, days_cover: 7,
      note: 'Livrer le matin', wanted_date: null,
      lines: [{ product_id: s.products.sugar, packaging_id: s.packs.sugarSack, packs: 5, unit_cost: 6 }, { product_id: s.products.tea, qty: 12 }] } })
    expect(first).toMatchObject({ number: `BC-${year}-0001`, status: 'draft', note: 'Livrer le matin', days_cover: 7 })
    expect(n(first.total)).toBe(300 + 12 * 11)            // the tea at its last price from A
    expect(first.lines.map((l: any) => [l.name, n(l.packs ?? 0), n(l.qty), l.pack_label])).toEqual([['Sucre 1 kg', 5, 50, 'Sac ×10'], ['Thé vert 200 g', 0, 12, null]])
    expect(first.supplier).toMatchObject({ name: 'Grossiste A', phone: '0522 11 22 33' })
    expect(first.shop.name).toMatch(/^Hri Test/)
    // A retry with the same id from the device: the same order, no new number.
    const again = await s.gerant('save_supplier_order', { p_org: s.org, p_order: { client_uuid: client, supplier_id: A, lines: [{ product_id: s.products.tea, qty: 1 }] } })
    expect(again).toMatchObject({ id: first.id, number: first.number, duplicate: true })
    const second = await s.owner('save_supplier_order', { p_org: s.org, p_order: { client_uuid: uuid(), supplier_id: B, lines: [{ product_id: s.products.oil, qty: 6 }] } })
    expect(second.number).toBe(`BC-${year}-0002`)
    await s.owner('cancel_supplier_order', { p_org: s.org, p_order: second.id })
    // A cancelled order is neither sent, nor changed, nor received, nor cancelled again.
    await refused(s.owner('mark_order_sent', { p_org: s.org, p_order: second.id, p_via: 'print' }), 'order_locked')
    await refused(s.owner('save_supplier_order', { p_org: s.org, p_order: { id: second.id, lines: [{ product_id: s.products.oil, qty: 1 }] } }), 'order_locked')
    await refused(s.owner('receive_supplier_order', { p_org: s.org, p_order: second.id, p_purchase: { client_uuid: uuid(), warehouse_id: s.depot,
      lines: [{ product_id: s.products.oil, qty: 6, unit_cost: 15 }] } }), 'order_locked')
    await refused(s.owner('cancel_supplier_order', { p_org: s.org, p_order: second.id }), 'order_locked')
    // Another shop counts on its own.
    const other = await makeShop(db)
    const sup = (await other.gerant('upsert_supplier', { p_org: other.org, p_supplier: { name: 'X' } })).id
    expect((await other.gerant('save_supplier_order', { p_org: other.org, p_order: { client_uuid: uuid(), supplier_id: sup,
      lines: [{ product_id: other.products.tea, qty: 1 }] } })).number).toBe(`BC-${year}-0001`)
    await refused(other.gerant('get_supplier_order', { p_org: other.org, p_order: first.id }), 'order_not_found')
  }, 60_000)

  it('refuses an order with nothing in it, a wrong quantity, a pack of another product, a date gone by', async () => {
    const base = { client_uuid: uuid(), supplier_id: A }
    await refused(s.gerant('save_supplier_order', { p_org: s.org, p_order: { ...base, lines: [] } }), 'empty_order')
    await refused(s.gerant('save_supplier_order', { p_org: s.org, p_order: { ...base, lines: [{ product_id: s.products.tea, qty: 0 }] } }), 'bad_quantity')
    await refused(s.gerant('save_supplier_order', { p_org: s.org, p_order: { ...base, lines: [{ product_id: s.products.tea, packaging_id: s.packs.sugarSack, packs: 1 }] } }), 'packaging_not_found')
    await refused(s.gerant('save_supplier_order', { p_org: s.org, p_order: { ...base, lines: [{ product_id: uuid(), qty: 1 }] } }), 'product_not_found')
    await refused(s.gerant('save_supplier_order', { p_org: s.org, p_order: { ...base, wanted_date: '2001-01-01', lines: [{ product_id: s.products.tea, qty: 1 }] } }), 'order_date_past')
    await refused(s.gerant('save_supplier_order', { p_org: s.org, p_order: { ...base, supplier_id: uuid(), lines: [{ product_id: s.products.tea, qty: 1 }] } }), 'supplier_not_found')
    // None of these took a number.
    expect(n((await sql(db, 'select last_no from hri.supplier_order_counters where org_id = $1 and year = $2', [s.org, year]))[0].last_no)).toBe(2)
  })

  it('is changed while a draft: quantities, lines, the same product twice making one line', async () => {
    const r = await s.gerant('save_supplier_order', { p_org: s.org, p_order: { id: first.id, note: 'Livrer avant 10 h',
      lines: [{ product_id: s.products.sugar, packaging_id: s.packs.sugarSack, packs: 3, unit_cost: 6 }, { product_id: s.products.sugar, packaging_id: s.packs.sugarSack, packs: 2, unit_cost: 6 }] } })
    expect(r.lines).toHaveLength(1)
    expect([n(r.lines[0].packs), n(r.lines[0].qty), n(r.total)]).toEqual([5, 50, 300])
    expect(r).toMatchObject({ number: first.number, note: 'Livrer avant 10 h', status: 'draft' })
  })

  it('does not count as ordered while a draft; once sent, what it brings is no longer suggested', async () => {
    expect(line(await s.gerant('reorder_suggest', { p_org: s.org, p_supplier: A }), s.products.sugar).suggested).toBe(true)
    const sent = await s.gerant('mark_order_sent', { p_org: s.org, p_order: first.id, p_via: 'whatsapp' })
    expect(sent).toMatchObject({ status: 'sent', sent_via: 'whatsapp' })
    const sugar = line(await s.gerant('reorder_suggest', { p_org: s.org, p_supplier: A }), s.products.sugar)
    expect(sugar).toMatchObject({ suggested: false })
    expect(n(sugar.on_order)).toBe(50)
    expect((await s.gerant('reorder_overview', { p_org: s.org })).suppliers.find((x: any) => x.id === A)).toMatchObject({ alert: 0, open_orders: 1 })
    expect((await s.gerant('reorder_overview', { p_org: s.org })).alert_suppliers).toBe(1)
    await refused(s.gerant('mark_order_sent', { p_org: s.org, p_order: first.id, p_via: 'fax' }), 'bad_value')
  })
})

describe('receiving an order', () => {
  const deliver = (order: string, client: string, packs: number, extra: any[] = []) => s.gerant('receive_supplier_order', { p_org: s.org, p_order: order, p_purchase: {
    client_uuid: client, warehouse_id: s.depot, doc_no: `BL-${client.slice(0, 6)}`,
    lines: [{ product_id: s.products.sugar, packaging_id: s.packs.sugarSack, qty: packs, unit_cost: 62 }, ...extra] } })

  it('goes through the purchase itself, once: stock, cost and the supplier account move as for any delivery', async () => {
    const owedBefore = n((await sql(db, 'select balance from hri.suppliers where id = $1', [A]))[0].balance)
    const client = uuid()
    const r = await deliver(first.id, client, 3)
    expect(r.order).toMatchObject({ status: 'partial', missing_lines: 1 })
    expect([n(r.order.lines[0].received), n(r.order.lines[0].missing)]).toEqual([30, 20])
    expect(n(r.purchase.total)).toBe(186)
    expect(await stockOf(s, s.products.sugar, s.depot)).toBe(30)
    expect(n((await sql(db, 'select balance from hri.suppliers where id = $1', [A]))[0].balance)).toBe(owedBefore + 186)
    const [p] = await sql(db, 'select order_id, supplier_id, note from hri.purchases where id = $1', [r.purchase.id])
    expect(p).toMatchObject({ order_id: first.id, supplier_id: A, note: first.number })
    // The same delivery sent again (a lost answer): nothing moves twice.
    const again = await deliver(first.id, client, 3)
    expect(again.purchase).toMatchObject({ id: r.purchase.id, duplicate: true })
    expect(await stockOf(s, s.products.sugar, s.depot)).toBe(30)
    expect(n((await sql(db, 'select count(*) as c from hri.purchases where order_id = $1', [first.id]))[0].c)).toBe(1)
    expect(n((await sql(db, 'select balance from hri.suppliers where id = $1', [A]))[0].balance)).toBe(owedBefore + 186)
    // What is still to come counts as ordered: 20 on order.
    expect(n(line(await s.gerant('reorder_suggest', { p_org: s.org, p_supplier: A }), s.products.sugar).on_order)).toBe(20)
  })

  it('takes the rest later, with a product that was not on the order', async () => {
    await refused(s.gerant('save_supplier_order', { p_org: s.org, p_order: { id: first.id, lines: [{ product_id: s.products.tea, qty: 1 }] } }), 'order_locked')
    await refused(s.gerant('cancel_supplier_order', { p_org: s.org, p_order: first.id }), 'order_has_receipts')
    const r = await deliver(first.id, uuid(), 2, [{ product_id: s.products.lentils, qty: 5, unit_cost: 9 }])
    expect(r.order).toMatchObject({ status: 'received', missing_lines: 0, closed_short: false })
    expect(r.order.extras).toEqual([expect.objectContaining({ product_id: s.products.lentils, qty: 5 })])
    expect(r.order.deliveries).toHaveLength(2)
    expect(n(r.order.received_total)).toBe(186 + 124 + 45)
    expect(await stockOf(s, s.products.sugar, s.depot)).toBe(50)
    // A received order takes nothing more.
    await refused(deliver(first.id, uuid(), 1), 'order_locked')
    await refused(s.gerant('close_supplier_order', { p_org: s.org, p_order: first.id }), 'order_not_partial')
  })

  it('refuses goods from another supplier, and leaves no delivery behind', async () => {
    const o = await s.gerant('save_supplier_order', { p_org: s.org, p_order: { client_uuid: uuid(), supplier_id: B, lines: [{ product_id: s.products.oil, qty: 12 }] } })
    const before = n((await sql(db, 'select count(*) as c from hri.purchases where org_id = $1', [s.org]))[0].c)
    await refused(s.gerant('receive_supplier_order', { p_org: s.org, p_order: o.id, p_purchase: { client_uuid: uuid(), supplier_id: A, warehouse_id: s.depot,
      lines: [{ product_id: s.products.oil, qty: 12, unit_cost: 15 }] } }), 'order_wrong_supplier')
    // A refusal inside the purchase (a bad quantity) leaves the order as it was.
    await refused(s.gerant('receive_supplier_order', { p_org: s.org, p_order: o.id, p_purchase: { client_uuid: uuid(), warehouse_id: s.depot,
      lines: [{ product_id: s.products.oil, qty: 0, unit_cost: 15 }] } }), 'bad_quantity')
    expect(n((await sql(db, 'select count(*) as c from hri.purchases where org_id = $1', [s.org]))[0].c)).toBe(before)
    expect((await s.gerant('get_supplier_order', { p_org: s.org, p_order: o.id })).status).toBe('draft')
    // Part came; the rest never will: closed, it shows as received with what is missing.
    const part = await s.gerant('receive_supplier_order', { p_org: s.org, p_order: o.id, p_purchase: { client_uuid: uuid(), warehouse_id: s.depot,
      lines: [{ product_id: s.products.oil, qty: 7, unit_cost: 15 }] } })
    expect(part.order.status).toBe('partial')
    const closed = await s.gerant('close_supplier_order', { p_org: s.org, p_order: o.id })
    expect(closed).toMatchObject({ status: 'received', closed_short: true, missing_lines: 1 })
    expect(n(closed.lines[0].missing)).toBe(5)
    // A closed order counts as nothing on order any more.
    expect(n(line(await s.gerant('reorder_suggest', { p_org: s.org, p_supplier: B }), s.products.oil).on_order)).toBe(0)
    const list = await s.gerant('list_supplier_orders', { p_org: s.org, p_filter: { status: 'open' } })
    expect(list.map((x: any) => x.id)).not.toContain(o.id)
    const all = await s.gerant('list_supplier_orders', { p_org: s.org, p_filter: { supplier_id: B } })
    expect(all.find((x: any) => x.id === o.id)).toMatchObject({ status: 'received', closed_short: true, deliveries: 1, lines: 1 })
  })

  it('writes each step in the journal', async () => {
    const rows = await sql(db, `select action from hri.audit_log where org_id = $1 and entity = 'supplier_order' order by id`, [s.org])
    const actions = new Set(rows.map((r: any) => r.action))
    for (const a of ['order.saved', 'order.sent', 'order.received', 'order.closed', 'order.cancelled']) expect(actions.has(a), a).toBe(true)
  })
})

describe('who may do what', () => {
  it('keeps a caissier out until the owner gives the purchase right', async () => {
    await refused(s.caissier('reorder_suggest', { p_org: s.org, p_supplier: A }), 'forbidden')
    await refused(s.caissier('reorder_overview', { p_org: s.org }), 'forbidden')
    await refused(s.caissier('list_supplier_orders', { p_org: s.org }), 'forbidden')
    await refused(s.caissier('save_supplier_order', { p_org: s.org, p_order: { client_uuid: uuid(), supplier_id: A, lines: [{ product_id: s.products.tea, qty: 1 }] } }), 'forbidden')
    await refused(s.caissier('receive_supplier_order', { p_org: s.org, p_order: first.id, p_purchase: { client_uuid: uuid(), warehouse_id: s.depot, lines: [] } }), 'forbidden')
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'purchases.manage', p_allowed: true })
    const o = await s.caissier('save_supplier_order', { p_org: s.org, p_order: { client_uuid: uuid(), supplier_id: A, lines: [{ product_id: s.products.tea, qty: 1 }] } })
    expect(o.status).toBe('draft')
    await s.caissier('cancel_supplier_order', { p_org: s.org, p_order: o.id })
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'purchases.manage', p_allowed: false })
    await refused(s.caissier('get_supplier_order', { p_org: s.org, p_order: o.id }), 'forbidden')
  })

  it('lets only the owner and the gérant name a product’s usual supplier', async () => {
    await refused(s.caissier('set_product_supplier', { p_org: s.org, p_product: s.products.oil, p_supplier: B }), 'forbidden')
    // Even with the catalogue right, a caissier does not choose suppliers.
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'catalog.manage', p_allowed: true })
    await refused(s.caissier('set_product_supplier', { p_org: s.org, p_product: s.products.oil, p_supplier: B }), 'forbidden')
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'catalog.manage', p_allowed: false })
    const r = await s.owner('set_product_supplier', { p_org: s.org, p_product: s.products.oil, p_supplier: B, p_ref: ' HU-1 ' })
    expect(r).toMatchObject({ supplier_id: B, supplier_ref: 'HU-1', changed: true })
    expect(await s.gerant('product_supplier', { p_org: s.org, p_product: s.products.oil })).toMatchObject({ supplier_id: B, supplier_ref: 'HU-1', last: { id: B } })
    expect((await s.gerant('set_product_supplier', { p_org: s.org, p_product: s.products.oil, p_supplier: B, p_ref: 'HU-1' })).changed).toBe(false)
    await refused(s.gerant('set_product_supplier', { p_org: s.org, p_product: s.products.oil, p_supplier: uuid() }), 'supplier_not_found')
    // The usual supplier wins over the last one: the oil moves to A's list.
    await s.gerant('set_product_supplier', { p_org: s.org, p_product: s.products.oil, p_supplier: A })
    expect(line(await s.gerant('reorder_suggest', { p_org: s.org, p_supplier: A }), s.products.oil)).toMatchObject({ source: 'usual' })
    expect(line(await s.gerant('reorder_suggest', { p_org: s.org, p_supplier: B }), s.products.oil)).toBeUndefined()
  })

  it('switches the orders off with the purchases part of the program', async () => {
    await sql(db, `insert into hri.org_modules (org_id, module, enabled) values ($1, 'purchases', false)
                   on conflict (org_id, module) do update set enabled = false`, [s.org])
    await refused(s.gerant('reorder_overview', { p_org: s.org }), 'module_off')
    await sql(db, `update hri.org_modules set enabled = true where org_id = $1 and module = 'purchases'`, [s.org])
    expect((await s.gerant('reorder_overview', { p_org: s.org })).days).toBe(7)
  })
})
