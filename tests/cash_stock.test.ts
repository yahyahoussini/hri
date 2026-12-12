// The till's day (opening, blind count, closing with a Z number), stock rooms,
// deliveries with average cost, and the dashboard figures.
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { booksAgree, freshDb, makeShop, refused, sale, sql, stockOf, uuid } from './helpers'

let db: PGlite
beforeAll(async () => { db = await freshDb() })

describe('the till session', () => {
  it('opens once per till, and the cashier counts without seeing the expected amount', async () => {
    const s = await makeShop(db)                                         // opened by the caissier with a 200 DH float
    await refused(s.gerant('open_cash_session', { p_org: s.org, p_register: s.register, p_opening_float: 0 }), 'session_already_open')
    const ctx = await s.caissier('my_context')
    const sessionId = ctx.memberships[0].registers[0].open_session.id

    const t = await s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 2 }], { payments: [{ method: 'cash', amount: 20 }] }))   // +16, 4 back
    await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 2 }], { payments: [{ method: 'card', amount: 30 }] }))               // card: not in the drawer
    await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 4 }], { customer_id: s.customers.ahmed }))                          // credit 60
    await s.caissier('record_customer_payment', { p_org: s.org, p_payment: { client_uuid: uuid(), customer_id: s.customers.ahmed, amount: 50, method: 'cash', register_id: s.register } })
    // Taking cash out of the drawer needs a manager.
    const e = await refused(s.caissier('cash_in_out', { p_org: s.org, p_session: sessionId, p_kind: 'cash_out', p_amount: 30, p_note: 'Dépôt banque' }), 'approval_required')
    expect(e.detail.permissions).toEqual(['cash.manage'])
    await s.gerant('cash_in_out', { p_org: s.org, p_session: sessionId, p_kind: 'cash_out', p_amount: 30, p_note: 'Dépôt banque' })
    await s.gerant('record_expense', { p_org: s.org, p_expense: { category: 'Transport', amount: 20, session_id: sessionId } })

    const mine = await s.caissier('cash_session_summary', { p_org: s.org, p_session: sessionId })
    expect(mine).not.toHaveProperty('expected_cash')                     // blind count
    expect(mine).toMatchObject({ tickets: 3, sales_total: 106, credit_given: 60 })
    const boss = await s.gerant('cash_session_summary', { p_org: s.org, p_session: sessionId })
    expect(boss.expected_cash).toBe(216)                                 // 200 + 16 + 50 − 30 − 20

    const z = await s.caissier('close_cash_session', { p_org: s.org, p_session: sessionId, p_counted_cash: 210, p_note: 'Fin de journée' })
    expect(z).toMatchObject({
      status: 'closed', z_no: 1, opening_float: 200, tickets: 3, sales_total: 106,
      sales_by_method: { cash: 16, card: 30 }, credit_given: 60, debt_payments: 50,
      cash_out: 30, expenses: 20, expected_cash: 216, counted_cash: 210, difference: -6,
    })
    // The gap is in the log for the owner.
    const audit = await s.owner('list_audit', { p_org: s.org })
    expect(audit.find((a: any) => a.action === 'cash.difference').data).toMatchObject({ expected: 216, counted: 210, difference: -6 })

    // A closed session is frozen.
    await refused(s.caissier('close_cash_session', { p_org: s.org, p_session: sessionId, p_counted_cash: 216 }), 'session_already_closed')
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'cash', amount: 15 }] })), 'no_open_session')
    await refused(s.gerant('void_sale', { p_org: s.org, p_sale_id: t.id, p_reason: 'Trop tard' }), 'void_window_closed')

    // The next day: a new session, the next Z number, ticket numbers carry on.
    const next = await s.gerant('open_cash_session', { p_org: s.org, p_register: s.register, p_opening_float: 100 })
    const t4 = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'cash', amount: 15 }] }))
    expect(t4.ticket_code).toBe('C1-000004')
    // A cashier cannot look into or close a session opened by someone else; a manager can.
    await refused(s.caissier('cash_session_summary', { p_org: s.org, p_session: next.session_id }), 'forbidden')
    await refused(s.caissier('close_cash_session', { p_org: s.org, p_session: next.session_id, p_counted_cash: 115 }), 'forbidden')
    const z2 = await s.owner('close_cash_session', { p_org: s.org, p_session: next.session_id, p_counted_cash: 115 })
    expect(z2).toMatchObject({ z_no: 2, difference: 0 })
    expect(await s.gerant('list_cash_sessions', { p_org: s.org })).toHaveLength(2)
  })
})

describe('stock rooms', () => {
  it('moves stock between the shop and the depot, never more than there is', async () => {
    const s = await makeShop(db)
    await s.gerant('transfer_stock', { p_org: s.org, p_transfer: { from_warehouse_id: s.warehouse, to_warehouse_id: s.depot, lines: [{ product_id: s.products.sugar, qty: 30 }] } })
    expect([await stockOf(s, s.products.sugar), await stockOf(s, s.products.sugar, s.depot)]).toEqual([70, 30])
    const e = await refused(s.gerant('transfer_stock', { p_org: s.org, p_transfer: { from_warehouse_id: s.depot, to_warehouse_id: s.warehouse, lines: [{ product_id: s.products.tea, qty: 1 }, { product_id: s.products.sugar, qty: 500 }] } }), 'insufficient_stock')
    expect(e.detail).toMatchObject({ product: 'Thé vert 200 g', available: 0 })
    expect([await stockOf(s, s.products.sugar), await stockOf(s, s.products.sugar, s.depot)]).toEqual([70, 30])
    await refused(s.gerant('transfer_stock', { p_org: s.org, p_transfer: { from_warehouse_id: s.depot, to_warehouse_id: s.depot, lines: [{ product_id: s.products.sugar, qty: 1 }] } }), 'bad_value')
    // The till sells from its own stock room only.
    const catalog = await s.caissier('pos_catalog', { p_org: s.org, p_register: s.register })
    expect(catalog.products.find((p: any) => p.id === s.products.sugar).stock).toBe(70)
    const overview = await s.gerant('stock_overview', { p_org: s.org })
    expect(overview.products.find((p: any) => p.id === s.products.sugar)).toMatchObject({ stock_total: 100, stock: { [s.warehouse]: 70, [s.depot]: 30 }, level: 'ok', stock_value: 600 })
    await booksAgree(s)
  })

  it('corrects a quantity with a reason, and a count sets several at once', async () => {
    const s = await makeShop(db)
    await refused(s.gerant('adjust_stock', { p_org: s.org, p_warehouse: s.warehouse, p_product: s.products.tea, p_new_qty: 38, p_note: '' }), 'reason_required')
    const adj = await s.gerant('adjust_stock', { p_org: s.org, p_warehouse: s.warehouse, p_product: s.products.tea, p_new_qty: 38, p_note: 'Casse' })
    expect(adj).toEqual({ qty: 38, delta: -2 })
    const count = await s.gerant('apply_inventory_count', { p_org: s.org, p_count: { warehouse_id: s.warehouse, note: 'Inventaire décembre',
      lines: [{ product_id: s.products.sugar, counted_qty: 97 }, { product_id: s.products.tea, counted_qty: 38 }, { product_id: s.products.lentils, counted_qty: 51.5 }] } })
    expect(count).toMatchObject({ lines: 3, gaps: 2 })
    expect([await stockOf(s, s.products.sugar), await stockOf(s, s.products.tea), await stockOf(s, s.products.lentils)]).toEqual([97, 38, 51.5])
    const moves = await s.gerant('list_stock_movements', { p_org: s.org, p_product: s.products.sugar })
    expect(moves.map((m: any) => [m.kind, m.qty_delta])).toEqual([['inventory', -3], ['opening', 100]])
    await booksAgree(s)
  })
})

describe('deliveries from suppliers', () => {
  it('add stock, refresh the average cost, and keep what is owed to the supplier', async () => {
    const s = await makeShop(db)
    const sup = await s.gerant('upsert_supplier', { p_org: s.org, p_supplier: { name: 'Cosumar Distribution', phone: '0522000001' } })
    const payload = { p_org: s.org, p_purchase: { client_uuid: uuid(), supplier_id: sup.id, warehouse_id: s.depot, ref_no: 'BL-2041',
      lines: [{ product_id: s.products.sugar, qty: 100, unit_cost: 7 }, { product_id: s.products.tea, qty: 60, unit_cost: 10 }], paid: 300 } }
    const p = await s.gerant('receive_purchase', payload)
    expect(p).toMatchObject({ total: 1300, paid: 300, lines: 2 })
    expect((await s.gerant('receive_purchase', payload)).duplicate).toBe(true)
    expect(await stockOf(s, s.products.sugar, s.depot)).toBe(100)
    const products = await s.gerant('list_products', { p_org: s.org })
    expect(products.find((x: any) => x.id === s.products.sugar).cost_price).toBe(6.5)     // (100 × 6 + 100 × 7) / 200
    expect(products.find((x: any) => x.id === s.products.tea).cost_price).toBe(10.4)      // (40 × 11 + 60 × 10) / 100
    const [supplier] = await s.gerant('list_suppliers', { p_org: s.org })
    expect(supplier.balance).toBe(1000)
    await s.gerant('record_supplier_payment', { p_org: s.org, p_supplier: sup.id, p_amount: 400, p_note: 'Virement' })
    expect((await s.gerant('list_suppliers', { p_org: s.org }))[0].balance).toBe(600)
    await refused(s.gerant('record_supplier_payment', { p_org: s.org, p_supplier: sup.id, p_amount: 601 }), 'payment_exceeds_balance')
    // Buying on account needs a supplier.
    await refused(s.gerant('receive_purchase', { p_org: s.org, p_purchase: { client_uuid: uuid(), warehouse_id: s.depot, lines: [{ product_id: s.products.sugar, qty: 1, unit_cost: 7 }] } }), 'supplier_required')
    // Paying the driver from the till takes cash out of the drawer.
    await s.gerant('receive_purchase', { p_org: s.org, p_purchase: { client_uuid: uuid(), warehouse_id: s.warehouse, lines: [{ product_id: s.products.oil, qty: 10, unit_cost: 15 }], paid: 150, pay_from_register_id: s.register } })
    const ctx = await s.gerant('my_context')
    const report = await s.gerant('cash_session_summary', { p_org: s.org, p_session: ctx.memberships[0].registers[0].open_session.id })
    expect(report).toMatchObject({ expected_cash: 50, cash_out: 150 })
    await booksAgree(s)
  })

  it('keeps the profit of a sale at the cost of that day', async () => {
    const s = await makeShop(db)
    await s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 10 }], { payments: [{ method: 'cash', amount: 80 }] }))     // cost 6 → profit 20
    await s.gerant('receive_purchase', { p_org: s.org, p_purchase: { client_uuid: uuid(), warehouse_id: s.warehouse, lines: [{ product_id: s.products.sugar, qty: 90, unit_cost: 7 }], paid: 630 } })
    const d = await s.owner('dashboard_summary', { p_org: s.org })
    expect(d.today_profit).toBe(20)
    const [line] = await sql(db, 'select unit_cost from hri.sale_lines where org_id = $1', [s.org])
    expect(Number(line.unit_cost)).toBe(6)
  })
})

describe('the dashboard', () => {
  it('adds the day up', async () => {
    const s = await makeShop(db)
    await s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 5 }], { payments: [{ method: 'cash', amount: 40 }] }))                       // 40
    await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 10 }], { customer_id: s.customers.omar, payments: [{ method: 'card', amount: 35 }] }))   // 135, 100 on credit
    await s.gerant('create_sale', sale(s, [{ product_id: s.products.oil, qty: 5 }], { payments: [{ method: 'cash', amount: 90 }] }))                           // 90, oil now out
    const voided = await s.gerant('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'cash', amount: 15 }] }))
    await s.gerant('void_sale', { p_org: s.org, p_sale_id: voided.id, p_reason: 'Erreur' })
    await s.caissier('record_customer_payment', { p_org: s.org, p_payment: { client_uuid: uuid(), customer_id: s.customers.omar, amount: 40, method: 'cash', register_id: s.register } })

    const d = await s.owner('dashboard_summary', { p_org: s.org })
    expect(d.today).toMatchObject({ sales_total: 265, tickets: 3, avg_basket: 88.33, credit_given: 100, discounts: 0 })
    expect(d.today_debt_collected).toBe(40)
    expect(d.today_by_method).toEqual({ cash: 130, card: 35 })
    expect(d.today_profit).toBe(10 + 25 + 15)                             // sugar 5×(8−6), tea 10×(13.5−11), oil 5×(18−15)
    expect(d.days).toHaveLength(7)
    expect(d.days[6]).toMatchObject({ total: 265, tickets: 3 })
    expect(d.top_products[0]).toMatchObject({ name: 'Thé vert 200 g', qty: 10, total: 135 })
    expect(d.by_cashier).toEqual(expect.arrayContaining([{ name: 'Youssef', tickets: 2, total: 175 }, { name: 'Salma', tickets: 1, total: 90 }]))
    expect(d.debts).toMatchObject({ total: 60, customers: 1, over_limit: 0 })
    expect(d.debts.top[0]).toMatchObject({ name: 'Omar (gros)', balance: 60 })
    expect(d.stock).toMatchObject({ out: 1, low: 0 })
    expect(d.stock.alerts[0]).toMatchObject({ name: 'Huile 1 L', total: 0 })
    expect(d.open_sessions).toHaveLength(1)
  })
})
