// The till's extras, as the database keeps them: tickets on hold, the slip reference of a card
// payment, invoices numbered without a gap, the seller's legal identifiers, the drawer's journal
// line, the tickets' search — and who among the three roles may do what.
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { freshDb, makeShop, refused, sale, sql, stockOf, uuid, type Shop } from './helpers'

let db: PGlite
let s: Shop

beforeAll(async () => {
  db = await freshDb()
  s = await makeShop(db)
}, 120_000)

const held = (extra: Record<string, unknown> = {}) => ({
  p_org: s.org,
  p_ticket: { client_uuid: uuid(), register_id: s.register, lines: [{ product_id: s.products.sugar, qty: 3 }, { product_id: s.products.tea, qty: 1, unit_price: 14 }], total: 39, ...extra },
})

describe('tickets on hold', () => {
  it('puts a ticket aside, lists it, and hands it back once', async () => {
    const stock = await stockOf(s, s.products.sugar)
    const [{ cash }] = await sql(db, 'select count(*)::int as cash from hri.cash_movements where org_id = $1', [s.org])
    const a = await s.caissier('hold_ticket', held({ label: '  Si Driss  ', customer_id: s.customers.fatima, discount: 2 }))
    expect(a.label).toBe('Si Driss')
    const list = await s.caissier('list_held_tickets', { p_org: s.org, p_register: s.register })
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ id: a.id, label: 'Si Driss', customer_name: 'Fatima (demi-gros)', line_count: 2, total: 39, created_by_name: 'Youssef' })
    // Nothing moved: no stock, no cash, no ticket number used.
    expect(await stockOf(s, s.products.sugar)).toBe(stock)
    expect((await sql(db, 'select count(*)::int as cash from hri.cash_movements where org_id = $1', [s.org]))[0].cash).toBe(cash)
    expect((await sql(db, 'select next_ticket_no from hri.registers where id = $1', [s.register]))[0].next_ticket_no).toBe(1)

    // Another person on the same till takes it back; it leaves the list in the same step.
    const back = await s.gerant('take_held_ticket', { p_org: s.org, p_id: a.id })
    expect(back).toMatchObject({ label: 'Si Driss', discount: 2, customer: { id: s.customers.fatima, price_level: 'demi_gros' } })
    expect(back.lines).toEqual([
      { product_id: s.products.sugar, packaging_id: null, qty: 3, unit_price: null },
      { product_id: s.products.tea, packaging_id: null, qty: 1, unit_price: 14 },
    ])
    expect(await s.caissier('list_held_tickets', { p_org: s.org, p_register: s.register })).toEqual([])
    await refused(s.caissier('take_held_ticket', { p_org: s.org, p_id: a.id }), 'held_not_found')
  })

  it('saves a ticket once when the button is pressed twice, and names it by itself', async () => {
    const payload = held()
    const a = await s.caissier('hold_ticket', payload)
    const b = await s.caissier('hold_ticket', payload)
    expect(b).toMatchObject({ id: a.id, duplicate: true })
    expect(a.label).toMatch(/^\d\d:\d\d$/)                           // no name given, no customer: the hour
    const c = await s.caissier('hold_ticket', held({ customer_id: s.customers.omar }))
    expect(c.label).toBe('Omar (gros)')
    expect(await s.caissier('list_held_tickets', { p_org: s.org, p_register: s.register })).toHaveLength(2)
    // Deleting leaves a line in the journal.
    await s.caissier('delete_held_ticket', { p_org: s.org, p_id: a.id })
    await s.caissier('delete_held_ticket', { p_org: s.org, p_id: c.id })
    await refused(s.caissier('delete_held_ticket', { p_org: s.org, p_id: c.id }), 'held_not_found')
    const log = await sql(db, `select data from hri.audit_log where org_id = $1 and action = 'held.deleted' order by id`, [s.org])
    expect(log).toHaveLength(2)
    expect(log[1].data).toMatchObject({ label: 'Omar (gros)', lines: 2, total: 39 })
  })

  it('refuses a ticket that makes no sense, and a stranger', async () => {
    await refused(s.caissier('hold_ticket', held({ lines: [] })), 'empty_sale')
    await refused(s.caissier('hold_ticket', held({ lines: [{ product_id: s.products.sugar, qty: 0 }] })), 'bad_quantity')
    await refused(s.caissier('hold_ticket', held({ lines: [{ product_id: uuid(), qty: 1 }] })), 'product_not_found')
    await refused(s.caissier('hold_ticket', held({ lines: [{ product_id: s.products.tea, packaging_id: s.packs.sugarSack, qty: 1 }] })), 'packaging_not_found')
    await refused(s.caissier('hold_ticket', held({ register_id: uuid() })), 'register_not_found')
    await refused(s.caissier('hold_ticket', held({ client_uuid: null })), 'client_uuid_required')
    const other = await makeShop(db)
    await refused(other.owner('list_held_tickets', { p_org: s.org, p_register: s.register }), 'not_a_member')
    const mine = await s.caissier('hold_ticket', held())
    await refused(other.owner('take_held_ticket', { p_org: other.org, p_id: mine.id }), 'held_not_found')
    await s.caissier('delete_held_ticket', { p_org: s.org, p_id: mine.id })
  })

  it('keeps at most thirty tickets waiting on one till', async () => {
    const ids: string[] = []
    for (let n = 0; n < 30; n++) ids.push((await s.caissier('hold_ticket', held({ label: `T${n}` }))).id)
    const e = await refused(s.caissier('hold_ticket', held()), 'too_many_held')
    expect(e.detail).toMatchObject({ max: 30 })
    const list = await s.caissier('list_held_tickets', { p_org: s.org, p_register: s.register })
    expect(list.map((x: any) => x.label)).toEqual(ids.map((_, n) => `T${n}`))   // oldest first
    for (const id of ids) await s.caissier('take_held_ticket', { p_org: s.org, p_id: id })
  })
})

describe('the slip reference of a payment', () => {
  it('is kept on card and transfer payments, and nowhere else', async () => {
    const t = await s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 5 }], {
      payments: [{ method: 'card', amount: 20, reference: '  AUT 004512  ' }, { method: 'transfer', amount: 10, reference: 'VIR-88' }, { method: 'cash', amount: 10, reference: 'x' }],
    }))
    expect(t.total).toBe(40)
    const by = Object.fromEntries(t.payments.map((p: any) => [p.method, p]))
    expect(by.card).toMatchObject({ amount: 20, reference: 'AUT 004512' })
    expect(by.transfer).toMatchObject({ amount: 10, reference: 'VIR-88' })
    expect(by.cash.reference).toBeNull()
    // The ticket read again later says the same.
    const again = await s.caissier('get_sale', { p_org: s.org, p_sale_id: t.id })
    expect(again.payments.find((p: any) => p.method === 'card').reference).toBe('AUT 004512')
    // A card payment without a reference is still a sale: the shop decides on its own computer whether to ask for it.
    const plain = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'card', amount: 15 }] }))
    expect(plain.payments[0]).toMatchObject({ method: 'card', reference: null })
    // Card money never enters the drawer.
    const [{ cash }] = await sql(db, `select coalesce(sum(amount), 0)::float as cash from hri.cash_movements where ref_id = $1`, [plain.id])
    expect(cash).toBe(0)
  })

  it('gives the printers the shop’s address and footer line with the ticket', async () => {
    await s.owner('update_org_settings', { p_org: s.org, p_settings: { address: '12 rue du Marché', ticket_footer: 'Merci et à bientôt', ice: '001234567000089', phone: '0522 11 22 33' } })
    const t = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 2 }], { customer_id: s.customers.ahmed, payments: [{ method: 'cash', amount: 30 }] }))
    expect(t.org).toMatchObject({ address: '12 rue du Marché', ticket_footer: 'Merci et à bientôt', ice: '001234567000089', phone: '0522 11 22 33' })
    expect(t.customer).toMatchObject({ name: 'Ahmed (détail)', address: null, ice: null })
    expect(t.invoice).toBeNull()
  })
})

describe('invoices', () => {
  let year: number
  let first: any

  it('keeps the seller’s legal identifiers for the owner alone', async () => {
    expect(await s.owner('get_shop_identity', { p_org: s.org })).toMatchObject({ tax_id: null, rc: null, patente: null, cnss: null })
    await s.owner('set_shop_identity', { p_org: s.org, p_identity: { legal_name: 'Hri Test SARL', tax_id: ' 40123456 ', rc: '512345', patente: '35512345', cnss: '1234567' } })
    await s.owner('set_shop_identity', { p_org: s.org, p_identity: { invoice_note: 'Paiement à réception.' } })       // a key left out keeps its value
    expect(await s.owner('get_shop_identity', { p_org: s.org })).toMatchObject({
      legal_name: 'Hri Test SARL', tax_id: '40123456', rc: '512345', patente: '35512345', cnss: '1234567', invoice_note: 'Paiement à réception.' })
    await refused(s.gerant('get_shop_identity', { p_org: s.org }), 'forbidden')
    await refused(s.gerant('set_shop_identity', { p_org: s.org, p_identity: { rc: '1' } }), 'forbidden')
    await refused(s.caissier('set_shop_identity', { p_org: s.org, p_identity: { rc: '1' } }), 'forbidden')
    const e = await refused(s.owner('set_shop_identity', { p_org: s.org, p_identity: { rc: 'x'.repeat(81) } }), 'bad_value')
    expect(e.detail).toMatchObject({ field: 'rc' })
    const [log] = await sql(db, `select count(*)::int as n from hri.audit_log where org_id = $1 and action = 'org.identity_changed'`, [s.org])
    expect(log.n).toBe(2)
  })

  it('numbers an invoice FA-year-0001, with the totals without tax, the VAT by rate and the total with tax', async () => {
    // 10 sugar at 7.5 (VAT 7 %) + 4 tea at 14 (VAT 20 %) for a demi-gros customer, 6 DH off the whole ticket.
    const t = await s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 10 }, { product_id: s.products.tea, qty: 4 }], {
      customer_id: s.customers.fatima, discount: 6, approval_id: null, payments: [{ method: 'card', amount: 125, reference: 'AUT 771' }],
    }))
    expect(t.total).toBe(125)
    first = await s.caissier('issue_invoice', { p_org: s.org, p_sale_id: t.id, p_customer: { address: '4 derb Lihoudi, Casablanca', ice: '002222222000011' } })
    year = Number((await sql(db, `select extract(year from now() at time zone 'Africa/Casablanca')::int as y`))[0].y)
    expect(first.number).toBe(`FA-${year}-0001`)
    expect(first).toMatchObject({ year, seq: 1, ticket_code: t.ticket_code, sale_id: t.id, sale_status: 'completed', issued_by_name: 'Youssef' })
    expect(first.seller).toMatchObject({ name: 'Hri Test SARL', ice: '001234567000089', tax_id: '40123456', rc: '512345', patente: '35512345', cnss: '1234567',
      address: '12 rue du Marché', city: 'Casablanca', invoice_note: 'Paiement à réception.' })
    expect(first.customer).toMatchObject({ name: 'Fatima (demi-gros)', address: '4 derb Lihoudi, Casablanca', ice: '002222222000011' })
    // The invoice agrees with the ticket to the centime.
    expect(first.total_ttc).toBe(125)
    expect(first.total_vat).toBe(t.vat_total)
    expect(first.total_ht).toBeCloseTo(125 - t.vat_total, 2)
    expect(first.vat.map((v: any) => v.rate)).toEqual([7, 20])
    const sum = (k: string) => Math.round(first.vat.reduce((x: number, v: any) => x + v[k], 0) * 100) / 100
    expect(sum('base')).toBeCloseTo(first.total_ht, 2)
    expect(sum('vat')).toBeCloseTo(first.total_vat, 2)
    expect(sum('total')).toBe(125)
    expect(first.lines).toHaveLength(2)
    expect(Math.round(first.lines.reduce((x: number, l: any) => x + l.total_ht, 0) * 100) / 100).toBeCloseTo(first.total_ht, 2)
    expect(first.lines[0]).toMatchObject({ label: 'Sucre 1 kg', qty: 10, vat_rate: 7 })
    expect(first.payments).toEqual([{ method: 'card', amount: 125, reference: 'AUT 771', cheque_number: null }])
    // The ticket now carries its invoice's number.
    expect((await s.caissier('get_sale', { p_org: s.org, p_sale_id: t.id })).invoice).toMatchObject({ number: first.number })
  })

  it('gives the same number when asked twice, and never leaves a gap', async () => {
    const again = await s.gerant('issue_invoice', { p_org: s.org, p_sale_id: first.sale_id })
    expect(again).toMatchObject({ number: first.number, duplicate: true })
    expect(again.customer.address).toBe('4 derb Lihoudi, Casablanca')          // the first one stands as issued
    expect(await s.caissier('get_invoice', { p_org: s.org, p_sale_id: first.sale_id })).toMatchObject({ number: first.number, id: first.id })

    // A walk-in customer has to give a name; a refusal burns no number.
    const walkIn = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'cash', amount: 15 }] }))
    await refused(s.caissier('issue_invoice', { p_org: s.org, p_sale_id: walkIn.id }), 'invoice_customer_required')
    expect(await s.caissier('get_invoice', { p_org: s.org, p_sale_id: walkIn.id })).toBeNull()
    const second = await s.caissier('issue_invoice', { p_org: s.org, p_sale_id: walkIn.id, p_customer: { name: 'Snack Rahma', ice: '003333333000022' } })
    expect(second.number).toBe(`FA-${year}-0002`)
    expect(second.customer).toMatchObject({ id: null, name: 'Snack Rahma', address: null, ice: '003333333000022' })

    const numbers: string[] = [first.number, second.number]
    for (let n = 0; n < 3; n++) {
      const t = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { customer_id: s.customers.ahmed, payments: [{ method: 'cash', amount: 15 }] }))
      numbers.push((await s.caissier('issue_invoice', { p_org: s.org, p_sale_id: t.id })).number)
      numbers.push((await s.caissier('issue_invoice', { p_org: s.org, p_sale_id: t.id })).number)     // twice each
    }
    expect([...new Set(numbers)]).toEqual([1, 2, 3, 4, 5].map((n) => `FA-${year}-000${n}`))
    const rows = await sql(db, 'select seq from hri.invoices where org_id = $1 order by seq', [s.org])
    expect(rows.map((r: any) => r.seq)).toEqual([1, 2, 3, 4, 5])
    // Another shop has its own list.
    const other = await makeShop(db)
    const t = await other.caissier('create_sale', sale(other, [{ product_id: other.products.tea, qty: 1 }], { customer_id: other.customers.ahmed, payments: [{ method: 'cash', amount: 15 }] }))
    expect((await other.caissier('issue_invoice', { p_org: other.org, p_sale_id: t.id })).number).toBe(`FA-${year}-0001`)
    // A new year starts again at 0001 (the counter is kept per year).
    await sql(db, 'insert into hri.invoice_counters (org_id, year, last_no) values ($1, $2, 41)', [s.org, year + 1])
    const [{ n }] = await sql(db, 'select last_no as n from hri.invoice_counters where org_id = $1 and year = $2', [s.org, year])
    expect(n).toBe(5)
  })

  it('refuses a cancelled ticket, and refuses to cancel an invoiced one', async () => {
    const t = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { customer_id: s.customers.ahmed, payments: [{ method: 'cash', amount: 15 }] }))
    await s.gerant('void_sale', { p_org: s.org, p_sale_id: t.id, p_reason: 'Erreur de saisie' })
    const e = await refused(s.gerant('issue_invoice', { p_org: s.org, p_sale_id: t.id }), 'invoice_voided_sale')
    expect(e.detail).toMatchObject({ ticket: t.ticket_code })
    const [{ n }] = await sql(db, 'select count(*)::int as n from hri.invoices where org_id = $1', [s.org])
    expect(n).toBe(5)                                                      // and no number was used
    const v = await refused(s.gerant('void_sale', { p_org: s.org, p_sale_id: first.sale_id, p_reason: 'Erreur de saisie' }), 'sale_invoiced')
    expect(v.detail).toMatchObject({ number: first.number })
    await refused(s.caissier('issue_invoice', { p_org: s.org, p_sale_id: uuid() }), 'sale_not_found')
  })

  it('lets a caissier invoice their own tickets only, and writes each invoice in the journal', async () => {
    const byGerant = await s.gerant('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { customer_id: s.customers.ahmed, payments: [{ method: 'cash', amount: 15 }] }))
    const e = await refused(s.caissier('issue_invoice', { p_org: s.org, p_sale_id: byGerant.id }), 'forbidden')
    expect(e.detail).toMatchObject({ permission: 'sales.view_all' })
    await refused(s.caissier('get_invoice', { p_org: s.org, p_sale_id: byGerant.id }), 'forbidden')
    const ok = await s.owner('issue_invoice', { p_org: s.org, p_sale_id: byGerant.id })
    expect(ok.number).toBe(`FA-${year}-0006`)
    const log = await sql(db, `select data from hri.audit_log where org_id = $1 and action = 'invoice.issued' order by id`, [s.org])
    expect(log).toHaveLength(6)
    expect(log[5].data).toMatchObject({ number: ok.number, ticket: byGerant.ticket_code, total: 15 })
  })
})

describe('the tickets’ search', () => {
  it('finds a ticket by its number, its customer, its invoice, its day and its amount', async () => {
    const all = await s.owner('list_sales', { p_org: s.org, p_filter: { limit: 200 } })
    expect(all.length).toBeGreaterThan(8)
    const one = all.find((x: any) => x.invoice_number?.endsWith('-0001'))
    expect(one).toMatchObject({ customer_name: 'Fatima (demi-gros)', total: 125 })
    const find = (f: Record<string, unknown>) => s.owner('list_sales', { p_org: s.org, p_filter: { limit: 200, ...f } })
    expect((await find({ q: one.ticket_code.toLowerCase() })).map((x: any) => x.id)).toEqual([one.id])
    expect((await find({ q: 'fatima' })).every((x: any) => x.customer_name === 'Fatima (demi-gros)')).toBe(true)
    expect((await find({ q: one.invoice_number })).map((x: any) => x.id)).toEqual([one.id])
    expect((await find({ amount: '125' })).map((x: any) => x.id)).toEqual([one.id])
    expect(await find({ amount: 124.99 })).toEqual([])
    expect((await find({ invoiced: true })).length).toBe(6)
    expect((await find({ status: 'voided' })).length).toBe(1)
    const [{ today }] = await sql(db, `select to_char(now() at time zone 'Africa/Casablanca', 'YYYY-MM-DD') as today`)
    expect((await find({ day: today })).length).toBe(all.length)
    expect(await find({ day: '2020-01-01' })).toEqual([])
    expect(await find({ q: '%' })).toEqual([])                              // a wildcard is only a character
    // A caissier still sees their own tickets only, whatever they search.
    const mine = await s.caissier('list_sales', { p_org: s.org, p_filter: { limit: 200, q: 'c1' } })
    expect(mine.length).toBeGreaterThan(0)
    expect(mine.every((x: any) => x.cashier_name === 'Youssef')).toBe(true)
  })
})

describe('the cash drawer', () => {
  it('opens for a manager, asks a caissier for a manager’s PIN, and writes a line each time', async () => {
    expect(await s.gerant('open_drawer', { p_org: s.org, p_register: s.register, p_reason: 'Monnaie pour un client' })).toMatchObject({ ok: true, approved_by: null })
    const e = await refused(s.caissier('open_drawer', { p_org: s.org, p_register: s.register }), 'approval_required')
    expect(e.detail.permissions).toEqual(['cash.manage'])
    const ok = await s.caissier('request_approval', { p_org: s.org, p_approver: s.gerantId, p_pin: '2222', p_permissions: ['cash.manage'] })
    expect(await s.caissier('open_drawer', { p_org: s.org, p_register: s.register, p_approval_id: ok.approval_id })).toMatchObject({ ok: true, approved_by: s.gerantId })
    await refused(s.caissier('open_drawer', { p_org: s.org, p_register: uuid() }), 'register_not_found')
    const log = await sql(db, `select user_id, data from hri.audit_log where org_id = $1 and action = 'drawer.opened' order by id`, [s.org])
    expect(log).toHaveLength(2)
    expect(log[0].data).toMatchObject({ reason: 'Monnaie pour un client', approved_by: null })
    expect(log[1]).toMatchObject({ user_id: s.caissierId, data: { approved_by: s.gerantId } })
  })
})
