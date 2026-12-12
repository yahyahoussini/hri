// Selling: price levels, totals, stock, ticket numbers, credit limits,
// cancelling and returns.
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { balanceOf, booksAgree, freshDb, makeShop, refused, sale, sql, stockOf, uuid, type Rpc, type Shop } from './helpers'

let db: PGlite
beforeAll(async () => { db = await freshDb() })

async function approve(s: Shop, who: Rpc, permissions: string[]): Promise<string> {
  const r = await who('request_approval', { p_org: s.org, p_approver: s.gerantId, p_pin: '2222', p_permissions: permissions })
  expect(r.ok).toBe(true)
  return r.approval_id
}

describe('price levels (détail, demi-gros, gros)', () => {
  it("charges each customer their own level, worked out by the server", async () => {
    const s = await makeShop(db)
    const line = [{ product_id: s.products.sugar, qty: 1 }]
    const walkIn = await s.caissier('create_sale', sale(s, line, { payments: [{ method: 'cash', amount: 8 }] }))
    const detail = await s.caissier('create_sale', sale(s, line, { customer_id: s.customers.ahmed, payments: [{ method: 'cash', amount: 8 }] }))
    const demi = await s.caissier('create_sale', sale(s, line, { customer_id: s.customers.fatima, payments: [{ method: 'cash', amount: 7.5 }] }))
    const gros = await s.caissier('create_sale', sale(s, line, { customer_id: s.customers.omar, payments: [{ method: 'cash', amount: 7 }] }))
    expect([walkIn.total, detail.total, demi.total, gros.total]).toEqual([8, 8, 7.5, 7])
    expect([walkIn.price_level, demi.price_level, gros.price_level]).toEqual(['detail', 'demi_gros', 'gros'])
  })

  it('falls back to the level above when a level has no price', async () => {
    const s = await makeShop(db)
    // Oil only has a retail price; lentils have no "gros" price.
    const t = await s.caissier('create_sale', sale(s, [{ product_id: s.products.oil, qty: 1 }, { product_id: s.products.lentils, qty: 2 }],
      { customer_id: s.customers.omar, payments: [{ method: 'cash', amount: 100 }] }))
    expect(t.lines.map((l: any) => l.unit_price)).toEqual([18, 13])
    expect(t.total).toBe(44)
  })

  it('prices a pack by its own price, or by unit price × units', async () => {
    const s = await makeShop(db)
    const sack = [{ product_id: s.products.sugar, packaging_id: s.packs.sugarSack, qty: 2 }]
    const gros = await s.caissier('create_sale', sale(s, sack, { customer_id: s.customers.omar, payments: [{ method: 'cash', amount: 136 }] }))
    expect(gros.lines[0]).toMatchObject({ unit_price: 68, line_total: 136, unit_qty: 20, label: 'Sucre 1 kg · Sac ×10' })
    const demi = await s.caissier('create_sale', sale(s, sack, { customer_id: s.customers.fatima, payments: [{ method: 'cash', amount: 150 }] }))
    expect(demi.lines[0].unit_price).toBe(75)
    expect(await stockOf(s, s.products.sugar)).toBe(60)       // 100 − 2 sacks − 2 sacks
  })

  it('does not let the till choose its own price', async () => {
    const s = await makeShop(db)
    const cheap = () => sale(s, [{ product_id: s.products.tea, qty: 10, unit_price: 1 }], { payments: [{ method: 'cash', amount: 10 }] })
    const e = await refused(s.caissier('create_sale', cheap()), 'approval_required')
    expect(e.detail.permissions).toContain('sales.price_override')
    expect(await stockOf(s, s.products.tea)).toBe(40)          // nothing happened
    const byManager = await s.gerant('create_sale', sale(s, [{ product_id: s.products.tea, qty: 10, unit_price: 14.5 }], { payments: [{ method: 'cash', amount: 145 }] }))
    expect(byManager.lines[0]).toMatchObject({ list_price: 15, unit_price: 14.5 })
    const audit = await s.owner('list_audit', { p_org: s.org })
    expect(audit.some((a: any) => a.action === 'sale.exception' && a.data.ticket === byManager.ticket_code)).toBe(true)
  })

  it('refuses product prices entered in the wrong order', async () => {
    const s = await makeShop(db)
    await refused(s.gerant('upsert_product', { p_org: s.org, p_product: { name: 'Erreur', price_detail: 10, price_gros: 12 } }), 'price_levels_order')
    await refused(s.gerant('upsert_product', { p_org: s.org, p_product: { name: 'Erreur', price_detail: 10, price_demi_gros: 9, price_gros: 9.5 } }), 'price_levels_order')
    await refused(s.gerant('upsert_product', { p_org: s.org, p_product: { name: 'Doublon', price_detail: 10, barcodes: ['6111000000011'] } }), 'barcode_taken')
  })
})

describe('totals', () => {
  it('adds up lines, discounts, VAT inside the price, and change', async () => {
    const s = await makeShop(db)
    const t = await s.gerant('create_sale', sale(s,
      [{ product_id: s.products.sugar, qty: 3, discount: 1 }, { product_id: s.products.tea, qty: 2 }],
      { discount: 3, payments: [{ method: 'cash', amount: 100 }] }))
    expect(t).toMatchObject({ subtotal: 54, discount_total: 4, total: 50, paid_total: 50, change_given: 50, credit_amount: 0 })
    expect(t.lines.map((l: any) => l.net_total)).toEqual([21.7, 28.3])
    expect(t.vat_total).toBe(6.14)                               // 21.70 × 7/107 + 28.30 × 20/120
    expect(t.payments).toMatchObject([{ method: 'cash', amount: 50, cheque: null }])
  })

  it('spreads a ticket discount over the lines without losing a cent', async () => {
    const s = await makeShop(db)
    const three = [1, 2, 3].map(() => ({ product_id: s.products.sugar, qty: 1 }))
    const t = await s.gerant('create_sale', sale(s, three, { discount: 1, payments: [{ method: 'card', amount: 23 }] }))
    const nets = t.lines.map((l: any) => l.net_total)
    expect(nets).toEqual([7.66, 7.67, 7.67])
    expect(nets.reduce((x: number, y: number) => x + y, 0)).toBeCloseTo(23, 5)
  })

  it('gives change from cash only', async () => {
    const s = await makeShop(db)
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'card', amount: 20 }] })), 'overpaid_non_cash')
    const mixed = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 2 }],
      { payments: [{ method: 'card', amount: 20 }, { method: 'cash', amount: 20 }] }))
    expect(mixed).toMatchObject({ total: 30, paid_total: 30, change_given: 10 })
    expect(mixed.payments).toEqual(expect.arrayContaining([expect.objectContaining({ method: 'card', amount: 20, cheque: null }), expect.objectContaining({ method: 'cash', amount: 10, cheque: null })]))
  })

  it('keeps a cashier under the discount ceiling unless a manager approves', async () => {
    const s = await makeShop(db)                                   // ceiling: 5 %
    const small = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 10 }], { discount: 7.5, payments: [{ method: 'cash', amount: 142.5 }] }))
    expect(small.total).toBe(142.5)
    const big = () => sale(s, [{ product_id: s.products.tea, qty: 10 }], { discount: 20, payments: [{ method: 'cash', amount: 130 }] })
    const e = await refused(s.caissier('create_sale', big()), 'approval_required')
    expect(e.detail).toMatchObject({ permissions: ['sales.discount'], max_discount_pct: 5 })
    const payload = big()
    ;(payload.p_sale as any).approval_id = await approve(s, s.caissier, ['sales.discount'])
    const ok = await s.caissier('create_sale', payload)
    expect(ok).toMatchObject({ total: 130, approved_by_name: 'Salma' })
    // The owner can move the ceiling.
    await s.owner('update_org_settings', { p_org: s.org, p_settings: { cashier_max_discount_pct: 15 } })
    await s.caissier('create_sale', big())
  })

  it('refuses nonsense', async () => {
    const s = await makeShop(db)
    await refused(s.caissier('create_sale', sale(s, [])), 'empty_sale')
    await refused(s.caissier('create_sale', sale(s, [{ product_id: uuid(), qty: 1 }])), 'product_not_found')
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 0 }])), 'bad_quantity')
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: -2 }])), 'bad_quantity')
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1.5 }])), 'bad_quantity')              // not sold by weight
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, packaging_id: s.packs.sugarSack, qty: 0.5 }])), 'bad_quantity')
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1, discount: 16 }])), 'bad_discount')
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { discount: 16 })), 'bad_discount')
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'bitcoin', amount: 15 }] })), 'bad_payment')
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'cheque', amount: 15 }] })), 'cheque_details_required')
    const loose = await s.caissier('create_sale', sale(s, [{ product_id: s.products.lentils, qty: 0.75 }], { payments: [{ method: 'cash', amount: 10.5 }] }))
    expect(loose.total).toBe(10.5)                                                                                             // sold by weight: fine
  })
})

describe('stock and ticket numbers', () => {
  it('takes stock out with every sale, in base units', async () => {
    const s = await makeShop(db)
    await s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 3 }, { product_id: s.products.sugar, packaging_id: s.packs.sugarSack, qty: 1 }, { product_id: s.products.lentils, qty: 1.25 }],
      { payments: [{ method: 'cash', amount: 200 }] }))
    expect(await stockOf(s, s.products.sugar)).toBe(87)
    expect(await stockOf(s, s.products.lentils)).toBe(48.75)
    await booksAgree(s)
  })

  it('lets stock go below zero by default, and refuses when the owner asks for strict stock', async () => {
    const s = await makeShop(db)                                    // oil: 5 in stock
    const six = () => sale(s, [{ product_id: s.products.tea, qty: 1 }, { product_id: s.products.oil, qty: 6 }], { payments: [{ method: 'cash', amount: 200 }] })
    const first = await s.caissier('create_sale', six())
    expect(await stockOf(s, s.products.oil)).toBe(-1)
    await s.owner('update_org_settings', { p_org: s.org, p_settings: { allow_negative_stock: false } })
    await s.gerant('adjust_stock', { p_org: s.org, p_warehouse: s.warehouse, p_product: s.products.oil, p_new_qty: 5, p_note: 'Comptage' })
    const teaBefore = await stockOf(s, s.products.tea)
    const e = await refused(s.caissier('create_sale', six()), 'insufficient_stock')
    expect(e.detail).toMatchObject({ product: 'Huile 1 L', available: 5 })
    // The refused sale left no trace: no stock moved, no ticket number used.
    expect(await stockOf(s, s.products.oil)).toBe(5)
    expect(await stockOf(s, s.products.tea)).toBe(teaBefore)
    const next = await s.caissier('create_sale', sale(s, [{ product_id: s.products.oil, qty: 5 }], { payments: [{ method: 'cash', amount: 90 }] }))
    expect(next.ticket_no).toBe(first.ticket_no + 1)
    expect(next.ticket_code).toBe('C1-000002')
  })

  it('saves a sale once even if the till sends it twice', async () => {
    const s = await makeShop(db)
    const payload = sale(s, [{ product_id: s.products.tea, qty: 2 }], { customer_id: s.customers.ahmed })
    const first = await s.caissier('create_sale', payload)
    const second = await s.caissier('create_sale', payload)
    expect(second.id).toBe(first.id)
    expect(second.duplicate).toBe(true)
    expect(await stockOf(s, s.products.tea)).toBe(38)
    expect(await balanceOf(s, s.customers.ahmed)).toBe(30)
    const [{ n }] = await sql(db, 'select count(*)::int as n from hri.sales where org_id = $1', [s.org])
    expect(n).toBe(1)
  })

  it('needs an open till', async () => {
    const s = await makeShop(db, { openTill: false })
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'cash', amount: 15 }] })), 'no_open_session')
  })
})

describe('selling on credit', () => {
  it('needs a known customer', async () => {
    const s = await makeShop(db)
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }])), 'customer_required_for_credit')
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'cash', amount: 5 }] })), 'customer_required_for_credit')
  })

  it('puts the unpaid part on the customer, inside their limit', async () => {
    const s = await makeShop(db)
    const t = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 10 }], { customer_id: s.customers.ahmed, payments: [{ method: 'cash', amount: 50 }] }))
    expect(t).toMatchObject({ total: 150, paid_total: 50, credit_amount: 100, due_remaining: 100 })
    expect(t.customer.balance).toBe(100)
    expect(await balanceOf(s, s.customers.ahmed)).toBe(100)
    await booksAgree(s)
  })

  it('stops at the credit limit unless a manager approves', async () => {
    const s = await makeShop(db)                                     // Ahmed: limit 500
    await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 10 }], { customer_id: s.customers.ahmed }))       // 150
    const more = () => sale(s, [{ product_id: s.products.tea, qty: 30 }], { customer_id: s.customers.ahmed })                     // +450 = 600
    const e = await refused(s.caissier('create_sale', more()), 'approval_required')
    expect(e.detail).toMatchObject({ permissions: ['sales.credit_over_limit'], credit_limit: 500, balance: 150, credit: 450 })
    expect(await balanceOf(s, s.customers.ahmed)).toBe(150)
    // Exactly at the limit is fine.
    await s.caissier('create_sale', sale(s, [{ product_id: s.products.lentils, qty: 25 }], { customer_id: s.customers.ahmed }))   // +350 = 500
    expect(await balanceOf(s, s.customers.ahmed)).toBe(500)
    // A manager at the till can go over on their own authority.
    const over = await s.gerant('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { customer_id: s.customers.ahmed }))
    expect(over.credit_amount).toBe(15)
    await booksAgree(s)
  })

  it('a customer added by a cashier has no credit until a manager sets a limit', async () => {
    const s = await makeShop(db)
    const { id } = await s.caissier('upsert_customer', { p_org: s.org, p_customer: { name: 'Client de passage' } })
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { customer_id: id })), 'approval_required')
    await s.gerant('upsert_customer', { p_org: s.org, p_customer: { id, name: 'Client de passage', credit_limit: 100, price_level: 'demi_gros' } })
    const t = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { customer_id: id }))
    expect(t).toMatchObject({ total: 14, credit_amount: 14 })
  })

  it('records a cheque with its bank, number and date', async () => {
    const s = await makeShop(db)
    const t = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 10 }],
      { customer_id: s.customers.omar, payments: [{ method: 'cheque', amount: 135, cheque: { bank: 'Attijariwafa', number: 'CHQ-0042', due_date: '2027-01-15' } }] }))
    expect(t.payments[0].cheque).toMatchObject({ bank: 'Attijariwafa', number: 'CHQ-0042', due_date: '2027-01-15', status: 'holding' })
    const cheques = await s.gerant('list_cheques', { p_org: s.org })
    expect(cheques).toHaveLength(1)
    expect(cheques[0]).toMatchObject({ amount: 135, customer_name: 'Omar (gros)' })
  })
})

describe('cancelling a ticket', () => {
  it('undoes stock, debt and cash, with a reason and a manager', async () => {
    const s = await makeShop(db)
    const t = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 4 }], { customer_id: s.customers.ahmed, payments: [{ method: 'cash', amount: 20 }] }))
    expect(await stockOf(s, s.products.tea)).toBe(36)
    await refused(s.caissier('void_sale', { p_org: s.org, p_sale_id: t.id, p_reason: '' }), 'reason_required')
    const e = await refused(s.caissier('void_sale', { p_org: s.org, p_sale_id: t.id, p_reason: 'Erreur de saisie' }), 'approval_required')
    expect(e.detail.permissions).toEqual(['sales.void'])
    const voided = await s.caissier('void_sale', { p_org: s.org, p_sale_id: t.id, p_reason: 'Erreur de saisie', p_approval_id: await approve(s, s.caissier, ['sales.void']) })
    expect(voided).toMatchObject({ status: 'voided', due_remaining: 0, void_reason: 'Erreur de saisie' })
    expect(await stockOf(s, s.products.tea)).toBe(40)
    expect(await balanceOf(s, s.customers.ahmed)).toBe(0)
    const report = await s.gerant('cash_session_summary', { p_org: s.org, p_session: t.cash_session_id })
    expect(report).toMatchObject({ expected_cash: 200, tickets: 0, voided: 1, sales_total: 0 })
    await refused(s.gerant('void_sale', { p_org: s.org, p_sale_id: t.id, p_reason: 'Encore' }), 'sale_already_voided')
    await booksAgree(s)
  })

  it('is no longer possible once the till is closed or a payment was placed on the ticket', async () => {
    const s = await makeShop(db)
    const paid = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 4 }], { customer_id: s.customers.ahmed }))
    await s.caissier('record_customer_payment', { p_org: s.org, p_payment: { client_uuid: uuid(), customer_id: s.customers.ahmed, amount: 10, method: 'cash', register_id: s.register } })
    await refused(s.gerant('void_sale', { p_org: s.org, p_sale_id: paid.id, p_reason: 'Trop tard' }), 'sale_has_payments')
    const cash = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'cash', amount: 15 }] }))
    await s.caissier('close_cash_session', { p_org: s.org, p_session: cash.cash_session_id, p_counted_cash: 225 })
    await refused(s.gerant('void_sale', { p_org: s.org, p_sale_id: cash.id, p_reason: 'Trop tard' }), 'void_window_closed')
  })
})

describe('returns', () => {
  it('gives back the right value, restocks, and clears the debt on that ticket first', async () => {
    const s = await makeShop(db)
    // 23 DH ticket (3 sugars, 1 DH off), 10 paid in cash, 13 on Ahmed's account
    const three = [1, 2, 3].map(() => ({ product_id: s.products.sugar, qty: 1 }))
    const t = await s.gerant('create_sale', sale(s, three, { discount: 1, customer_id: s.customers.ahmed, payments: [{ method: 'cash', amount: 10 }] }))
    expect(t.lines.map((l: any) => l.net_total)).toEqual([7.66, 7.67, 7.67])
    const ret = (lines: any[], extra: Record<string, unknown> = {}) =>
      ({ p_org: s.org, p_return: { client_uuid: uuid(), sale_id: t.id, register_id: s.register, lines, refund: 'cash', ...extra } })

    const r1 = await s.gerant('create_sale_return', ret([{ sale_line_id: t.lines[1].id, qty: 1 }]))
    expect(r1).toMatchObject({ total: 7.67, debt_reduced: 7.67, cash_refunded: 0 })           // comes off the unpaid part first
    expect(await balanceOf(s, s.customers.ahmed)).toBe(5.33)
    expect(await stockOf(s, s.products.sugar)).toBe(98)

    const r2 = await s.gerant('create_sale_return', ret([{ sale_line_id: t.lines[0].id, qty: 1 }, { sale_line_id: t.lines[2].id, qty: 1, restock: false }]))
    expect(r2).toMatchObject({ total: 15.33, debt_reduced: 5.33, cash_refunded: 10 })          // debt cleared, the rest back in cash
    expect(await balanceOf(s, s.customers.ahmed)).toBe(0)
    expect(await stockOf(s, s.products.sugar)).toBe(99)                                         // the damaged one did not go back on the shelf

    await refused(s.gerant('create_sale_return', ret([{ sale_line_id: t.lines[0].id, qty: 1 }])), 'bad_quantity')    // nothing left to return
    const report = await s.gerant('cash_session_summary', { p_org: s.org, p_session: t.cash_session_id })
    expect(report).toMatchObject({ expected_cash: 200, returns_total: 23, cash_refunds: 10 })
    await booksAgree(s)
  })

  it('can take the value off the customer\'s other debts instead of handing cash back', async () => {
    const s = await makeShop(db)
    const old = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 4 }], { customer_id: s.customers.fatima }))                                      // owes 56
    const paid = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 2 }], { customer_id: s.customers.fatima, payments: [{ method: 'cash', amount: 28 }] }))   // paid in full
    const r = await s.gerant('create_sale_return', { p_org: s.org, p_return: { client_uuid: uuid(), sale_id: paid.id, register_id: s.register, lines: [{ sale_line_id: paid.lines[0].id, qty: 2 }], refund: 'account' } })
    expect(r).toMatchObject({ total: 28, debt_reduced: 28, cash_refunded: 0 })
    expect(await balanceOf(s, s.customers.fatima)).toBe(28)
    const st = await s.gerant('customer_statement', { p_org: s.org, p_customer: s.customers.fatima })
    expect(st.open_sales).toEqual([expect.objectContaining({ id: old.id, due_remaining: 28 })])
    // More than the customer owes cannot go "on account".
    const big = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 5 }], { customer_id: s.customers.fatima, payments: [{ method: 'cash', amount: 70 }] }))
    const e = await refused(s.gerant('create_sale_return', { p_org: s.org, p_return: { client_uuid: uuid(), sale_id: big.id, register_id: s.register, lines: [{ sale_line_id: big.lines[0].id, qty: 5 }], refund: 'account' } }), 'refund_exceeds_debt')
    expect(e.detail).toMatchObject({ on_account: 28, cash_needed: 42 })
    await booksAgree(s)
  })
})
