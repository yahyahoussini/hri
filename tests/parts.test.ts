// The parts of the program a client bought, and where their licence stands.
// A part that is off belongs to nobody, the owner included; a licence that has
// ended makes the shop read only without ever hiding its figures.
import { beforeAll, describe, expect, it } from 'vitest'
import { as, freshDb, makeShop, refused, sale, sql, uuid, type Shop } from './helpers'

let s: Shop
beforeAll(async () => { s = await makeShop(await freshDb(), { openTill: false }) })

const apply = (licence: Record<string, unknown>) =>
  sql(s.db, 'select hri.apply_licence($1, $2::jsonb) as r', [s.org, JSON.stringify(licence)])
const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10)
const mine = async (who = s.owner) => (await who('my_context')).memberships[0]

describe('parts switched per client', () => {
  it('a shop on trial has every part', async () => {
    const m = await mine()
    expect(m.modules).toEqual(['till', 'credit', 'stock', 'purchases', 'charges', 'staff', 'reports', 'backup'])
    expect(m.licence).toMatchObject({ state: 'trial', kind: 'trial', max_registers: 1 })
    const [{ n }] = await sql<{ n: number }>(s.db, 'select count(*)::int as n from hri.permissions')
    expect(m.permissions).toHaveLength(n)   // every right there is, whatever parts add later
  })

  it('a licence turns parts off, for the owner too', async () => {
    await apply({ id: 'L-1', client: 'Hri Test', kind: 'yearly', until: day(200), modules: ['credit', 'stock'], tills: 2 })
    const m = await mine()
    expect(m.modules).toEqual(['till', 'credit', 'stock'])
    expect(m.licence).toMatchObject({ state: 'ok', kind: 'yearly', id: 'L-1', client: 'Hri Test', max_registers: 2 })
    expect(m.org_status).toBe('active')
    expect(m.permissions).not.toContain('purchases.manage')
    expect(m.permissions).not.toContain('expenses.manage')
    expect(m.permissions).not.toContain('staff.manage')
    expect(m.permissions).not.toContain('reports.periods')
    expect(m.permissions).toContain('stock.manage')
    const e = await refused(s.owner('list_suppliers', { p_org: s.org }), 'module_off')
    expect(e.detail).toMatchObject({ module: 'purchases' })
    await refused(s.gerant('record_expense', { p_org: s.org, p_expense: { category: 'other', amount: 10 } }), 'module_off')
    // What the shop did not buy is not offered in the rights table either.
    const matrix = await s.owner('role_matrix', { p_org: s.org })
    expect(matrix.map((r: any) => r.key)).not.toContain('purchases.manage')
    expect(matrix.map((r: any) => r.key)).toContain('stock.manage')
    // A right of a missing part cannot be approved by PIN either.
    expect((await mine(s.gerant)).permissions).not.toContain('purchases.manage')
  })

  it('the core part cannot be switched off', async () => {
    await apply({ id: 'L-2', kind: 'lifetime', modules: [] })
    const m = await mine()
    expect(m.modules).toEqual(['till'])
    expect(m.licence).toMatchObject({ state: 'ok', kind: 'lifetime', until: null })
    expect(m.permissions).toContain('sales.create')
    expect(m.permissions).not.toContain('customers.view')
    await s.owner('open_cash_session', { p_org: s.org, p_register: s.register, p_opening_float: 0 })
    const t = await s.owner('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 1 }], { payments: [{ method: 'cash', amount: 100 }] }))
    expect(t.ticket_no).toBeGreaterThan(0)
    // Without the credit part a ticket cannot go on a customer's account.
    await expect(s.owner('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 1 }], { customer_id: s.customers.ahmed, payments: [] }))).rejects.toThrow(/hri:/)
  })

  it('the licence limits the number of tills', async () => {
    await apply({ id: 'L-3', kind: 'lifetime', tills: 2 })
    expect((await mine()).modules).toHaveLength(8)   // no list of parts = everything
    await s.owner('upsert_register', { p_org: s.org, p_register: { name: 'Caisse 2', store_id: s.store, warehouse_id: s.warehouse } })
    const e = await refused(s.owner('upsert_register', { p_org: s.org, p_register: { name: 'Caisse 3', store_id: s.store, warehouse_id: s.warehouse } }), 'till_limit')
    expect(e.detail).toMatchObject({ max: 2 })
  })
})

describe('the life of a licence', () => {
  const sellOne = () => s.owner('create_sale', sale(s, [{ product_id: s.products.oil, qty: 1 }], { payments: [{ method: 'cash', amount: 50 }] }))

  it('a subscription inside its period works', async () => {
    await apply({ id: 'S-1', kind: 'monthly', until: day(10) })
    expect((await mine()).licence.state).toBe('ok')
    await sellOne()
  })

  it('after the period there are a few days of grace, then the shop is read only', async () => {
    await apply({ id: 'S-1', kind: 'monthly', until: day(-3), grace: 7 })
    expect((await mine()).licence).toMatchObject({ state: 'grace', grace_days: 7 })
    await sellOne()
    await apply({ id: 'S-1', kind: 'monthly', until: day(-9), grace: 7 })
    expect((await mine()).licence.state).toBe('ended')
    await refused(sellOne(), 'licence_ended')
    // Reading never stops: the figures are the client's own.
    expect((await s.owner('list_sales', { p_org: s.org })).length).toBeGreaterThan(0)
    expect((await s.owner('dashboard_summary', { p_org: s.org })).days).toHaveLength(7)
  })

  it('renewing opens it again at once', async () => {
    await apply({ id: 'S-1', kind: 'yearly', until: day(365) })
    expect((await mine()).licence).toMatchObject({ state: 'ok', kind: 'yearly' })
    await sellOne()
  })

  it('a trial code sets the end of the trial', async () => {
    await apply({ id: 'T-1', kind: 'trial', until: day(-1) })
    expect((await mine()).licence.state).toBe('trial_ended')
    await refused(sellOne(), 'trial_ended')
    await apply({ id: 'T-1', kind: 'trial', until: day(5) })
    expect((await mine()).licence.state).toBe('trial')
    await sellOne()
  })

  it('refuses a licence it cannot read, and leaves the old one in place', async () => {
    await expect(apply({ kind: 'weekly', until: day(5) })).rejects.toThrow('hri:licence_invalid')
    await expect(apply({ kind: 'monthly' })).rejects.toThrow('hri:licence_invalid')
    expect((await mine()).licence).toMatchObject({ state: 'trial', id: 'T-1' })
  })

  it('cannot be written by the app itself', async () => {
    await expect(s.db.exec(`set local role authenticated; select hri.apply_licence('${s.org}', '{"kind":"lifetime"}')`)).rejects.toThrow()
    await s.db.exec('reset role')
    await expect(as(s.db, s.ownerId)('apply_licence', { p_org: s.org, p_licence: { kind: 'lifetime' } })).rejects.toThrow()
    expect((await mine()).licence.kind).toBe('trial')
  })
})

describe('shop settings', () => {
  it('keeps the closing hour, the report addresses and the ticket footer', async () => {
    await s.owner('update_org_settings', { p_org: s.org, p_settings: {
      closing_time: '22:30', report_email: 'patron@hri.example', report_whatsapp: '0661000000', ticket_footer: 'Merci de votre visite', address: '12 rue du Souk' } })
    expect((await mine()).settings).toMatchObject({
      closing_time: '22:30', report_email: 'patron@hri.example', report_whatsapp: '0661000000', ticket_footer: 'Merci de votre visite', address: '12 rue du Souk' })
    const e = await refused(s.owner('update_org_settings', { p_org: s.org, p_settings: { closing_time: '25:00' } }), 'bad_value')
    expect(e.detail).toMatchObject({ field: 'closing_time' })
    await refused(s.owner('update_org_settings', { p_org: s.org, p_settings: { report_email: 'not an address' } }), 'bad_value')
    expect(uuid()).toHaveLength(36)
  })
})
