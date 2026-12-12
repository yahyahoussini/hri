// Round 3 fixes (misc3) in the database and in plain functions: payments in the journal, Arabic amounts.
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { freshDb, makeShop, sale, sql, uuid, type Shop } from './helpers'

let db: PGlite
let s: Shop
beforeAll(async () => {
  db = await freshDb()
  s = await makeShop(db, { openTill: true })
}, 120_000)

describe('1. a customer payment writes a journal line', () => {
  it('one line per payment, with who, customer, amount, method and receipt; the chain stays intact', async () => {
    const { id } = await s.gerant('upsert_customer', { p_org: s.org, p_customer: { name: 'Hanout Brahim', credit_limit: 5000, opening_balance: 300 } })
    await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 2 }], { customer_id: id }))
    const before = (await sql(db, `select count(*)::int as n from hri.audit_log where org_id = $1 and action = 'customer.payment'`, [s.org]))[0].n
    const p = await s.caissier('record_customer_payment', { p_org: s.org, p_payment: { client_uuid: uuid(), customer_id: id, amount: 120, method: 'cash', register_id: s.register } })
    const rows = await sql(db, `select user_id, entity, entity_id, data from hri.audit_log where org_id = $1 and action = 'customer.payment' order by id`, [s.org])
    expect(rows.length).toBe(before + 1)
    const last = rows.at(-1)
    expect(last.user_id).toBe(s.caissierId)
    expect(last.entity).toBe('customer_payment')
    expect(last.entity_id).toBe(p.payment_id)
    expect(last.data).toMatchObject({ customer: 'Hanout Brahim', customer_id: id, amount: 120, method: 'cash' })
    expect(String(last.data.receipt_no)).toMatch(/\S/)

    // An effet is named as such; a repeated call (same client_uuid) writes nothing more.
    const c = uuid()
    const call = { p_org: s.org, p_payment: { client_uuid: c, customer_id: id, amount: 50, method: 'effet', effet: { number: 'LCN-1', due_date: '2027-02-01' } } }
    await s.caissier('record_customer_payment', call)
    await s.caissier('record_customer_payment', call)
    const after = await sql(db, `select data from hri.audit_log where org_id = $1 and action = 'customer.payment' order by id`, [s.org])
    expect(after.length).toBe(before + 2)
    expect(after.at(-1).data.method).toBe('effet')

    const chain = (await sql(db, 'select hri.audit_check($1) as r', [s.org]))[0].r
    expect(chain).toMatchObject({ ok: true, broken_id: null })
    // The journal the screen reads lists it, newest first.
    const list = await s.owner('list_audit', { p_org: s.org, p_limit: 5 })
    expect(list[0].action).toBe('customer.payment')
  })
})
