// The credit notebook, second round, in the database: receipts with their own number, the statement of account
// over a period, reminders, the collecting round with the debt split by age, effets next to cheques, and
// payments that need no till. Each rule with the three roles.
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { balanceOf, booksAgree, freshDb, makeShop, refused, sale, sql, uuid, type Shop } from './helpers'

let db: PGlite
beforeAll(async () => { db = await freshDb() })

const pay = (s: Shop, customer: string, amount: number, extra: Record<string, unknown> = {}) =>
  ({ p_org: s.org, p_payment: { client_uuid: uuid(), customer_id: customer, amount, method: 'cash', register_id: s.register, ...extra } })

/** Karim: 100 DH from the paper book, then two tickets on credit (70 and 140 DH). */
async function karim(s: Shop, extra: Record<string, unknown> = {}, closeTill = false) {
  if (!(await sql(s.db, `select 1 from hri.cash_sessions where register_id = $1 and status = 'open'`, [s.register])).length) {
    await s.caissier('open_cash_session', { p_org: s.org, p_register: s.register, p_opening_float: 0 })
  }
  const { id } = await s.gerant('upsert_customer', { p_org: s.org, p_customer: { name: 'Karim', phone: '0612345678', city: 'Salé', price_level: 'demi_gros', credit_limit: 5000, opening_balance: 100, ...extra } })
  const a = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 5 }], { customer_id: id }))
  const b = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 10 }], { customer_id: id }))
  if (closeTill) await sql(s.db, `update hri.cash_sessions set status = 'closed', closed_at = now() where register_id = $1`, [s.register])
  return { id, a, b }
}

/** Moves a customer's whole history n days back. */
async function age(s: Shop, customer: string, days: number, kind?: string) {
  await sql(s.db, `update hri.customer_ledger set created_at = created_at - make_interval(days => $2) where customer_id = $1 ${kind ? `and kind = '${kind}'` : ''}`, [customer, days])
  if (!kind || kind === 'sale') await sql(s.db, `update hri.sales set created_at = created_at - make_interval(days => $2) where customer_id = $1`, [customer, days])
}

describe('1. the receipt of a payment', () => {
  it('numbers each payment, keeps the balance before and after, the cheque and the tickets it cleared', async () => {
    const s = await makeShop(db)
    const k = await karim(s)
    const p1 = await s.caissier('record_customer_payment', pay(s, k.id, 120))
    expect(p1).toMatchObject({ receipt_no: 1, receipt_code: 'RC-000001', amount: 120, method: 'cash', balance_before: 310, balance_after: 190, balance: 190 })
    expect(p1.customer).toMatchObject({ name: 'Karim', phone: '0612345678' })
    expect(p1.cleared.map((c: any) => [c.ticket_code, c.amount])).toEqual([[null, 100], [k.a.ticket_code, 20]])
    expect(p1.allocations).toEqual([{ ticket_code: null, amount: 100 }, { ticket_code: k.a.ticket_code, amount: 20 }])

    const p2 = await s.caissier('record_customer_payment', pay(s, k.id, 50, { method: 'cheque', cheque: { bank: 'CIH', number: '889900', due_date: '2027-01-10' } }))
    expect(p2).toMatchObject({ receipt_no: 2, method: 'cheque', cheque: { kind: 'cheque', number: '889900', bank: 'CIH', due_date: '2027-01-10' }, balance_before: 190, balance_after: 140 })

    // The same payment sent twice gives back the same receipt.
    const again = await s.caissier('record_customer_payment', { p_org: s.org, p_payment: { ...pay(s, k.id, 120).p_payment, client_uuid: (await sql(db, 'select client_uuid from hri.customer_payments where id = $1', [p1.payment_id]))[0].client_uuid } })
    expect(again).toMatchObject({ duplicate: true, receipt_no: 1 })

    // Printed again from the account's history, by anyone who may see the accounts.
    const st = await s.caissier('customer_statement', { p_org: s.org, p_customer: k.id })
    expect(st.ledger.filter((l: any) => l.kind === 'payment').map((l: any) => l.receipt_code)).toEqual(['RC-000002', 'RC-000001'])
    for (const who of [s.owner, s.gerant, s.caissier]) {
      expect(await who('payment_receipt', { p_org: s.org, p_payment: p1.payment_id })).toMatchObject({ receipt_code: 'RC-000001', balance_before: 310 })
    }
    await refused(s.owner('payment_receipt', { p_org: s.org, p_payment: uuid() }), 'payment_not_found')
    // Another shop's payment stays out of reach.
    const other = await makeShop(db)
    await refused(other.owner('payment_receipt', { p_org: other.org, p_payment: p1.payment_id }), 'payment_not_found')
    await refused(other.owner('payment_receipt', { p_org: s.org, p_payment: p1.payment_id }), 'not_a_member')
    await booksAgree(s)
  })
})

describe('2. the statement of account', () => {
  it('gives the opening balance, each movement with its running balance, and the closing balance of a period', async () => {
    const s = await makeShop(db)
    const k = await karim(s)
    await age(s, k.id, 40)                                // the old book and both tickets: 40 days ago
    const p = await s.caissier('record_customer_payment', pay(s, k.id, 60, { method: 'transfer' }))
    const today = (await sql(db, `select (now() at time zone 'Africa/Casablanca')::date::text as d`))[0].d as string
    const from = (await sql(db, `select ((now() at time zone 'Africa/Casablanca')::date - 7)::text as d`))[0].d as string

    const all = await s.caissier('customer_account', { p_org: s.org, p_customer: k.id })
    expect(all).toMatchObject({ opening: 0, closing: 250, from: null, to: today })
    expect(all.rows.map((r: any) => [r.kind, r.amount, r.balance_after])).toEqual([['opening', 100, 100], ['sale', 70, 170], ['sale', 140, 310], ['payment', -60, 250]])
    expect(all.rows[1].ref).toBe(k.a.ticket_code)
    expect(all.rows[3]).toMatchObject({ ref: p.receipt_code, method: 'transfer', payment_id: p.payment_id })

    const week = await s.gerant('customer_account', { p_org: s.org, p_customer: k.id, p_from: from, p_to: today })
    expect(week).toMatchObject({ opening: 310, closing: 250 })
    expect(week.rows.length).toBe(1)
    // A period with nothing in it: opening = closing = the balance at that time.
    const before = await s.owner('customer_account', { p_org: s.org, p_customer: k.id, p_from: '2020-01-01', p_to: '2020-01-31' })
    expect(before).toMatchObject({ opening: 0, closing: 0, rows: [] })
    await refused(s.owner('customer_account', { p_org: s.org, p_customer: k.id, p_from: today, p_to: from }), 'bad_value')
    // The oldest unpaid day comes with it.
    expect(all.oldest_due).toBe((await sql(db, `select ((now() at time zone 'Africa/Casablanca')::date - 40)::text as d`))[0].d)
  })
})

describe('3. reminders', () => {
  it('keeps who reminded whom and when; a second one the same day needs a confirmation', async () => {
    const s = await makeShop(db)
    const k = await karim(s, { lang: 'ar' })
    const r1 = await s.caissier('record_customer_reminder', { p_org: s.org, p_customer: k.id, p_tone: 'gentle', p_channel: 'whatsapp' })
    expect(r1.last_reminder).toMatchObject({ tone: 'gentle', by_name: 'Youssef' })
    const e = await refused(s.gerant('record_customer_reminder', { p_org: s.org, p_customer: k.id, p_tone: 'firm', p_channel: 'whatsapp' }), 'reminded_today')
    expect(e.detail).toMatchObject({ by: 'Youssef' })
    const r2 = await s.gerant('record_customer_reminder', { p_org: s.org, p_customer: k.id, p_tone: 'firm', p_channel: 'copy', p_confirm: true })
    expect(r2.last_reminder).toMatchObject({ tone: 'firm', by_name: 'Salma', channel: 'copy' })
    const rows = await sql(db, 'select lang, balance::float as balance from hri.customer_reminders where customer_id = $1', [k.id])
    expect(rows).toEqual([{ lang: 'ar', balance: 310 }, { lang: 'ar', balance: 310 }])
    const list = await s.caissier('list_customers', { p_org: s.org })
    expect(list.find((c: any) => c.id === k.id)).toMatchObject({ lang: 'ar', last_reminder: { by_name: 'Salma' } })
    expect((await s.owner('list_audit', { p_org: s.org })).filter((a: any) => a.action === 'customer.reminded').length).toBe(2)

    // Nobody owes nothing; a wrong tone; the language must be French or Arabic.
    await refused(s.caissier('record_customer_reminder', { p_org: s.org, p_customer: s.customers.fatima, p_tone: 'gentle', p_channel: 'whatsapp' }), 'nothing_owed')
    await refused(s.caissier('record_customer_reminder', { p_org: s.org, p_customer: k.id, p_tone: 'angry', p_channel: 'whatsapp' }), 'bad_value')
    await refused(s.gerant('upsert_customer', { p_org: s.org, p_customer: { name: 'X', lang: 'en' } }), 'bad_language')
    // Without the right to take payments, no reminder.
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'payments.collect', p_allowed: false })
    await refused(s.caissier('record_customer_reminder', { p_org: s.org, p_customer: k.id, p_tone: 'gentle', p_channel: 'whatsapp', p_confirm: true }), 'forbidden')
  })
})

describe('4. the collecting round', () => {
  it('lists debtors by oldest debt, splits the debt by age, and shows the cheques and effets due this week', async () => {
    const s = await makeShop(db)
    const k = await karim(s)
    await age(s, k.id, 100, 'opening')                     // the paper book: over 90 days
    await sql(db, `update hri.sales set created_at = created_at - interval '45 days' where id = $1`, [k.a.id])
    const n = await s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 5 }], { customer_id: s.customers.ahmed }))
    expect(n.ticket_code).toBeTruthy()
    await s.gerant('upsert_customer', { p_org: s.org, p_customer: { id: s.customers.ahmed, name: 'Ahmed (détail)', phone: '0600000001', city: 'Rabat', price_level: 'detail', credit_limit: 500 } })
    // An effet from Karim due in 3 days.
    await s.caissier('record_customer_payment', pay(s, k.id, 30, { method: 'effet', register_id: null, effet: { bank: 'BMCE', number: 'LCN-5521', due_date: (await sql(db, `select ((now() at time zone 'Africa/Casablanca')::date + 3)::text as d`))[0].d } }))

    const r = await s.gerant('collect_round', { p_org: s.org })
    expect(r.debtors.map((d: any) => d.name)).toEqual(['Karim', 'Ahmed (détail)'])
    const kr = r.debtors[0]
    expect(kr).toMatchObject({ balance: 280, d90p: 70, d60: 70, d30: 140, d90: 0, days: 100 })
    expect(r.totals).toMatchObject({ count: 2, balance: 320, d30: 180, d60: 70, d90: 0, d90p: 70 })
    expect(r.cities.sort()).toEqual(['Rabat', 'Salé'])
    expect(r.due_week.map((c: any) => [c.kind, c.number, c.customer_name])).toEqual([['effet', 'LCN-5521', 'Karim']])

    const rabat = await s.gerant('collect_round', { p_org: s.org, p_city: 'rabat' })
    expect(rabat.debtors.map((d: any) => d.name)).toEqual(['Ahmed (détail)'])
    expect(rabat.due_week).toEqual([])
    // A caissier sees the debtors, not the cheques.
    const c = await s.caissier('collect_round', { p_org: s.org })
    expect(c.debtors.length).toBe(2)
    expect(c.due_week).toBeNull()
    await booksAgree(s)
  })
})

describe('5. effets from customers', () => {
  it('are kept with the cheques, and have the same life: in hand, deposited, paid, or bounced and back into the debt', async () => {
    const s = await makeShop(db, { openTill: false })
    const k = await karim(s, {}, true)
    await refused(s.caissier('record_customer_payment', pay(s, k.id, 100, { method: 'effet', effet: { bank: 'BP' } })), 'cheque_details_required')
    const p = await s.caissier('record_customer_payment', pay(s, k.id, 150, { method: 'effet', effet: { bank: 'Banque Populaire', number: 'LCN-0042', due_date: '2027-02-28' } }))
    expect(p).toMatchObject({ method: 'effet', cheque: { kind: 'effet', number: 'LCN-0042', status: 'holding' }, balance_after: 160 })
    const list = await s.gerant('list_cheques', { p_org: s.org })
    const eff = list.find((c: any) => c.number === 'LCN-0042')
    expect(eff).toMatchObject({ kind: 'effet', status: 'holding', customer_name: 'Karim', amount: 150 })
    await refused(s.caissier('set_cheque_status', { p_org: s.org, p_cheque: eff.id, p_status: 'deposited' }), 'forbidden')
    await s.gerant('set_cheque_status', { p_org: s.org, p_cheque: eff.id, p_status: 'deposited' })
    await s.gerant('set_cheque_status', { p_org: s.org, p_cheque: eff.id, p_status: 'bounced' })
    expect(await balanceOf(s, k.id)).toBe(310)
    const acc = await s.gerant('customer_account', { p_org: s.org, p_customer: k.id })
    expect(acc.rows.at(-1)).toMatchObject({ kind: 'cheque_bounced', ref: 'LCN-0042', amount: 150 })
    expect((await s.gerant('payment_receipt', { p_org: s.org, p_payment: p.payment_id })).status).toBe('bounced')
    await booksAgree(s)
  })
})

describe('6. no till needed but for cash, and the rights in the database', () => {
  it('takes a cheque, an effet, a transfer or a card with no till day open, and refuses only cash', async () => {
    const s = await makeShop(db, { openTill: false })
    const k = await karim(s, {}, true)
    await refused(s.caissier('record_customer_payment', pay(s, k.id, 10)), 'no_open_session')
    await refused(s.caissier('record_customer_payment', pay(s, k.id, 10, { register_id: null })), 'no_open_session')
    await s.caissier('record_customer_payment', pay(s, k.id, 10, { method: 'transfer' }))
    await s.caissier('record_customer_payment', pay(s, k.id, 10, { method: 'card', register_id: null }))
    await s.gerant('record_customer_payment', pay(s, k.id, 10, { method: 'cheque', cheque: { number: '1', due_date: '2027-01-01' } }))
    await s.owner('record_customer_payment', pay(s, k.id, 10, { method: 'effet', register_id: null, effet: { number: 'L2', due_date: '2027-01-01' } }))
    expect(await balanceOf(s, k.id)).toBe(270)
    expect(await sql(db, `select count(*)::int as n from hri.cash_movements where org_id = $1`, [s.org])).toEqual([{ n: 0 }])
    await booksAgree(s)
  })

  it('decides the right to take payments and to see the accounts in the database', async () => {
    const s = await makeShop(db)
    const k = await karim(s)
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'payments.collect', p_allowed: false })
    await refused(s.caissier('record_customer_payment', pay(s, k.id, 10)), 'forbidden')
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'customers.view', p_allowed: false })
    for (const [fn, args] of [
      ['list_customers', {}], ['customer_statement', { p_customer: k.id }], ['customer_account', { p_customer: k.id }],
      ['collect_round', {}], ['payment_receipt', { p_payment: uuid() }],
    ] as const) await refused(s.caissier(fn, { p_org: s.org, ...args }), 'forbidden')
    // The gérant and the owner keep both.
    await s.gerant('record_customer_payment', pay(s, k.id, 10))
    expect((await s.owner('collect_round', { p_org: s.org })).debtors.length).toBe(1)
  })
})
