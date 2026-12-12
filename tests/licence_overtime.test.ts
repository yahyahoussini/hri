// A licence that ends in the middle of a rush: the till day open at the end may finish (selling, a customer's
// payment, closing the day), at most 12 hours after the end; a new till day is refused, and so is everything else.
// The same rule holds on the shop's own computer, whose database runs the same migrations (last test).
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { freshDb, makeShop, refused, sale, sql, uuid, type Shop } from './helpers'
import { readConfig } from '../src/lib/config'
import { openLocalShop } from '../src/lib/local/shop'
import { memoryVault } from '../src/lib/local/vault'

let db: PGlite
beforeAll(async () => { db = await freshDb() }, 120_000)

const line = (s: Shop) => [{ product_id: s.products.tea, qty: 1 }]
const cash = (n: number) => ({ payments: [{ method: 'cash', amount: n }] })
const session = async (s: Shop) => (await sql<{ id: string }>(s.db, `select id from hri.cash_sessions where org_id = $1 and status = 'open'`, [s.org]))[0]?.id

/** The trial ended `endedH` hours ago; the open till day was opened `openedH` hours ago. */
async function trialEnded(s: Shop, endedH: number, openedH: number) {
  await sql(s.db, `update hri.organizations set status = 'trial', licence_kind = 'trial', trial_ends_at = now() - make_interval(hours => $2) where id = $1`, [s.org, endedH])
  await sql(s.db, `update hri.cash_sessions set opened_at = now() - make_interval(hours => $2) where org_id = $1 and status = 'open'`, [s.org, openedH])
}

describe('a trial that ends while a till day is open', () => {
  let s: Shop
  beforeAll(async () => { s = await makeShop(db); await trialEnded(s, 1, 3) })

  it('lets that till day go on: sales, a payment on a debt, and says until when', async () => {
    expect((await sql(s.db, `select hri.licence_state($1) as st`, [s.org]))[0].st).toBe('trial_ended')
    const t = await s.caissier('create_sale', sale(s, line(s), cash(15)))
    expect(t.total).toBe(15)
    await s.caissier('create_sale', sale(s, line(s), { customer_id: s.customers.ahmed }))
    const p = await s.caissier('record_customer_payment', { p_org: s.org, p_payment: { client_uuid: uuid(), customer_id: s.customers.ahmed, amount: 15, method: 'cash', register_id: s.register } })
    expect(p.amount).toBe(15)
    const o = await s.caissier('licence_overtime', { p_org: s.org })
    expect(Date.parse(o.until)).toBeGreaterThan(Date.now() + 10 * 3_600_000)
  })

  it('refuses everything else, as an ended trial does', async () => {
    await refused(s.gerant('upsert_customer', { p_org: s.org, p_customer: { name: 'Nouveau client' } }), 'trial_ended')
    await refused(s.gerant('upsert_product', { p_org: s.org, p_product: { name: 'Nouveau produit', price_detail: 5 } }), 'trial_ended')
  })

  it('closes the day, then refuses a new day and any sale', async () => {
    const z = await s.caissier('close_cash_session', { p_org: s.org, p_session: await session(s), p_counted_cash: 1000 })
    expect(z.z_no).toBeGreaterThan(0)
    await refused(s.caissier('open_cash_session', { p_org: s.org, p_register: s.register, p_opening_float: 0 }), 'trial_ended')
    await refused(s.caissier('create_sale', sale(s, line(s), cash(15))), 'trial_ended')
    expect((await s.caissier('licence_overtime', { p_org: s.org })).until).toBeNull()
  })
})

describe('the limits of the extra time', () => {
  it('ends 12 hours after the end, even with the day still open', async () => {
    const s = await makeShop(db)
    await trialEnded(s, 13, 15)
    await refused(s.caissier('create_sale', sale(s, line(s), cash(15))), 'trial_ended')
    expect((await s.caissier('licence_overtime', { p_org: s.org })).until).toBeNull()
  })

  it('does not count a till day opened after the end (no new day by the back door)', async () => {
    const s = await makeShop(db, { openTill: false })
    await sql(s.db, `update hri.organizations set status = 'trial', trial_ends_at = now() - interval '2 hours' where id = $1`, [s.org])
    await refused(s.caissier('open_cash_session', { p_org: s.org, p_register: s.register, p_opening_float: 0 }), 'trial_ended')
    // Even written straight into the table, a new day is refused.
    await expect(sql(s.db, `insert into hri.cash_sessions (org_id, store_id, register_id, opened_by) values ($1, $2, $3, $4)`, [s.org, s.store, s.register, s.caissierId]))
      .rejects.toThrow(/trial_ended/)
  })

  it('works the same for a paid licence past its days of grace', async () => {
    const s = await makeShop(db)
    await sql(s.db, `update hri.organizations set status = 'active', licence_kind = 'yearly', licence_grace_days = 7,
      licence_until = now() - interval '7 days' - interval '2 hours' where id = $1`, [s.org])
    await sql(s.db, `update hri.cash_sessions set opened_at = now() - interval '7 days' - interval '3 hours' where org_id = $1 and status = 'open'`, [s.org])
    expect((await sql(s.db, `select hri.licence_state($1) as st`, [s.org]))[0].st).toBe('ended')
    await s.caissier('create_sale', sale(s, line(s), cash(15)))
    await refused(s.gerant('upsert_customer', { p_org: s.org, p_customer: { name: 'Nouveau client' } }), 'licence_ended')
    await s.caissier('close_cash_session', { p_org: s.org, p_session: await session(s), p_counted_cash: 0 })
    await refused(s.caissier('open_cash_session', { p_org: s.org, p_register: s.register, p_opening_float: 0 }), 'licence_ended')
  })

  it('gives nothing to a licence stopped by the seller', async () => {
    const s = await makeShop(db)
    await trialEnded(s, 1, 3)
    await sql(s.db, `update hri.organizations set status = 'suspended' where id = $1`, [s.org])
    await refused(s.caissier('create_sale', sale(s, line(s), cash(15))), 'org_suspended')
  })

  it('changes nothing for a shop whose licence runs', async () => {
    const s = await makeShop(db)
    expect((await s.caissier('licence_overtime', { p_org: s.org })).until).toBeNull()
    await s.caissier('create_sale', sale(s, line(s), cash(15)))
  })
})

describe('on the shop’s own computer', () => {
  it('follows the same rule', async () => {
    const shop = await openLocalShop(readConfig({ mode: 'local', storage: 'memory' }), { dataDir: undefined, vault: memoryVault() })
    const { org_id: org } = await shop.createShop({ name: 'Hri Rush', city: 'Oujda', phone: '', owner: 'Hassan', pin: '1234' })
    const reg = (await shop.rpc('my_context')).memberships[0].registers[0].id
    const product = (await shop.rpc('upsert_product', { p_org: org, p_product: { name: 'Thé', price_detail: 10, track_stock: false } })).id
    await shop.rpc('open_cash_session', { p_org: org, p_register: reg, p_opening_float: 0 })
    await shop.db.query(`update hri.organizations set trial_ends_at = now() - interval '1 hour' where id = $1`, [org])
    await shop.db.query(`update hri.cash_sessions set opened_at = now() - interval '2 hours' where org_id = $1`, [org])
    const sell = () => shop.rpc('create_sale', { p_org: org, p_sale: { client_uuid: crypto.randomUUID(), register_id: reg, lines: [{ product_id: product, qty: 1 }], payments: [{ method: 'cash', amount: 10 }] } })
    await sell()
    await refused(shop.rpc('upsert_customer', { p_org: org, p_customer: { name: 'Client' } }), 'trial_ended')
    await shop.close()
  })
})
