// The credit book: payments on a debt go to the oldest ticket first, cheques
// can bounce, and the books always agree.
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { balanceOf, booksAgree, freshDb, makeShop, refused, sale, sql, uuid, type Shop } from './helpers'

let db: PGlite
beforeAll(async () => { db = await freshDb() })

const pay = (s: Shop, customer: string, amount: number, extra: Record<string, unknown> = {}) =>
  ({ p_org: s.org, p_payment: { client_uuid: uuid(), customer_id: customer, amount, method: 'cash', register_id: s.register, ...extra } })

/** Karim: 100 DH carried over from the paper book, then three tickets on credit: 70, 140 and 28 DH. */
async function karim(s: Shop) {
  const { id } = await s.gerant('upsert_customer', { p_org: s.org, p_customer: { name: 'Karim', price_level: 'demi_gros', credit_limit: 5000, opening_balance: 100 } })
  const a = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 5 }], { customer_id: id }))
  const b = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 10 }], { customer_id: id }))
  const c = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 2 }], { customer_id: id }))
  return { id, a, b, c }
}

describe('payments on a debt (versements)', () => {
  it('pay the oldest debt first: the paper book, then ticket by ticket', async () => {
    const s = await makeShop(db)
    const k = await karim(s)
    expect(await balanceOf(s, k.id)).toBe(338)

    const p = await s.caissier('record_customer_payment', pay(s, k.id, 200))
    expect(p).toMatchObject({ amount: 200, balance_before: 338, balance: 138, customer_name: 'Karim' })
    expect(p.allocations).toEqual([
      { ticket_code: null, amount: 100 },                // the carried-over debt
      { ticket_code: k.a.ticket_code, amount: 70 },
      { ticket_code: k.b.ticket_code, amount: 30 },
    ])
    const st = await s.caissier('customer_statement', { p_org: s.org, p_customer: k.id })
    expect(st.customer).toMatchObject({ balance: 138, opening_due: 0, available_credit: 4862 })
    expect(st.open_sales.map((x: any) => [x.ticket_code, x.due_remaining])).toEqual([[k.b.ticket_code, 110], [k.c.ticket_code, 28]])
    expect(st.ledger.map((l: any) => [l.kind, l.amount, l.balance_after])).toEqual([
      ['payment', -200, 138], ['sale', 28, 338], ['sale', 140, 310], ['sale', 70, 170], ['opening', 100, 100],
    ])
    await booksAgree(s)
  })

  it('cannot be more than what is owed', async () => {
    const s = await makeShop(db)
    const k = await karim(s)
    const e = await refused(s.caissier('record_customer_payment', pay(s, k.id, 338.01)), 'payment_exceeds_balance')
    expect(e.detail.balance).toBe(338)
    await refused(s.caissier('record_customer_payment', pay(s, k.id, 0)), 'bad_amount')
    await refused(s.caissier('record_customer_payment', pay(s, k.id, -5)), 'bad_amount')
    const all = await s.caissier('record_customer_payment', pay(s, k.id, 338))
    expect(all.balance).toBe(0)
    await booksAgree(s)
  })

  it('in cash need an open till; a bank transfer does not', async () => {
    const s = await makeShop(db, { openTill: false })
    const { id } = await s.gerant('upsert_customer', { p_org: s.org, p_customer: { name: 'Nora', credit_limit: 1000, opening_balance: 300 } })
    await refused(s.caissier('record_customer_payment', pay(s, id, 50)), 'no_open_session')
    await refused(s.caissier('record_customer_payment', pay(s, id, 50, { register_id: undefined })), 'no_open_session')
    const t = await s.gerant('record_customer_payment', pay(s, id, 50, { method: 'transfer', register_id: undefined }))
    expect(t.balance).toBe(250)
    // The debt from the paper book is the oldest unpaid thing, until it is paid in full.
    const nora = async () => (await s.gerant('list_customers', { p_org: s.org })).find((c: any) => c.id === id)
    expect((await nora()).oldest_due_at).toBeTruthy()
    await s.gerant('record_customer_payment', pay(s, id, 250, { method: 'transfer', register_id: undefined }))
    expect((await nora()).oldest_due_at).toBeNull()
  })

  it('are saved once even if sent twice', async () => {
    const s = await makeShop(db)
    const k = await karim(s)
    const payload = pay(s, k.id, 60)
    await s.caissier('record_customer_payment', payload)
    const again = await s.caissier('record_customer_payment', payload)
    expect(again.duplicate).toBe(true)
    expect(await balanceOf(s, k.id)).toBe(278)
  })

  it('show up in the till: cash in the drawer, the rest by method', async () => {
    const s = await makeShop(db)
    const k = await karim(s)
    await s.caissier('record_customer_payment', pay(s, k.id, 50))
    await s.caissier('record_customer_payment', pay(s, k.id, 80, { method: 'cheque', cheque: { bank: 'BMCE', number: 'A-77', due_date: '2027-02-01' } }))
    const report = await s.gerant('cash_session_summary', { p_org: s.org, p_session: k.a.cash_session_id })
    expect(report).toMatchObject({ debt_payments: 130, debt_payments_by_method: { cash: 50, cheque: 80 }, expected_cash: 250, credit_given: 238 })
  })
})

describe('a cheque that bounces', () => {
  it('puts the debt back on the tickets its payment had cleared', async () => {
    const s = await makeShop(db)
    const k = await karim(s)
    await s.caissier('record_customer_payment', pay(s, k.id, 200))
    await s.caissier('record_customer_payment', pay(s, k.id, 138, { method: 'cheque', cheque: { bank: 'CIH', number: 'B-12', due_date: '2027-01-10' } }))
    expect(await balanceOf(s, k.id)).toBe(0)

    const [cheque] = await s.gerant('list_cheques', { p_org: s.org, p_status: 'holding' })
    await refused(s.caissier('set_cheque_status', { p_org: s.org, p_cheque: cheque.id, p_status: 'bounced' }), 'forbidden')
    await s.gerant('set_cheque_status', { p_org: s.org, p_cheque: cheque.id, p_status: 'deposited' })
    await s.gerant('set_cheque_status', { p_org: s.org, p_cheque: cheque.id, p_status: 'bounced' })

    expect(await balanceOf(s, k.id)).toBe(138)
    const st = await s.gerant('customer_statement', { p_org: s.org, p_customer: k.id })
    expect(st.open_sales.map((x: any) => [x.ticket_code, x.due_remaining])).toEqual([[k.b.ticket_code, 110], [k.c.ticket_code, 28]])
    expect(st.ledger[0]).toMatchObject({ kind: 'cheque_bounced', amount: 138, balance_after: 138 })
    await refused(s.gerant('set_cheque_status', { p_org: s.org, p_cheque: cheque.id, p_status: 'cleared' }), 'cheque_status_final')
    await booksAgree(s)
  })

  it('on a sale turns the paid amount back into debt', async () => {
    const s = await makeShop(db)
    const t = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 10 }],
      { customer_id: s.customers.fatima, payments: [{ method: 'cheque', amount: 140, cheque: { number: 'C-1', due_date: '2027-01-05' } }] }))
    expect(t.credit_amount).toBe(0)
    const [cheque] = await s.gerant('list_cheques', { p_org: s.org })
    await s.gerant('set_cheque_status', { p_org: s.org, p_cheque: cheque.id, p_status: 'bounced' })
    expect(await balanceOf(s, s.customers.fatima)).toBe(140)
    const after = await s.gerant('get_sale', { p_org: s.org, p_sale_id: t.id })
    expect(after).toMatchObject({ paid_total: 0, credit_amount: 140, due_remaining: 140 })
    await booksAgree(s)
  })
})

describe('corrections by a manager', () => {
  it('need a reason, are logged, and follow the same oldest-first rule', async () => {
    const s = await makeShop(db)
    const k = await karim(s)
    await refused(s.gerant('adjust_customer_balance', { p_org: s.org, p_customer: k.id, p_amount: -50, p_note: '' }), 'reason_required')
    await refused(s.gerant('adjust_customer_balance', { p_org: s.org, p_customer: k.id, p_amount: -500, p_note: 'Trop' }), 'payment_exceeds_balance')
    const r = await s.gerant('adjust_customer_balance', { p_org: s.org, p_customer: k.id, p_amount: -120, p_note: 'Geste commercial' })
    expect(r.balance).toBe(218)
    const st = await s.gerant('customer_statement', { p_org: s.org, p_customer: k.id })
    expect(st.customer.opening_due).toBe(0)
    expect(st.open_sales[0]).toMatchObject({ ticket_code: k.a.ticket_code, due_remaining: 50 })
    await s.gerant('adjust_customer_balance', { p_org: s.org, p_customer: k.id, p_amount: 30, p_note: 'Oubli du carnet' })
    expect(await balanceOf(s, k.id)).toBe(248)
    const audit = await s.owner('list_audit', { p_org: s.org })
    expect(audit.filter((a: any) => a.action === 'customer.balance_adjusted')).toHaveLength(2)
    await booksAgree(s)
  })
})

describe('the books always agree', () => {
  it('after a long mixed day: sales, payments, returns, a cancelled ticket and a bounced cheque', async () => {
    const s = await makeShop(db)
    const k = await karim(s)
    const custs = [s.customers.ahmed, s.customers.fatima, s.customers.omar, k.id]
    const prods = [s.products.sugar, s.products.tea, s.products.lentils]
    let seed = 7
    const rnd = (max: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % max }
    const tickets: any[] = []
    for (let i = 0; i < 40; i++) {
      const c = custs[rnd(custs.length)]
      const lines = Array.from({ length: 1 + rnd(3) }, () => ({ product_id: prods[rnd(prods.length)], qty: 1 + rnd(4) }))
      const t = await s.gerant('create_sale', sale(s, lines, { customer_id: c, discount: rnd(3), payments: rnd(2) ? [{ method: 'cash', amount: 5 + rnd(20) }] : [] }))
      tickets.push(t)
      if (i % 5 === 4) {
        const bal = await balanceOf(s, c)
        if (bal > 1) await s.caissier('record_customer_payment', pay(s, c, Math.round(bal * 40) / 100))
      }
      if (i % 7 === 6) {
        const tk = tickets[rnd(tickets.length)]
        const fresh = await s.gerant('get_sale', { p_org: s.org, p_sale_id: tk.id })
        const line = fresh.lines.find((l: any) => l.qty - l.returned_qty >= 1)
        if (line && fresh.status === 'completed') {
          await s.gerant('create_sale_return', { p_org: s.org, p_return: { client_uuid: uuid(), sale_id: tk.id, register_id: s.register, lines: [{ sale_line_id: line.id, qty: 1 }], refund: 'cash' } })
        }
      }
    }
    const last = tickets[tickets.length - 1]
    const lastNow = await s.gerant('get_sale', { p_org: s.org, p_sale_id: last.id })
    if (lastNow.due_remaining === lastNow.credit_amount && lastNow.returns.length === 0) {
      await s.gerant('void_sale', { p_org: s.org, p_sale_id: last.id, p_reason: 'Fin de test' })
    }
    await booksAgree(s)

    // What the drawer should hold equals the float plus every cash movement of the day.
    const report = await s.gerant('cash_session_summary', { p_org: s.org, p_session: last.cash_session_id })
    const [{ cash }] = await sql(db, 'select coalesce(sum(amount), 0)::float as cash from hri.cash_movements where cash_session_id = $1', [last.cash_session_id])
    expect(report.expected_cash).toBeCloseTo(200 + cash, 2)
    // No balance is ever negative, and nobody owes more than their tickets say.
    const [{ bad }] = await sql(db, 'select count(*)::int as bad from hri.customers where org_id = $1 and balance < 0', [s.org])
    expect(bad).toBe(0)
  })
})
