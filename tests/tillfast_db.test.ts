// Faster till moments, in the database: closing with a note-by-note count (to the centime, refusals, rights,
// tomorrow's float), and a sale that also pays part of the older debt in one go.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { balanceOf, booksAgree, freshDb, makeShop, refused, sale, sql, uuid } from './helpers'

let db: PGlite
beforeAll(async () => { db = await freshDb() }, 120_000)
afterAll(async () => { await db?.close() })

const sessionOf = async (s: { db: PGlite; register: string }) =>
  (await sql<{ id: string }>(s.db, `select id from hri.cash_sessions where register_id = $1 and status = 'open'`, [s.register]))[0].id

describe('closing with the notes and coins counted', () => {
  it('adds the count up to the centime, keeps it with the day and closes as before', async () => {
    const s = await makeShop(db)                                         // opened with 200 by the caissier
    await s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 3 }], { payments: [{ method: 'cash', amount: 24 }] }))
    await s.caissier('create_sale', sale(s, [{ product_id: s.products.lentils, qty: 0.75 }], { payments: [{ method: 'cash', amount: 10.5 }] }))
    const id = await sessionOf(s)
    // 200 + 24 + 10.50 = 234.50 expected. Counted: 1×200 + 1×20 + 1×10 + 2×2 + 1×0.50 = 234.50
    const detail = [
      { value: 200, count: 1 }, { value: 100, count: 0 }, { value: 20, count: 1 }, { value: 10, count: 1 },
      { value: 2, count: 2 }, { value: 0.5, count: 1 }, { value: 0.2, count: 0 },
    ]
    const z = await s.caissier('close_cash_session_counted', { p_org: s.org, p_session: id, p_count: { detail, keep: 200 }, p_note: 'Soir' })
    expect(z).toMatchObject({ status: 'closed', z_no: 1, expected_cash: 234.5, counted_cash: 234.5, difference: 0, note: 'Soir' })
    expect(z.count).toEqual({
      by_note: true, counted: 234.5, keep: 200, deposit: 34.5,
      lines: [
        { value: 200, count: 1, amount: 200 }, { value: 20, count: 1, amount: 20 }, { value: 10, count: 1, amount: 10 },
        { value: 2, count: 2, amount: 4 }, { value: 0.5, count: 1, amount: 0.5 },
      ],
    })
    const [row] = await sql<any>(db, 'select counted_cash, kept_float, count_detail from hri.cash_sessions where id = $1', [id])
    expect([Number(row.counted_cash), Number(row.kept_float), row.count_detail.length]).toEqual([234.5, 200, 5])
    // The manager sees it in Journées & chèques; the caissier does not.
    expect((await s.gerant('cash_session_count', { p_org: s.org, p_session: id })).count.deposit).toBe(34.5)
    expect((await s.owner('cash_session_count', { p_org: s.org, p_session: id })).count.lines).toHaveLength(5)
    await refused(s.caissier('cash_session_count', { p_org: s.org, p_session: id }), 'forbidden')
    // The next day opens with what was left in the drawer.
    expect(await s.caissier('till_next_float', { p_org: s.org, p_register: s.register })).toEqual({ keep: 200 })
  })

  it('gets the small coins right: no float error on many 10 and 5 centimes', async () => {
    const s = await makeShop(db)
    const id = await sessionOf(s)
    // 200 float; counted 3×0.10 + 7×0.20 + 9×0.05 + 1×100 + 99×1 = 0.30 + 1.40 + 0.45 + 100 + 99 = 201.15
    const detail = [{ value: 0.1, count: 3 }, { value: 0.2, count: 7 }, { value: 0.05, count: 9 }, { value: 100, count: 1 }, { value: 1, count: 99 }]
    const z = await s.caissier('close_cash_session_counted', { p_org: s.org, p_session: id, p_count: { detail } })
    expect(z).toMatchObject({ counted_cash: 201.15, difference: 1.15 })
    expect(z.count).toMatchObject({ by_note: true, keep: null, deposit: null })
    expect(z.count.lines.map((l: any) => l.value)).toEqual([100, 1, 0.2, 0.1, 0.05])
    // The gap is in the journal, as with a typed total.
    const audit = await s.owner('list_audit', { p_org: s.org })
    expect(audit.find((a: any) => a.action === 'cash.difference' && a.entity_id === id).data).toMatchObject({ expected: 200, counted: 201.15, difference: 1.15 })
  })

  it('still closes with one typed total, with or without a float for tomorrow', async () => {
    const s = await makeShop(db)
    const id = await sessionOf(s)
    const z = await s.caissier('close_cash_session_counted', { p_org: s.org, p_session: id, p_count: { detail: null, counted: 180, keep: 150 } })
    expect(z).toMatchObject({ counted_cash: 180, difference: -20 })
    expect(z.count).toEqual({ by_note: false, lines: [], counted: 180, keep: 150, deposit: 30 })
    // A day closed with nothing more than a total keeps no count, as before.
    const next = (await s.caissier('open_cash_session', { p_org: s.org, p_register: s.register, p_opening_float: 150 })).session_id
    const z2 = await s.caissier('close_cash_session_counted', { p_org: s.org, p_session: next, p_count: { counted: 150 } })
    expect(z2.count).toBeNull()
    expect(await s.caissier('till_next_float', { p_org: s.org, p_register: s.register })).toEqual({ keep: null })
    // The old way of closing is untouched.
    const third = (await s.caissier('open_cash_session', { p_org: s.org, p_register: s.register, p_opening_float: 0 })).session_id
    expect(await s.caissier('close_cash_session', { p_org: s.org, p_session: third, p_counted_cash: 0 })).toMatchObject({ z_no: 3, difference: 0 })
  })

  it('refuses a count that is not one, and leaves the day open', async () => {
    const s = await makeShop(db)
    const id = await sessionOf(s)
    const close = (p_count: unknown) => s.caissier('close_cash_session_counted', { p_org: s.org, p_session: id, p_count })
    await refused(close({ detail: [{ value: 25, count: 1 }] }), 'cash_count_bad')                     // no 25 DH note
    await refused(close({ detail: [{ value: 0.01, count: 1 }] }), 'cash_count_bad')                   // no 1 centime coin in use
    await refused(close({ detail: [{ value: 10, count: 1.5 }] }), 'cash_count_bad')                   // half a coin
    await refused(close({ detail: [{ value: 10, count: -1 }] }), 'cash_count_bad')
    await refused(close({ detail: [{ value: 10, count: 1 }, { value: 10, count: 2 }] }), 'cash_count_bad')   // the same line twice
    await refused(close({ detail: [{ value: '10', count: 1 }] }), 'cash_count_bad')
    await refused(close({ detail: 'beaucoup' }), 'cash_count_bad')
    await refused(close(null), 'cash_count_bad')
    await refused(close({}), 'bad_amount')
    await refused(close({ counted: -5 }), 'bad_amount')
    const e = await refused(close({ detail: [{ value: 100, count: 2 }], counted: 210 }), 'cash_count_mismatch')
    expect(e.detail).toMatchObject({ total: 200 })
    await refused(close({ detail: [{ value: 100, count: 2 }], keep: 250 }), 'keep_over_counted')
    await refused(close({ counted: 100, keep: -1 }), 'bad_amount')
    await refused(close({ counted: 100, keep: 'tout' }), 'bad_amount')
    const [row] = await sql<any>(db, 'select status, count_detail, kept_float from hri.cash_sessions where id = $1', [id])
    expect(row).toEqual({ status: 'open', count_detail: null, kept_float: null })
  })

  it('follows the closing rights: own day for a caissier, any day for a manager, nothing for an outsider', async () => {
    const s = await makeShop(db)
    const id = await sessionOf(s)
    const other = await makeShop(db)
    await refused(other.owner('close_cash_session_counted', { p_org: s.org, p_session: id, p_count: { counted: 200 } }), 'not_a_member')
    await refused(other.owner('cash_session_count', { p_org: s.org, p_session: id }), 'not_a_member')
    await refused(other.owner('till_next_float', { p_org: s.org, p_register: s.register }), 'not_a_member')
    // The gérant's own day cannot be closed by the caissier.
    await s.caissier('close_cash_session_counted', { p_org: s.org, p_session: id, p_count: { counted: 200 } })
    const g = (await s.gerant('open_cash_session', { p_org: s.org, p_register: s.register, p_opening_float: 50 })).session_id
    await refused(s.caissier('close_cash_session_counted', { p_org: s.org, p_session: g, p_count: { detail: [{ value: 50, count: 1 }] } }), 'forbidden')
    const z = await s.owner('close_cash_session_counted', { p_org: s.org, p_session: g, p_count: { detail: [{ value: 50, count: 1 }], keep: 50 } })
    expect(z).toMatchObject({ difference: 0, count: { deposit: 0 } })
    await refused(s.owner('close_cash_session_counted', { p_org: s.org, p_session: g, p_count: { counted: 50 } }), 'session_already_closed')
    // A shop that lets its caissiers see every till lets them read the count too.
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'cash.manage', p_allowed: true })
    expect((await s.caissier('cash_session_count', { p_org: s.org, p_session: g })).count.keep).toBe(50)
  })
})

describe('a sale that also pays part of the older debt', () => {
  it('records the sale and the payment together, through the usual functions', async () => {
    const s = await makeShop(db)
    // Ahmed owes 80 from an earlier ticket on credit.
    await s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 10 }], { customer_id: s.customers.ahmed }))
    expect(await balanceOf(s, s.customers.ahmed)).toBe(80)
    const before = (await s.gerant('cash_session_summary', { p_org: s.org, p_session: await sessionOf(s) })).expected_cash
    // He buys tea for 15, hands 100 and asks for 50 to go on his debt: the ticket is paid with 50, 35 change.
    const r = await s.caissier('create_sale_with_payment', {
      p_org: s.org,
      p_sale: sale(s, [{ product_id: s.products.tea, qty: 1 }], { customer_id: s.customers.ahmed, payments: [{ method: 'cash', amount: 50 }] }).p_sale,
      p_payment: { client_uuid: uuid(), amount: 50 },
    })
    expect(r).toMatchObject({ total: 15, change_given: 35, credit_amount: 0 })
    expect(r.versement).toMatchObject({ amount: 50, balance_before: 80, balance_after: 30, balance: 30, method: 'cash' })
    expect(r.versement.receipt_code).toBeTruthy()
    expect(await balanceOf(s, s.customers.ahmed)).toBe(30)
    // Into the drawer: 15 for the tea and 50 for the debt.
    const after = await s.gerant('cash_session_summary', { p_org: s.org, p_session: await sessionOf(s) })
    expect(after.expected_cash).toBe(before + 65)
    expect(after.debt_payments_by_method).toEqual({ cash: 50 })
    await booksAgree(s)
  })

  it('is both or neither, and refuses what makes no sense', async () => {
    const s = await makeShop(db)
    await s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 10 }], { customer_id: s.customers.ahmed }))
    const count = async () => Number((await sql<{ n: string }>(db, 'select count(*) as n from hri.sales where org_id = $1', [s.org]))[0].n)
    const n0 = await count()
    const go = (extra: Record<string, unknown>, amount: unknown = 20) => s.caissier('create_sale_with_payment', {
      p_org: s.org, p_sale: sale(s, [{ product_id: s.products.tea, qty: 1 }], { customer_id: s.customers.ahmed, payments: [{ method: 'cash', amount: 15 }], ...extra }).p_sale,
      p_payment: { client_uuid: uuid(), amount },
    })
    // More than the debt: the payment is refused, so the sale is not kept either.
    await refused(go({}, 500), 'payment_exceeds_balance')
    // A ticket left on credit cannot pay old credit at the same time.
    await refused(go({ payments: [] }), 'bad_value')
    await refused(go({ customer_id: null }), 'customer_not_found')
    await refused(go({}, '20'), 'bad_amount')
    expect(await count()).toBe(n0)
    expect(await balanceOf(s, s.customers.ahmed)).toBe(80)
    // A caissier whose shop took the right to take payments away cannot.
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'payments.collect', p_allowed: false })
    await refused(go({}), 'forbidden')
    await refused(s.caissier('record_customer_payment', { p_org: s.org, p_payment: { client_uuid: uuid(), customer_id: s.customers.ahmed, amount: 10, method: 'cash', register_id: s.register } }), 'forbidden')
    expect(await count()).toBe(n0)
    // A retry of the same visit is saved once.
    const p = { p_org: s.org, p_sale: sale(s, [{ product_id: s.products.tea, qty: 1 }], { customer_id: s.customers.ahmed, payments: [{ method: 'cash', amount: 35 }] }).p_sale, p_payment: { client_uuid: uuid(), amount: 20 } }
    const first = await s.gerant('create_sale_with_payment', p)
    const again = await s.gerant('create_sale_with_payment', p)
    expect(again.id).toBe(first.id)
    expect(again.versement.receipt_code).toBe(first.versement.receipt_code)
    expect(await balanceOf(s, s.customers.ahmed)).toBe(60)
    await booksAgree(s)
  })
})
