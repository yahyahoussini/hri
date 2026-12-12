// Buying: suppliers and what the shop owes them, deliveries with their document and due date,
// payments placed on the oldest invoices first, cheques and effets given to suppliers, goods sent back,
// and what is to pay this week.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, booksAgree, freshDb, makeShop, newUser, refused, sql, stockOf, uuid, type Shop } from './helpers'

let db: PGlite
beforeAll(async () => { db = await freshDb() })

/** A date some days away from another one, as text. */
const day = (base: string, offset: number) => {
  const d = new Date(`${base}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + offset)
  return d.toISOString().slice(0, 10)
}
/** Today on the shop's own clock. */
const today = async (s: Shop) => (await sql<{ d: string }>(s.db, 'select hri.buy_today($1)::text as d', [s.org]))[0].d
const supplier = async (s: Shop, name: string, extra: Record<string, unknown> = {}) =>
  (await s.gerant('upsert_supplier', { p_org: s.org, p_supplier: { name, ...extra } })).id as string
const receive = (s: Shop, p: Record<string, unknown>) =>
  s.gerant('receive_purchase', { p_org: s.org, p_purchase: { client_uuid: uuid(), warehouse_id: s.depot, ...p } })
const pay = (s: Shop, p: Record<string, unknown>) => s.gerant('pay_supplier', { p_org: s.org, p_payment: { client_uuid: uuid(), ...p } })
const giveBack = (s: Shop, p: Record<string, unknown>) => s.gerant('return_to_supplier', { p_org: s.org, p_return: { client_uuid: uuid(), ...p } })
const supplierRow = async (s: Shop, id: string) =>
  (await s.gerant('list_suppliers', { p_org: s.org, p_include_inactive: true })).find((x: any) => x.id === id)
const purchase = (s: Shop, id: string) => s.gerant('get_purchase', { p_org: s.org, p_purchase: id })
const tillReport = async (s: Shop) => {
  const ctx = await s.gerant('my_context')
  return s.gerant('cash_session_summary', { p_org: s.org, p_session: ctx.memberships[0].registers[0].open_session.id })
}

/**
 * The suppliers' books must always agree:
 * what is owed = the sum of the ledger = the debt carried over + what is left on the invoices − what the supplier holds for the shop;
 * each invoice: left = total − paid − sent back; each payment is placed in full.
 */
async function supplierBooksAgree(s: Shop): Promise<void> {
  const rows = await sql<any>(s.db, `
    select x.name, x.balance, x.opening_due, x.advance,
           coalesce((select sum(due_remaining) from hri.purchases p where p.supplier_id = x.id), 0) as due,
           coalesce((select sum(amount) from hri.supplier_ledger l where l.supplier_id = x.id), 0) as ledger,
           coalesce((select sum(unallocated) from hri.supplier_payments sp where sp.supplier_id = x.id and sp.status = 'valid'), 0)
             + coalesce((select sum(credit_left) from hri.supplier_returns r where r.supplier_id = x.id), 0) as held
      from hri.suppliers x where x.org_id = $1`, [s.org])
  for (const r of rows) {
    const bal = Number(r.balance)
    expect(bal, `${r.name}: balance ≠ ledger`).toBeCloseTo(Number(r.ledger), 2)
    expect(bal, `${r.name}: balance ≠ opening + invoices − advance`).toBeCloseTo(Number(r.opening_due) + Number(r.due) - Number(r.advance), 2)
    expect(Number(r.advance), `${r.name}: advance ≠ what payments and returns still hold`).toBeCloseTo(Number(r.held), 2)
  }
  expect(await sql(s.db, `select doc_no, total, paid, credited, due_remaining from hri.purchases
                           where org_id = $1 and (due_remaining <> total - paid - credited or due_remaining < 0 or paid < 0 or credited < 0)`, [s.org])).toEqual([])
  expect(await sql(s.db, `select sp.id, sp.amount from hri.supplier_payments sp
                           where sp.org_id = $1 and sp.status = 'valid'
                             and sp.amount <> sp.unallocated + coalesce((select sum(a.amount) from hri.supplier_allocations a where a.payment_id = sp.id), 0)`, [s.org])).toEqual([])
  await booksAgree(s)
}

describe('suppliers', () => {
  it('a new supplier can start with what the shop already owes', async () => {
    const s = await makeShop(db, { openTill: false })
    const id = await supplier(s, 'Grossiste du Nord', { phone: '0539000001', city: 'Tanger', ice: '001234567000089', note: 'Livre le mardi', opening_balance: 2500 })
    expect(await supplierRow(s, id)).toMatchObject({ name: 'Grossiste du Nord', phone: '0539000001', city: 'Tanger', ice: '001234567000089', note: 'Livre le mardi',
      balance: 2500, opening_due: 2500, advance: 0, overdue: 0, open_count: 0, is_active: true, last_purchase_at: null })

    // Editing never counts the old debt a second time.
    await s.gerant('upsert_supplier', { p_org: s.org, p_supplier: { id, name: 'Grossiste du Nord', phone: '0539000002', city: 'Tanger', opening_balance: 9999 } })
    expect(await supplierRow(s, id)).toMatchObject({ phone: '0539000002', balance: 2500, opening_due: 2500 })
    await refused(s.gerant('upsert_supplier', { p_org: s.org, p_supplier: { name: 'Dette négative', opening_balance: -5 } }), 'bad_amount')
    await refused(s.gerant('upsert_supplier', { p_org: s.org, p_supplier: { name: '  ' } }), 'name_required')
    await refused(s.gerant('upsert_supplier', { p_org: s.org, p_supplier: { id: uuid(), name: 'Personne' } }), 'supplier_not_found')

    const other = await supplier(s, 'Atlas Boissons', { city: 'Fès' })
    const names = async (args: Record<string, unknown>) => (await s.gerant('list_suppliers', { p_org: s.org, ...args })).map((x: any) => x.name)
    expect(await names({})).toEqual(['Atlas Boissons', 'Grossiste du Nord'])
    expect(await names({ p_search: 'tang' })).toEqual(['Grossiste du Nord'])
    expect(await names({ p_search: '0539' })).toEqual(['Grossiste du Nord'])
    expect(await names({ p_search: 'boisson' })).toEqual(['Atlas Boissons'])
    await s.gerant('upsert_supplier', { p_org: s.org, p_supplier: { id: other, name: 'Atlas Boissons', city: 'Fès', is_active: false } })
    expect(await names({})).toEqual(['Grossiste du Nord'])
    expect(await names({ p_include_inactive: true })).toEqual(['Atlas Boissons', 'Grossiste du Nord'])

    const st = await s.gerant('supplier_statement', { p_org: s.org, p_supplier: id })
    expect(st.supplier).toMatchObject({ name: 'Grossiste du Nord', balance: 2500, opening_due: 2500 })
    expect(st.entries).toHaveLength(1)
    expect(st.entries[0]).toMatchObject({ kind: 'opening', amount: 2500, balance_after: 2500 })
    expect(st.open).toEqual([])
    await refused(s.gerant('supplier_statement', { p_org: s.org, p_supplier: uuid() }), 'supplier_not_found')
    await supplierBooksAgree(s)
  })
})

describe('receiving a delivery', () => {
  it('keeps the document, its due date, the packs and the cheque given to the driver', async () => {
    const s = await makeShop(db)
    const t = await today(s)
    const sup = await supplier(s, 'Cosumar Distribution')
    const payload = { client_uuid: uuid(), supplier_id: sup, warehouse_id: s.depot, doc_no: 'FA-118', doc_date: day(t, -2), due_date: day(t, 28),
      lines: [{ product_id: s.products.sugar, packaging_id: s.packs.sugarSack, qty: 5, unit_cost: 65 },      // 5 sacks of 10 at 65 = 50 units at 6.50
              { product_id: s.products.tea, qty: 20, unit_cost: 10.5 }],
      payment: { amount: 135, method: 'cheque', cheque: { number: 'CHQ-001', bank: 'Banque Populaire', due_date: day(t, 10) } } }
    const p = await s.gerant('receive_purchase', { p_org: s.org, p_purchase: payload })
    expect(p).toMatchObject({ total: 535, paid: 135, lines: 2, doc_no: 'FA-118', due_date: day(t, 28), due_remaining: 400, advance_used: 0 })
    // Saving twice saves once.
    expect(await s.gerant('receive_purchase', { p_org: s.org, p_purchase: payload })).toMatchObject({ id: p.id, duplicate: true, total: 535 })
    expect(await sql(db, 'select count(*)::int as n from hri.purchases where org_id = $1', [s.org])).toEqual([{ n: 1 }])

    expect(await stockOf(s, s.products.sugar, s.depot)).toBe(50)
    expect(await stockOf(s, s.products.tea, s.depot)).toBe(20)
    const products = await s.gerant('list_products', { p_org: s.org })
    expect(products.find((x: any) => x.id === s.products.sugar).cost_price).toBe(6.1667)      // (100 × 6 + 50 × 6.5) / 150
    expect(products.find((x: any) => x.id === s.products.tea).cost_price).toBe(10.8333)       // (40 × 11 + 20 × 10.5) / 60

    const d = await purchase(s, p.id)
    expect(d).toMatchObject({ doc_no: 'FA-118', ref_no: 'FA-118', doc_date: day(t, -2), due_date: day(t, 28), supplier_name: 'Cosumar Distribution',
      warehouse_name: 'Dépôt', state: 'partial', total: 535, paid: 135, credited: 0, due_remaining: 400 })
    expect(d.lines.find((l: any) => l.product_id === s.products.sugar)).toMatchObject({ qty: 50, unit_cost: 6.5, line_total: 325, packs: 5, pack_label: 'Sac ×10', returned_qty: 0 })
    expect(d.lines.find((l: any) => l.product_id === s.products.tea)).toMatchObject({ qty: 20, unit_cost: 10.5, line_total: 210, packs: null })
    expect(d.payments).toHaveLength(1)
    expect(d.payments[0]).toMatchObject({ source: 'payment', amount: 135, method: 'cheque', status: 'valid', cheque_no: 'CHQ-001', cheque_status: 'holding', cheque_due: day(t, 10) })

    // The cheque is kept with those the shop has given; the cheques received from customers are another list.
    const issued = await s.gerant('list_cheques', { p_org: s.org, p_direction: 'issued' })
    expect(issued).toHaveLength(1)
    expect(issued[0]).toMatchObject({ direction: 'issued', kind: 'cheque', number: 'CHQ-001', bank: 'Banque Populaire', amount: 135, status: 'holding', supplier_name: 'Cosumar Distribution' })
    expect(await s.gerant('list_cheques', { p_org: s.org })).toEqual([])
    expect(await s.gerant('list_cheques', { p_org: s.org, p_status: 'holding', p_direction: 'issued' })).toHaveLength(1)
    await refused(s.gerant('list_cheques', { p_org: s.org, p_direction: 'sideways' }), 'bad_value')

    // What the receiving form shows next to each product.
    const forms = await s.gerant('purchase_products', { p_org: s.org })
    expect(forms.find((x: any) => x.id === s.products.sugar)).toMatchObject({ name: 'Sucre 1 kg', price: 8, last_cost: 6.5, cost_price: 6.1667, stock: 150, barcodes: ['6111000000011'] })
    expect(forms.find((x: any) => x.id === s.products.sugar).packagings[0]).toMatchObject({ id: s.packs.sugarSack, label: 'Sac ×10', units: 10, barcodes: ['6111000000028'] })
    expect(forms.find((x: any) => x.id === s.products.oil).last_cost).toBeNull()

    const line = [{ product_id: s.products.oil, qty: 1, unit_cost: 15 }]
    // The same paper typed a second time is stopped, unless the person says it is another one.
    const twice = await refused(receive(s, { supplier_id: sup, doc_no: 'fa-118', lines: line }), 'document_already_received')
    expect(twice.detail).toMatchObject({ doc_no: 'fa-118' })
    expect(await receive(s, { supplier_id: sup, doc_no: 'fa-118', lines: line, confirm_duplicate: true, paid: 15 })).toMatchObject({ total: 15, due_remaining: 0 })
    // Wrong input is refused, and nothing of it stays.
    await refused(receive(s, { supplier_id: sup, doc_date: day(t, 0), due_date: day(t, -1), lines: line }), 'due_before_document')
    await refused(receive(s, { supplier_id: sup, lines: line, payment: { amount: 15, method: 'cheque', cheque: { bank: 'CIH' } } }), 'cheque_details_required')
    await refused(receive(s, { lines: line, payment: { amount: 15, method: 'effet', cheque: { number: 'E-1', due_date: day(t, 30) } } }), 'cheque_needs_supplier')
    await refused(receive(s, { supplier_id: sup, lines: line, payment: { amount: 15, method: 'bitcoin' } }), 'bad_value')
    await refused(receive(s, { supplier_id: sup, lines: [{ product_id: s.products.oil, packaging_id: s.packs.sugarSack, qty: 1, unit_cost: 15 }] }), 'packaging_not_found')
    await refused(receive(s, { supplier_id: sup, lines: line, payment: { amount: 16, method: 'cash' } }), 'bad_amount')
    await refused(receive(s, { supplier_id: sup, lines: [] }), 'empty_purchase')
    await refused(receive(s, { supplier_id: uuid(), lines: line }), 'supplier_not_found')
    await refused(s.gerant('get_purchase', { p_org: s.org, p_purchase: uuid() }), 'purchase_not_found')
    expect(await stockOf(s, s.products.oil, s.depot)).toBe(1)
    expect(await sql(db, 'select count(*)::int as n from hri.purchases where org_id = $1', [s.org])).toEqual([{ n: 2 }])

    // Without a document date the delivery is dated today and due today.
    const plain = await receive(s, { supplier_id: sup, lines: line })
    expect(await purchase(s, plain.id)).toMatchObject({ doc_no: null, doc_date: t, due_date: t, state: 'unpaid', due_remaining: 15 })
    const rows = await sql<any>(db, `select action from hri.audit_log where org_id = $1 and action = 'purchase.received'`, [s.org])
    expect(rows).toHaveLength(3)
    await supplierBooksAgree(s)
  })
})

describe('paying a supplier', () => {
  it('clears the debt carried over first, then the oldest invoices; never more than is owed unless it is an advance', async () => {
    const s = await makeShop(db)
    const t = await today(s)
    const sup = await supplier(s, 'Distribution Atlas', { opening_balance: 300 })
    const a = await receive(s, { supplier_id: sup, doc_no: 'BL-1', doc_date: day(t, -30), due_date: day(t, -15), lines: [{ product_id: s.products.oil, qty: 20, unit_cost: 15 }] })     // 300
    const b = await receive(s, { supplier_id: sup, doc_no: 'BL-2', doc_date: day(t, -10), due_date: day(t, 5), lines: [{ product_id: s.products.tea, qty: 50, unit_cost: 10 }] })       // 500
    const c = await receive(s, { supplier_id: sup, doc_no: 'BL-3', doc_date: day(t, -1), due_date: day(t, 29), lines: [{ product_id: s.products.sugar, qty: 100, unit_cost: 6 }] })    // 600
    expect((await supplierRow(s, sup)).balance).toBe(1700)
    const states = async () => Object.fromEntries((await s.gerant('list_purchases', { p_org: s.org })).map((x: any) => [x.doc_no, [x.state, x.due_remaining]]))
    expect(await states()).toEqual({ 'BL-1': ['overdue', 300], 'BL-2': ['unpaid', 500], 'BL-3': ['unpaid', 600] })

    // 450 in cash from outside the till: the old debt (300), then 150 on the oldest invoice.
    const p1 = await pay(s, { supplier_id: sup, amount: 450, method: 'cash', note: 'Remis au livreur' })
    expect(p1).toMatchObject({ balance: 1250, advance: 0, cheque_id: null })
    expect(p1.allocations).toEqual([{ purchase_id: null, doc_no: null, amount: 300 }, { purchase_id: a.id, doc_no: 'BL-1', amount: 150 }])
    expect(await supplierRow(s, sup)).toMatchObject({ balance: 1250, opening_due: 0, overdue: 150, open_count: 3, next_due: day(t, -15) })
    expect(await states()).toEqual({ 'BL-1': ['overdue', 150], 'BL-2': ['unpaid', 500], 'BL-3': ['unpaid', 600] })

    // The older, shorter call still works, and places its money the same way: 150 ends BL-1, 250 start BL-2.
    expect(await s.gerant('record_supplier_payment', { p_org: s.org, p_supplier: sup, p_amount: 400, p_note: 'Virement' })).toMatchObject({ balance: 850 })
    expect(await states()).toEqual({ 'BL-1': ['paid', 0], 'BL-2': ['partial', 250], 'BL-3': ['unpaid', 600] })

    // One invoice can be chosen to be paid first; cash taken from the open till leaves the drawer.
    const once = { client_uuid: uuid(), supplier_id: sup, amount: 100, method: 'cash_till', register_id: s.register, purchase_id: c.id }
    const p3 = await s.gerant('pay_supplier', { p_org: s.org, p_payment: once })
    expect(p3.allocations).toEqual([{ purchase_id: c.id, doc_no: 'BL-3', amount: 100 }])
    expect(await s.gerant('pay_supplier', { p_org: s.org, p_payment: once })).toMatchObject({ id: p3.id, duplicate: true, balance: 750 })
    expect(await states()).toEqual({ 'BL-1': ['paid', 0], 'BL-2': ['partial', 250], 'BL-3': ['partial', 500] })
    expect(await tillReport(s)).toMatchObject({ expected_cash: 100, cash_out: 100 })
    const paidC = (await purchase(s, c.id)).payments
    expect(paidC).toHaveLength(1)
    expect(paidC[0]).toMatchObject({ source: 'payment', amount: 100, method: 'cash_till', status: 'valid' })

    // Wrong input.
    await refused(pay(s, { supplier_id: sup, amount: 0, method: 'cash' }), 'bad_amount')
    await refused(pay(s, { supplier_id: sup, amount: 10, method: 'gold' }), 'bad_value')
    await refused(pay(s, { supplier_id: uuid(), amount: 10, method: 'cash' }), 'supplier_not_found')
    await refused(pay(s, { supplier_id: sup, amount: 10, method: 'cash_till' }), 'no_open_session')
    await refused(s.gerant('pay_supplier', { p_org: s.org, p_payment: { supplier_id: sup, amount: 10, method: 'cash' } }), 'client_uuid_required')

    // More than is owed is refused…
    const over = await refused(pay(s, { supplier_id: sup, amount: 1000, method: 'transfer' }), 'supplier_overpaid')
    expect(over.detail).toEqual({ owed: '750.00', extra: '250.00' })
    // …unless it is said to be an advance: it waits with the supplier.
    expect(await pay(s, { supplier_id: sup, amount: 1000, method: 'transfer', allow_advance: true })).toMatchObject({ balance: -250, advance: 250 })
    expect(await supplierRow(s, sup)).toMatchObject({ balance: -250, advance: 250, open_count: 0, overdue: 0, next_due: null })
    expect(await states()).toEqual({ 'BL-1': ['paid', 0], 'BL-2': ['paid', 0], 'BL-3': ['paid', 0] })
    await supplierBooksAgree(s)

    // The next delivery on account uses the advance first.
    const d = await receive(s, { supplier_id: sup, doc_no: 'BL-4', due_date: day(t, 30), lines: [{ product_id: s.products.tea, qty: 40, unit_cost: 10 }] })
    expect(d).toMatchObject({ total: 400, paid: 0, advance_used: 250, due_remaining: 150 })
    expect(await supplierRow(s, sup)).toMatchObject({ balance: 150, advance: 0, open_count: 1 })
    const paidD = (await purchase(s, d.id)).payments
    expect(paidD).toHaveLength(1)
    expect(paidD[0]).toMatchObject({ source: 'payment', amount: 250, method: 'transfer' })

    // The account, line by line, with its running balance; the invoices still open.
    const st = await s.gerant('supplier_statement', { p_org: s.org, p_supplier: sup })
    expect(st.entries.map((e: any) => [e.kind, e.amount, e.balance_after])).toEqual([
      ['opening', 300, 300], ['purchase', 300, 600], ['purchase', 500, 1100], ['purchase', 600, 1700],
      ['payment', -450, 1250], ['payment', -400, 850], ['payment', -100, 750], ['payment', -1000, -250], ['purchase', 400, 150]])
    expect(st.entries[1]).toMatchObject({ doc_no: 'BL-1' })
    expect(st.entries[6]).toMatchObject({ method: 'cash_till' })
    expect(st.open.map((o: any) => [o.doc_no, o.due_remaining, o.state])).toEqual([['BL-4', 150, 'partial']])
    expect(await sql(db, `select count(*)::int as n from hri.audit_log where org_id = $1 and action = 'supplier.paid'`, [s.org])).toEqual([{ n: 4 }])
    await supplierBooksAgree(s)
  })
})

describe('what is to pay', () => {
  it('shows the invoices that are late and those due within 7 days, with their totals', async () => {
    const s = await makeShop(db, { openTill: false })
    const t = await today(s)
    const nord = await supplier(s, 'Grossiste du Nord', { opening_balance: 150 })
    const atlas = await supplier(s, 'Atlas Boissons')
    const tea = (qty: number) => [{ product_id: s.products.tea, qty, unit_cost: 10 }]
    await receive(s, { supplier_id: nord, doc_no: 'N-1', doc_date: day(t, -40), due_date: day(t, -5), lines: tea(30), payment: { amount: 100, method: 'cash' } })     // late, 200 left
    await receive(s, { supplier_id: atlas, doc_no: 'A-1', doc_date: day(t, -12), due_date: day(t, 3), lines: tea(50) })                                           // this week, 500
    await receive(s, { supplier_id: atlas, doc_no: 'A-2', doc_date: day(t, -30), due_date: t, lines: tea(5) })                                                    // due today, 50
    await receive(s, { supplier_id: nord, doc_no: 'N-2', doc_date: day(t, -1), due_date: day(t, 7), lines: tea(7) })                                              // the 7th day counts, 70
    await receive(s, { supplier_id: nord, doc_no: 'N-3', doc_date: day(t, -1), due_date: day(t, 8), lines: tea(60) })                                             // later, 600
    await receive(s, { supplier_id: atlas, doc_no: 'A-3', doc_date: day(t, -20), due_date: day(t, -10), lines: tea(9), payment: { amount: 90, method: 'transfer' } })   // paid
    await receive(s, { doc_no: 'COMPTANT', lines: tea(2), paid: 20 })                                                                                             // nobody to owe
    // A cheque that the bank will ask for within the week.
    await receive(s, { supplier_id: atlas, doc_no: 'A-4', lines: tea(10), payment: { amount: 100, method: 'cheque', cheque: { number: 'CHQ-9', due_date: day(t, 2) } } })

    const dues = await s.gerant('supplier_dues', { p_org: s.org })
    expect(dues).toMatchObject({ today: t, overdue: { count: 1, amount: 200 }, week: { count: 3, amount: 620 }, later: { count: 1, amount: 600 },
      opening: { count: 1, amount: 150 }, cheques: { count: 1, amount: 100 }, total: 1570 })
    expect(dues.rows.map((r: any) => [r.doc_no, r.supplier_name, r.due_remaining, r.days, r.state])).toEqual([
      ['N-1', 'Grossiste du Nord', 200, -5, 'overdue'], ['A-2', 'Atlas Boissons', 50, 0, 'unpaid'],
      ['A-1', 'Atlas Boissons', 500, 3, 'unpaid'], ['N-2', 'Grossiste du Nord', 70, 7, 'unpaid']])
    // The figures the dashboard reads.
    const [{ d }] = await sql<any>(db, 'select hri.supplier_dues_data($1) as d', [s.org])
    expect(d).toEqual({ overdue: { count: 1, amount: 200 }, week: { count: 3, amount: 620 } })

    // The list of deliveries and its filters.
    const docs = async (f: Record<string, unknown>) => (await s.gerant('list_purchases', { p_org: s.org, p_limit: 100, p_filter: f })).map((x: any) => x.doc_no).sort()
    expect(await docs({})).toEqual(['A-1', 'A-2', 'A-3', 'A-4', 'COMPTANT', 'N-1', 'N-2', 'N-3'])
    expect(await docs({ unpaid: true })).toEqual(['A-1', 'A-2', 'N-1', 'N-2', 'N-3'])
    expect(await docs({ supplier_id: atlas })).toEqual(['A-1', 'A-2', 'A-3', 'A-4'])
    expect(await docs({ supplier_id: atlas, unpaid: true })).toEqual(['A-1', 'A-2'])
    expect(await docs({ from: day(t, -20), to: day(t, -2) })).toEqual(['A-1', 'A-3'])
    expect(await docs({ q: 'n-' })).toEqual(['N-1', 'N-2', 'N-3'])
    const all = await s.gerant('list_purchases', { p_org: s.org })
    expect(all.find((x: any) => x.doc_no === 'N-1')).toMatchObject({ state: 'overdue', total: 300, paid: 100, due_remaining: 200, supplier_name: 'Grossiste du Nord', supplier_id: nord, line_count: 1, warehouse_name: 'Dépôt', due_date: day(t, -5) })
    expect(all.find((x: any) => x.doc_no === 'A-3')).toMatchObject({ state: 'paid', due_remaining: 0 })
    expect(all.find((x: any) => x.doc_no === 'COMPTANT')).toMatchObject({ state: 'paid', supplier_name: null, due_remaining: 0 })
    expect(await s.gerant('list_purchases', { p_org: s.org, p_limit: 2 })).toHaveLength(2)

    expect(await supplierRow(s, nord)).toMatchObject({ balance: 1020, overdue: 200, open_count: 3, next_due: day(t, -5) })
    const st = await s.gerant('supplier_statement', { p_org: s.org, p_supplier: nord })
    expect(st.overdue).toBe(200)
    expect(st.open.map((o: any) => [o.doc_no, o.state])).toEqual([['N-1', 'overdue'], ['N-2', 'unpaid'], ['N-3', 'unpaid']])
    await supplierBooksAgree(s)
  })
})

describe('cheques and effets given to suppliers', () => {
  it('are followed until the bank pays them; a bounced or cancelled one puts the debt back and reopens what it had paid', async () => {
    const s = await makeShop(db, { openTill: false })
    const t = await today(s)
    const sup = await supplier(s, 'Grossiste Central', { opening_balance: 200 })
    const a = await receive(s, { supplier_id: sup, doc_no: 'BL-10', doc_date: day(t, -20), due_date: day(t, -5), lines: [{ product_id: s.products.tea, qty: 60, unit_cost: 10 }] })   // 600
    const b = await receive(s, { supplier_id: sup, doc_no: 'BL-11', doc_date: day(t, -3), due_date: day(t, 27), lines: [{ product_id: s.products.tea, qty: 40, unit_cost: 10 }] })    // 400

    await refused(pay(s, { supplier_id: sup, amount: 900, method: 'effet', cheque: { number: 'EF-77' } }), 'cheque_details_required')
    // An effet of 900: the old debt (200), BL-10 (600) and 100 on BL-11.
    const p = await pay(s, { supplier_id: sup, amount: 900, method: 'effet', cheque: { number: 'EF-77', bank: 'Attijariwafa', due_date: day(t, 30) } })
    expect(p).toMatchObject({ balance: 300, advance: 0 })
    const [effet] = await s.gerant('list_cheques', { p_org: s.org, p_direction: 'issued' })
    expect(effet).toMatchObject({ id: p.cheque_id, kind: 'effet', number: 'EF-77', amount: 900, due_date: day(t, 30), status: 'holding', supplier_id: sup })
    expect((await purchase(s, a.id)).state).toBe('paid')

    // Only those who buy follow these; and a cheque the shop gave is never "deposited".
    await refused(s.caissier('list_cheques', { p_org: s.org, p_direction: 'issued' }), 'forbidden')
    await refused(s.caissier('set_cheque_status', { p_org: s.org, p_cheque: p.cheque_id, p_status: 'cleared' }), 'forbidden')
    await refused(s.gerant('set_cheque_status', { p_org: s.org, p_cheque: p.cheque_id, p_status: 'deposited' }), 'bad_value')
    await refused(s.gerant('set_cheque_status', { p_org: s.org, p_cheque: uuid(), p_status: 'cleared' }), 'cheque_not_found')

    // It comes back unpaid: everything it had paid is owed again.
    expect(await s.gerant('set_cheque_status', { p_org: s.org, p_cheque: p.cheque_id, p_status: 'bounced' })).toMatchObject({ ok: true, status: 'bounced' })
    expect(await supplierRow(s, sup)).toMatchObject({ balance: 1200, opening_due: 200, overdue: 600, open_count: 2 })
    expect(await purchase(s, a.id)).toMatchObject({ state: 'overdue', paid: 0, due_remaining: 600, payments: [] })
    expect(await purchase(s, b.id)).toMatchObject({ state: 'unpaid', paid: 0, due_remaining: 400 })
    const st = await s.gerant('supplier_statement', { p_org: s.org, p_supplier: sup })
    expect(st.entries.at(-1)).toMatchObject({ kind: 'cheque_bounced', amount: 900, balance_after: 1200, cheque_no: 'EF-77' })
    expect(st.entries.at(-2)).toMatchObject({ kind: 'payment', amount: -900, method: 'effet', cheque_no: 'EF-77' })
    await refused(s.gerant('set_cheque_status', { p_org: s.org, p_cheque: p.cheque_id, p_status: 'cleared' }), 'cheque_status_final')
    await supplierBooksAgree(s)

    // A cheque the bank pays changes nothing in what is owed.
    const p2 = await pay(s, { supplier_id: sup, amount: 600, method: 'cheque', cheque: { number: 'CHQ-2', bank: 'CIH', due_date: day(t, 3) } })
    await s.owner('set_cheque_status', { p_org: s.org, p_cheque: p2.cheque_id, p_status: 'cleared' })
    expect(await supplierRow(s, sup)).toMatchObject({ balance: 600, opening_due: 0 })
    expect(await purchase(s, a.id)).toMatchObject({ state: 'overdue', paid: 400, due_remaining: 200 })
    await refused(s.gerant('set_cheque_status', { p_org: s.org, p_cheque: p2.cheque_id, p_status: 'bounced' }), 'cheque_status_final')

    // A cheque given with a delivery, then taken back before the bank saw it.
    const c = await receive(s, { supplier_id: sup, doc_no: 'BL-12', due_date: day(t, 15), lines: [{ product_id: s.products.oil, qty: 20, unit_cost: 15 }],
      payment: { amount: 300, method: 'cheque', cheque: { number: 'CHQ-3', due_date: day(t, 15) } } })
    expect(await purchase(s, c.id)).toMatchObject({ state: 'paid', paid: 300, due_remaining: 0 })
    const chq3 = (await s.gerant('list_cheques', { p_org: s.org, p_status: 'holding', p_direction: 'issued' }))[0]
    expect(chq3.number).toBe('CHQ-3')
    await s.gerant('set_cheque_status', { p_org: s.org, p_cheque: chq3.id, p_status: 'cancelled' })
    const after = await purchase(s, c.id)
    expect(after).toMatchObject({ state: 'unpaid', paid: 0, due_remaining: 300 })
    expect(after.payments).toHaveLength(1)
    expect(after.payments[0]).toMatchObject({ amount: 300, method: 'cheque', status: 'cancelled', cheque_no: 'CHQ-3', cheque_status: 'cancelled' })
    expect((await supplierRow(s, sup)).balance).toBe(900)

    const statuses = (await s.gerant('list_cheques', { p_org: s.org, p_direction: 'issued' })).map((x: any) => [x.number, x.status]).sort()
    expect(statuses).toEqual([['CHQ-2', 'cleared'], ['CHQ-3', 'cancelled'], ['EF-77', 'bounced']])
    const audit = (await sql<any>(db, `select action from hri.audit_log where org_id = $1 and action like 'cheque.%' order by id`, [s.org])).map((r) => r.action)
    expect(audit).toEqual(['cheque.bounced', 'cheque.cleared', 'cheque.cancelled'])
    await supplierBooksAgree(s)
  })

  it('a bounced cheque that had become an advance takes back what the advance paid', async () => {
    const s = await makeShop(db, { openTill: false })
    const t = await today(s)
    const sup = await supplier(s, 'Minoterie du Gharb')
    const a = await receive(s, { supplier_id: sup, doc_no: 'M-1', due_date: day(t, 10), lines: [{ product_id: s.products.tea, qty: 50, unit_cost: 10 }] })     // 500
    const p = await pay(s, { supplier_id: sup, amount: 800, method: 'cheque', cheque: { number: 'CHQ-A', due_date: day(t, 20) }, allow_advance: true })
    expect(p).toMatchObject({ balance: -300, advance: 300 })
    const b = await receive(s, { supplier_id: sup, doc_no: 'M-2', due_date: day(t, 10), lines: [{ product_id: s.products.tea, qty: 20, unit_cost: 10 }] })     // 200, paid by the advance
    expect(b).toMatchObject({ advance_used: 200, due_remaining: 0 })
    expect(await supplierRow(s, sup)).toMatchObject({ balance: -100, advance: 100 })
    await supplierBooksAgree(s)

    await s.gerant('set_cheque_status', { p_org: s.org, p_cheque: p.cheque_id, p_status: 'bounced' })
    expect(await supplierRow(s, sup)).toMatchObject({ balance: 700, advance: 0, open_count: 2 })
    expect((await purchase(s, a.id)).due_remaining).toBe(500)
    expect((await purchase(s, b.id)).due_remaining).toBe(200)
    await supplierBooksAgree(s)
  })
})

describe('goods sent back to a supplier', () => {
  it('leave the stock, and come off the debt or come back as money', async () => {
    const s = await makeShop(db)
    const t = await today(s)
    const sup = await supplier(s, 'Huilerie du Sud')
    const a = await receive(s, { supplier_id: sup, doc_no: 'BL-50', due_date: day(t, 20),
      lines: [{ product_id: s.products.oil, qty: 20, unit_cost: 15 }, { product_id: s.products.tea, qty: 10, unit_cost: 10 }] })     // 400 on account
    const lines = (await purchase(s, a.id)).lines
    const oilLine = lines.find((l: any) => l.product_id === s.products.oil).id
    const teaLine = lines.find((l: any) => l.product_id === s.products.tea).id

    // Four damaged bottles go back: off the stock room, off this invoice.
    const back = { client_uuid: uuid(), purchase_id: a.id, lines: [{ purchase_line_id: oilLine, qty: 4 }], reason: 'Bouteilles abîmées' }
    const r = await s.gerant('return_to_supplier', { p_org: s.org, p_return: back })
    expect(r).toMatchObject({ total: 60, lines: 1, settle: 'debt', debt_reduced: 60, credit_kept: 0, cash_back: 0, balance: 340 })
    expect(await s.gerant('return_to_supplier', { p_org: s.org, p_return: back })).toMatchObject({ id: r.id, duplicate: true, total: 60 })
    expect(await stockOf(s, s.products.oil, s.depot)).toBe(16)
    expect(await sql(db, `select kind, qty_delta::float as q, ref_type from hri.stock_movements where org_id = $1 and kind = 'supplier_return'`, [s.org]))
      .toEqual([{ kind: 'supplier_return', q: -4, ref_type: 'supplier_return' }])
    const d = await purchase(s, a.id)
    expect(d).toMatchObject({ total: 400, paid: 0, credited: 60, due_remaining: 340, state: 'partial' })
    expect(d.lines.find((l: any) => l.id === oilLine).returned_qty).toBe(4)
    expect(d.payments).toHaveLength(1)
    expect(d.payments[0]).toMatchObject({ source: 'return', amount: 60 })
    expect(d.returns).toHaveLength(1)
    expect(d.returns[0]).toMatchObject({ total: 60, settle: 'debt', reason: 'Bouteilles abîmées' })

    // Never more than was delivered, never more than is on the shelves.
    const tooMany = await refused(giveBack(s, { purchase_id: a.id, lines: [{ purchase_line_id: oilLine, qty: 17 }] }), 'return_exceeds_purchase')
    expect(tooMany.detail).toMatchObject({ product: 'Huile 1 L', left: 16 })
    const short = await refused(giveBack(s, { supplier_id: sup, warehouse_id: s.depot, lines: [{ product_id: s.products.sugar, qty: 3 }] }), 'insufficient_stock')
    expect(short.detail).toMatchObject({ product: 'Sucre 1 kg', available: 0 })
    await refused(giveBack(s, { purchase_id: a.id, lines: [] }), 'empty_return')
    await refused(giveBack(s, { purchase_id: a.id, lines: [{ purchase_line_id: oilLine, qty: 0 }] }), 'bad_quantity')
    await refused(giveBack(s, { purchase_id: a.id, lines: [{ product_id: s.products.sugar, qty: 1 }] }), 'product_not_found')
    await refused(giveBack(s, { purchase_id: uuid(), lines: [{ product_id: s.products.oil, qty: 1 }] }), 'purchase_not_found')
    await refused(giveBack(s, { warehouse_id: s.warehouse, lines: [{ product_id: s.products.sugar, qty: 1 }] }), 'return_needs_supplier')
    await refused(giveBack(s, { supplier_id: sup, warehouse_id: s.warehouse, lines: [{ product_id: s.products.sugar, qty: 1 }], settle: 'cash', refund_method: 'cash_till' }), 'no_open_session')
    expect(await stockOf(s, s.products.oil, s.depot)).toBe(16)

    // Sent back without a delivery to point at; the supplier gives the money back, into the till.
    const r2 = await giveBack(s, { supplier_id: sup, warehouse_id: s.warehouse, lines: [{ product_id: s.products.sugar, qty: 10, unit_cost: 6 }],
      settle: 'cash', refund_method: 'cash_till', register_id: s.register, reason: 'Périmé' })
    expect(r2).toMatchObject({ total: 60, debt_reduced: 0, credit_kept: 0, cash_back: 60, balance: 340 })
    expect(await stockOf(s, s.products.sugar)).toBe(90)
    expect(await tillReport(s)).toMatchObject({ expected_cash: 260, cash_in: 60 })

    // Once everything is paid, goods sent back become a credit that pays the next delivery.
    await pay(s, { supplier_id: sup, amount: 340, method: 'transfer' })
    const r3 = await giveBack(s, { purchase_id: a.id, lines: [{ purchase_line_id: teaLine, qty: 5 }] })
    expect(r3).toMatchObject({ total: 50, debt_reduced: 0, credit_kept: 50, balance: -50 })
    expect(await supplierRow(s, sup)).toMatchObject({ balance: -50, advance: 50 })
    await supplierBooksAgree(s)
    const next = await receive(s, { supplier_id: sup, doc_no: 'BL-51', due_date: day(t, 20), lines: [{ product_id: s.products.tea, qty: 20, unit_cost: 10 }] })
    expect(next).toMatchObject({ total: 200, advance_used: 50, due_remaining: 150 })
    expect(await purchase(s, next.id)).toMatchObject({ paid: 0, credited: 50, due_remaining: 150 })

    const st = await s.gerant('supplier_statement', { p_org: s.org, p_supplier: sup })
    expect(st.entries.map((e: any) => [e.kind, e.amount, e.balance_after])).toEqual([
      ['purchase', 400, 400], ['return', -60, 340], ['return', -60, 280], ['payment', 60, 340],
      ['payment', -340, 0], ['return', -50, -50], ['purchase', 200, 150]])
    expect(st.entries[3]).toMatchObject({ ref_type: 'supplier_return', method: 'cash_till' })
    expect(await sql(db, `select count(*)::int as n from hri.audit_log where org_id = $1 and action = 'supplier.returned'`, [s.org])).toEqual([{ n: 3 }])
    await supplierBooksAgree(s)
  })
})

describe('who may buy', () => {
  it('the owner and the gérant; not the caissier, not a stranger; nobody once the part is switched off', async () => {
    const s = await makeShop(db, { openTill: false })
    const t = await today(s)
    const sup = await supplier(s, 'Grossiste Central', { opening_balance: 50 })
    const line = [{ product_id: s.products.tea, qty: 1, unit_cost: 10 }]
    const p = await receive(s, { supplier_id: sup, lines: line, payment: { amount: 10, method: 'cheque', cheque: { number: 'CHQ-R', due_date: day(t, 9) } } })
    const cheque = (await s.gerant('list_cheques', { p_org: s.org, p_direction: 'issued' }))[0].id
    const calls = (): Array<[string, Record<string, unknown>]> => [
      ['upsert_supplier', { p_supplier: { name: 'Nouveau fournisseur' } }],
      ['list_suppliers', {}],
      ['supplier_statement', { p_supplier: sup }],
      ['receive_purchase', { p_purchase: { client_uuid: uuid(), supplier_id: sup, warehouse_id: s.depot, lines: line } }],
      ['list_purchases', {}],
      ['get_purchase', { p_purchase: p.id }],
      ['purchase_products', {}],
      ['pay_supplier', { p_payment: { client_uuid: uuid(), supplier_id: sup, amount: 1, method: 'cash' } }],
      ['record_supplier_payment', { p_supplier: sup, p_amount: 1 }],
      ['return_to_supplier', { p_return: { client_uuid: uuid(), purchase_id: p.id, lines: [{ product_id: s.products.tea, qty: 1 }] } }],
      ['supplier_dues', {}],
      ['list_cheques', { p_direction: 'issued' }],
      ['set_cheque_status', { p_cheque: cheque, p_status: 'cleared' }],
    ]
    const stranger = as(db, await newUser(db, `stranger-${uuid()}@test.ma`))
    for (const [fn, args] of calls()) {
      await refused(s.caissier(fn, { p_org: s.org, ...args }), 'forbidden')
      await refused(stranger(fn, { p_org: s.org, ...args }), 'not_a_member')
    }
    // Nothing was written by those refusals.
    expect(await supplierRow(s, sup)).toMatchObject({ balance: 50 })
    // The owner and the gérant can do all of it.
    for (const who of [s.owner, s.gerant]) {
      expect(await who('list_suppliers', { p_org: s.org })).toHaveLength(1)
      expect((await who('supplier_dues', { p_org: s.org })).opening.count).toBe(1)
      expect(await who('list_purchases', { p_org: s.org })).toHaveLength(1)
      expect((await who('purchase_products', { p_org: s.org })).length).toBe(4)
      expect((await who('pay_supplier', { p_org: s.org, p_payment: { client_uuid: uuid(), supplier_id: sup, amount: 5, method: 'cash' } })).advance).toBe(0)
    }
    expect((await supplierRow(s, sup)).balance).toBe(40)

    // The shop's licence no longer includes buying: the part is closed for everyone, the owner too.
    const until = day(t, 200)
    await sql(db, 'select hri.apply_licence($1, $2::jsonb)', [s.org, JSON.stringify({ id: 'L-BUY', client: 'Hri Test', kind: 'yearly', until, modules: ['credit', 'stock'], tills: 1 })])
    for (const [fn, args] of calls()) {
      for (const who of [s.owner, s.gerant, s.caissier]) {
        const e = await refused(who(fn, { p_org: s.org, ...args }), 'module_off')
        expect(e.detail).toMatchObject({ module: 'purchases' })
      }
    }
    // The cheques received from customers stay with the money part.
    expect(await s.gerant('list_cheques', { p_org: s.org })).toEqual([])
    expect(await sql(db, 'select balance::float as b from hri.suppliers where id = $1', [sup])).toEqual([{ b: 40 }])
  })
})

describe('deliveries saved before this version', () => {
  it('get a document date, a due date and what is left to pay, oldest first', async () => {
    const old = await freshDb()
    const s = await makeShop(old, { openTill: false })
    const ins = (text: string, params: unknown[]) => sql(old, text, params)
    const [a, b, c] = [uuid(), uuid(), uuid()]
    // As the older program left them: balances, and payments tied to no invoice.
    await ins(`insert into hri.suppliers (id, org_id, name, balance) values ($1, $4, 'Ancien A', 700), ($2, $4, 'Ancien B', 250), ($3, $4, 'Ancien C', -80)`, [a, b, c, s.org])
    const [p1, p2] = [uuid(), uuid()]
    await ins(`insert into hri.purchases (id, org_id, supplier_id, warehouse_id, ref_no, total, paid, created_by, client_uuid, created_at)
               values ($1, $3, $4, $5, 'BL-OLD-1', 500, 100, $6, gen_random_uuid(), now() - interval '20 days'),
                      ($2, $3, $4, $5, 'BL-OLD-2', 600, 0, $6, gen_random_uuid(), now() - interval '10 days')`, [p1, p2, s.org, a, s.depot, s.gerantId])
    const file = readFileSync(fileURLToPath(new URL('../supabase/migrations/20261212000710_buy.sql', import.meta.url)), 'utf8')
    const block = file.slice(file.indexOf('-- backfill:start'), file.indexOf('-- backfill:end'))
    expect(block).toContain('do $$')
    await old.exec(block)

    // A owed 700 on 1 000 of unpaid invoices: 300 had been paid without saying on what. It goes on the oldest.
    expect(await ins(`select ref_no, doc_no, paid::float as paid, due_remaining::float as due, (doc_date is not null and due_date = doc_date) as dated
                        from hri.purchases where supplier_id = $1 order by created_at`, [a])).toEqual([
      { ref_no: 'BL-OLD-1', doc_no: 'BL-OLD-1', paid: 400, due: 100, dated: true },
      { ref_no: 'BL-OLD-2', doc_no: 'BL-OLD-2', paid: 0, due: 600, dated: true }])
    // B has a debt with no invoice behind it: it becomes a debt carried over. C had paid ahead: an advance.
    expect(await ins(`select name, balance::float as balance, opening_due::float as opening, advance::float as advance,
                             coalesce((select sum(due_remaining) from hri.purchases p where p.supplier_id = x.id), 0)::float as due
                        from hri.suppliers x where org_id = $1 order by name`, [s.org])).toEqual([
      { name: 'Ancien A', balance: 700, opening: 0, advance: 0, due: 700 },
      { name: 'Ancien B', balance: 250, opening: 250, advance: 0, due: 0 },
      { name: 'Ancien C', balance: -80, opening: 0, advance: 80, due: 0 }])
    expect(await ins(`select amount::float as amount, unallocated::float as unallocated from hri.supplier_payments where supplier_id = $1`, [c])).toEqual([{ amount: 80, unallocated: 80 }])
    // And the new program carries on from there.
    const paid = await s.gerant('pay_supplier', { p_org: s.org, p_payment: { client_uuid: uuid(), supplier_id: a, amount: 150, method: 'cash' } })
    expect(paid.allocations.map((x: any) => [x.doc_no, x.amount])).toEqual([['BL-OLD-1', 100], ['BL-OLD-2', 50]])
    await old.close()
  })
})
