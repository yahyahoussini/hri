// Buying, second round, in the database: discounts and free goods on a delivery with the paper's totals to the
// centime, new selling prices only for those allowed to change prices, credit notes, deposits on crates,
// lots with an expiry date, and the cash paid to a supplier in a day. A caissier sees no purchase cost.
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { booksAgree, freshDb, makeShop, refused, sql, stockOf, uuid, type Shop } from './helpers'

let db: PGlite
let s: Shop
beforeAll(async () => { db = await freshDb(); s = await makeShop(db) }, 120_000)

const supplier = async (name: string) => (await s.gerant('upsert_supplier', { p_org: s.org, p_supplier: { name } })).id as string
const receive = (p: Record<string, unknown>, who = s.gerant) =>
  who('receive_purchase', { p_org: s.org, p_purchase: { client_uuid: uuid(), warehouse_id: s.depot, ...p } })
const product = async (id: string) => (await sql(db, 'select * from hri.products where id = $1', [id]))[0]
const today = async () => (await sql<{ d: string }>(db, 'select hri.buy_today($1)::text as d', [s.org]))[0].d
const dayAfter = (base: string, n: number) => { const d = new Date(`${base}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

/** What is owed = the ledger = carried-over debt + invoices left − what the supplier holds (payments, returns, credit notes). */
async function supplierBooksAgree() {
  const rows = await sql<any>(db, `
    select x.name, x.balance, x.opening_due, x.advance,
           coalesce((select sum(due_remaining) from hri.purchases p where p.supplier_id = x.id), 0) as due,
           coalesce((select sum(amount) from hri.supplier_ledger l where l.supplier_id = x.id), 0) as ledger,
           coalesce((select sum(unallocated) from hri.supplier_payments sp where sp.supplier_id = x.id and sp.status = 'valid'), 0)
             + coalesce((select sum(credit_left) from hri.supplier_returns r where r.supplier_id = x.id), 0)
             + coalesce((select sum(credit_left) from hri.supplier_credits k where k.supplier_id = x.id), 0) as held
      from hri.suppliers x where x.org_id = $1`, [s.org])
  for (const r of rows) {
    expect(Number(r.balance), r.name).toBeCloseTo(Number(r.ledger), 2)
    expect(Number(r.balance), r.name).toBeCloseTo(Number(r.opening_due) + Number(r.due) - Number(r.advance), 2)
    expect(Number(r.advance), r.name).toBeCloseTo(Number(r.held), 2)
  }
  expect(await sql(db, `select doc_no from hri.purchases where org_id = $1 and due_remaining <> total - paid - credited`, [s.org])).toEqual([])
  await booksAgree(s)
}

describe('discounts, free goods and the paper’s totals', () => {
  it('adds VAT by rate after the line and invoice discounts, and spreads the cost over the free units', async () => {
    const sup = await supplier('Grossiste Remise')
    const teaBefore = await product(s.products.tea)
    const stockBefore = await stockOf(s, s.products.tea, s.depot)
    const r = await receive({ supplier_id: sup, doc_no: 'F-HT-1', prices_ht: true, discount_pct: 2, lines: [
      { product_id: s.products.tea, qty: 12, unit_cost: 10, discount_pct: 5, free_qty: 1 },   // 120 − 5 % = 114
      { product_id: s.products.oil, qty: 10, unit_cost: 12.5 },                               // 125
    ] })
    // Remise 2 % of 239 = 4.78, shared 2.28 / 2.50 → 111.72 at 20 % and 122.50 at 10 %.
    expect(r.discount_amount).toBe(4.78)
    expect(r.total_ht).toBe(234.22)
    expect(r.total_vat).toBe(34.59)          // 22.34 + 12.25
    expect(r.total).toBe(268.81)
    expect(r.vat_lines).toEqual([{ rate: 10, base: 122.5, vat: 12.25, ttc: 134.75 }, { rate: 20, base: 111.72, vat: 22.34, ttc: 134.06 }])
    const full = await s.gerant('get_purchase', { p_org: s.org, p_purchase: r.id })
    expect(full.lines.reduce((n: number, l: any) => n + Number(l.line_total), 0)).toBeCloseTo(268.81, 2)
    const tea = full.lines.find((l: any) => l.product_id === s.products.tea)
    expect(tea).toMatchObject({ qty: 13, free_qty: 1, discount_pct: 5, list_cost: 10, vat_rate: 20, line_total: 134.06 })
    expect(Number(tea.unit_cost)).toBeCloseTo(134.06 / 13, 4)
    expect(await stockOf(s, s.products.tea, s.depot)).toBe(stockBefore + 13)
    const have = 40 + stockBefore   // the tea already on every shelf
    const after = await product(s.products.tea)
    expect(Number(after.cost_price)).toBeCloseTo((have * Number(teaBefore.cost_price) + 13 * Number(tea.unit_cost)) / (have + 13), 3)
    const [bal] = await sql(db, 'select balance from hri.suppliers where id = $1', [sup])
    expect(Number(bal.balance)).toBe(268.81)
    await supplierBooksAgree()
  })

  it('takes a discount in dirhams, prices with tax, and keeps a plain delivery exactly as before', async () => {
    const sup = await supplier('Grossiste TTC')
    const r = await receive({ supplier_id: sup, discount_amount: 10, lines: [{ product_id: s.products.sugar, qty: 10, unit_cost: 7.5 }] })
    expect(r.total).toBe(65)
    expect(r.total_ht).toBe(60.75)         // 65 / 1.07
    expect(r.total_vat).toBe(4.25)
    const plain = await receive({ supplier_id: sup, lines: [{ product_id: s.products.sugar, qty: 3, unit_cost: 1.333 }] })
    const line = (await s.gerant('get_purchase', { p_org: s.org, p_purchase: plain.id })).lines[0]
    expect(line).toMatchObject({ unit_cost: 1.333, line_total: 4 })
    await refused(receive({ supplier_id: sup, discount_amount: 100, lines: [{ product_id: s.products.sugar, qty: 1, unit_cost: 5 }] }), 'bad_discount')
    await refused(receive({ supplier_id: sup, lines: [{ product_id: s.products.sugar, qty: 1, unit_cost: 5, discount_pct: 120 }] }), 'bad_discount')
    await supplierBooksAgree()
  })

  it('never shows a caissier what goods cost', async () => {
    await refused(s.caissier('purchase_products', { p_org: s.org }), 'forbidden')
    await refused(receive({ lines: [{ product_id: s.products.tea, qty: 1, unit_cost: 1 }], paid: 1 }, s.caissier), 'forbidden')
  })
})

describe('prices follow costs', () => {
  it('saves new selling prices with the delivery, only for someone allowed to change prices', async () => {
    const sup = await supplier('Grossiste Prix')
    await receive({ supplier_id: sup, lines: [{ product_id: s.products.oil, qty: 5, unit_cost: 17,
      prices: { detail: 21.5, demi_gros: 20.5, gros: 19.9 } }] })
    expect(await product(s.products.oil)).toMatchObject({ price_detail: '21.50', price_demi_gros: '20.50', price_gros: '19.90' })
    const [a] = await sql(db, `select data from hri.audit_log where org_id = $1 and action = 'product.price_changed' order by id desc limit 1`, [s.org])
    expect(a.data.before.detail).toBe(18)
    // Without the right to change prices, the delivery with new prices is refused; without them it goes through.
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'gerant', p_permission: 'catalog.manage', p_allowed: false })
    await refused(receive({ supplier_id: sup, lines: [{ product_id: s.products.oil, qty: 1, unit_cost: 17, prices: { detail: 30 } }] }), 'forbidden')
    await receive({ supplier_id: sup, lines: [{ product_id: s.products.oil, qty: 1, unit_cost: 17 }] })
    expect((await product(s.products.oil)).price_detail).toBe('21.50')
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'gerant', p_permission: 'catalog.manage', p_allowed: true })
  })
})

describe('credit notes without goods', () => {
  it('lowers what is owed, reads as a credit note, and is used on an invoice when paying', async () => {
    const sup = await supplier('Grossiste Avoir')
    const a = await receive({ supplier_id: sup, doc_no: 'A-1', lines: [{ product_id: s.products.sugar, qty: 10, unit_cost: 6 }] })
    const b = await receive({ supplier_id: sup, doc_no: 'A-2', lines: [{ product_id: s.products.sugar, qty: 20, unit_cost: 6 }] })
    const id = uuid()
    const k = await s.gerant('add_supplier_credit', { p_org: s.org, p_credit: { client_uuid: id, supplier_id: sup, amount: 50, reason: 'rebate', doc_no: 'AV-9', apply: 'keep' } })
    expect(k).toMatchObject({ amount: 50, used: 0, credit_left: 50, balance: 130 })
    expect((await s.gerant('add_supplier_credit', { p_org: s.org, p_credit: { client_uuid: id, supplier_id: sup, amount: 50, reason: 'rebate' } })).duplicate).toBe(true)
    const st = await s.gerant('supplier_statement', { p_org: s.org, p_supplier: sup })
    expect(st.entries.at(-1)).toMatchObject({ kind: 'credit_note', amount: -50, doc_no: 'AV-9', credit_reason: 'rebate' })
    expect(st.credit_left).toBe(50)
    await supplierBooksAgree()
    // Used on the second invoice, chosen at the payment.
    const u = await s.gerant('use_supplier_credit', { p_org: s.org, p_supplier: sup, p_purchase: b.id })
    expect(u).toMatchObject({ used: 50, credit_left: 0, due_remaining: 70 })
    const pb = await s.gerant('get_purchase', { p_org: s.org, p_purchase: b.id })
    expect(pb.payments.find((x: any) => x.source === 'credit')).toMatchObject({ amount: 50 })
    expect((await s.gerant('get_purchase', { p_org: s.org, p_purchase: a.id })).due_remaining).toBe(60)
    // One taken off at once goes on the oldest invoice.
    await s.gerant('add_supplier_credit', { p_org: s.org, p_credit: { client_uuid: uuid(), supplier_id: sup, amount: 15, reason: 'damaged' } })
    expect((await s.gerant('get_purchase', { p_org: s.org, p_purchase: a.id })).due_remaining).toBe(45)
    await supplierBooksAgree()
    await refused(s.gerant('add_supplier_credit', { p_org: s.org, p_credit: { client_uuid: uuid(), supplier_id: sup, amount: 0, reason: 'price' } }), 'bad_amount')
    await refused(s.caissier('add_supplier_credit', { p_org: s.org, p_credit: { client_uuid: uuid(), supplier_id: sup, amount: 5, reason: 'price' } }), 'forbidden')
  })
})

describe('deposits on crates and bottles', () => {
  it('keeps what the shop owes suppliers and what customers hold', async () => {
    const sup = await supplier('Brasserie Consigne')
    const casier = (await s.gerant('upsert_deposit_item', { p_org: s.org, p_item: { name: 'Casier', unit_value: 30 } })).id
    await refused(s.gerant('upsert_deposit_item', { p_org: s.org, p_item: { name: 'casier', unit_value: 10 } }), 'deposit_item_exists')
    const move = (m: Record<string, unknown>) => s.gerant('record_deposit', { p_org: s.org, p_move: { client_uuid: uuid(), item_id: casier, ...m } })
    expect(await move({ supplier_id: sup, direction: 'in', qty: 12 })).toMatchObject({ open: 12, value: 360 })
    expect(await move({ supplier_id: sup, direction: 'out', qty: 2 })).toMatchObject({ open: 10 })
    expect(await move({ customer_id: s.customers.omar, direction: 'out', qty: 5 })).toMatchObject({ open: 5, value: 150 })
    await refused(move({ customer_id: s.customers.omar, direction: 'in', qty: 6 }), 'deposit_more_than_open')
    const once = uuid()
    await s.gerant('record_deposit', { p_org: s.org, p_move: { client_uuid: once, item_id: casier, customer_id: s.customers.omar, direction: 'in', qty: 1 } })
    expect((await s.gerant('record_deposit', { p_org: s.org, p_move: { client_uuid: once, item_id: casier, customer_id: s.customers.omar, direction: 'in', qty: 1 } })).duplicate).toBe(true)
    const o = await s.gerant('deposit_overview', { p_org: s.org })
    expect(o.open.find((x: any) => x.side === 'supplier' && x.partner_id === sup)).toMatchObject({ qty: 10, value: 300, item_name: 'Casier' })
    expect(o.open.find((x: any) => x.side === 'customer' && x.partner_id === s.customers.omar)).toMatchObject({ qty: 4, value: 120 })
    const acc = await s.gerant('deposit_account', { p_org: s.org, p_customer: s.customers.omar })
    expect(acc.open).toEqual([expect.objectContaining({ qty: 4, value: 120 })])
    expect(acc.moves).toHaveLength(2)
    await refused(s.caissier('deposit_overview', { p_org: s.org }), 'forbidden')
    await booksAgree(s)   // nothing in the stock or the credit book moved
  })
})

describe('expiry dates', () => {
  it('keeps lots, lists those near expiry, and throws one away as a loss', async () => {
    const d = await today()
    await receive({ lines: [
      { product_id: s.products.tea, qty: 6, unit_cost: 10, expiry_date: dayAfter(d, 10) },
      { product_id: s.products.sugar, qty: 4, unit_cost: 6, expiry_date: dayAfter(d, -1) },
      { product_id: s.products.oil, qty: 2, unit_cost: 15, expiry_date: dayAfter(d, 90) },
    ], paid: 114 })
    const list = await s.caissier('list_lots', { p_org: s.org })
    const names = list.rows.map((r: any) => r.name)
    expect(names).toContain('Thé vert 200 g')
    expect(names).toContain('Sucre 1 kg')
    expect(names).not.toContain('Huile 1 L')
    expect(JSON.stringify(list)).not.toMatch(/cost/)
    expect(list.rows[0]).toMatchObject({ name: 'Sucre 1 kg', days_left: -1, qty_received: 4 })
    expect((await s.caissier('list_lots', { p_org: s.org, p_days: 120 })).rows.map((r: any) => r.name)).toContain('Huile 1 L')
    const sugar = list.rows[0], tea = list.rows[1]
    await refused(s.caissier('close_lot', { p_org: s.org, p_lot: sugar.id, p_how: 'thrown' }), 'forbidden')
    const before = await stockOf(s, s.products.sugar, s.depot)
    expect(await s.gerant('close_lot', { p_org: s.org, p_lot: sugar.id, p_how: 'thrown' })).toMatchObject({ status: 'thrown', qty: 4 })
    expect(await stockOf(s, s.products.sugar, s.depot)).toBe(before - 4)
    const [loss] = await sql(db, `select reason, qty from hri.stock_losses where org_id = $1 order by created_at desc limit 1`, [s.org])
    expect(loss).toMatchObject({ reason: 'expiry', qty: '4.000' })
    const teaBefore = await stockOf(s, s.products.tea, s.depot)
    await s.gerant('close_lot', { p_org: s.org, p_lot: tea.id, p_how: 'sold' })
    expect(await stockOf(s, s.products.tea, s.depot)).toBe(teaBefore)
    expect((await s.gerant('close_lot', { p_org: s.org, p_lot: tea.id, p_how: 'thrown' })).repeated).toBe(true)
    expect((await s.gerant('list_lots', { p_org: s.org })).rows).toEqual([])
    await booksAgree(s)
  })
})

describe('cash paid to a supplier', () => {
  it('adds up the cash of the day and of the month, not cheques', async () => {
    const sup = await supplier('Grossiste Cash')
    await receive({ supplier_id: sup, lines: [{ product_id: s.products.sugar, qty: 1000, unit_cost: 9 }], payment: { amount: 3000, method: 'cash' } })
    await s.gerant('pay_supplier', { p_org: s.org, p_payment: { client_uuid: uuid(), supplier_id: sup, amount: 2500, method: 'cash' } })
    await s.gerant('pay_supplier', { p_org: s.org, p_payment: { client_uuid: uuid(), supplier_id: sup, amount: 1000, method: 'transfer' } })
    expect(await s.gerant('supplier_cash_paid', { p_org: s.org, p_supplier: sup })).toEqual({ day: 5500, month: 5500 })
    expect((await s.gerant('supplier_statement', { p_org: s.org, p_supplier: sup })).cash).toEqual({ day: 5500, month: 5500 })
    await refused(s.caissier('supplier_cash_paid', { p_org: s.org, p_supplier: sup }), 'forbidden')
    await supplierBooksAgree()
  })
})
