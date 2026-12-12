// The back office's rules, straight on its database: accounts and roles, contracts and renewals,
// what is owed and what is late, licence codes kept in step with the contract, the stopped list, the journal.
import { beforeAll, describe, expect, it } from 'vitest'
import { DEMO_PUBLIC_KEY } from '../src/lib/licenceDemoKey'
import { addClient, freshBo, hashOf, newUuid, refused, ROUNDS, SALT, setDay, type Bo } from '../backoffice/testing/helpers'

const ALL = ['credit', 'stock', 'purchases', 'charges', 'staff', 'reports', 'backup']
const CODE = `HRI1.${'x'.repeat(60)}.${'y'.repeat(40)}`
const monthly = (more: Record<string, unknown> = {}) => ({ kind: 'monthly', price: 300, started_on: '2027-01-01', grace_days: 7, tills: 1, modules: ALL, ...more })

describe('first start and sign-in', () => {
  let bo: Bo
  beforeAll(async () => { bo = await freshBo() })

  it('has one owner and refuses a second first start', async () => {
    const s = await bo.call('bo_state')
    expect(s).toMatchObject({ has_owner: true, has_key: false, demo_key: false })
    await refused(bo.call('bo_setup_owner', { p_name: 'Autre', p_email: 'x@hri.example', p_salt: SALT, p_iterations: ROUNDS, p_hash: hashOf('d') }), 'bo_already_set_up')
  })

  it('gives the salt, signs in, and never says whether an address exists', async () => {
    const known = await bo.call('bo_sign_in_start', { p_email: 'VENDEUR@hri.example' })
    expect(known).toEqual({ salt: SALT, iterations: ROUNDS })
    const unknown = await bo.call('bo_sign_in_start', { p_email: 'personne@hri.example' })
    expect(unknown.salt).toMatch(/^[0-9a-f]{32}$/)
    expect(await bo.call('bo_sign_in', { p_email: 'personne@hri.example', p_hash: hashOf('a') })).toMatchObject({ ok: false, code: 'bo_wrong_passphrase' })
    expect(await bo.call('bo_sign_in', { p_email: 'vendeur@hri.example', p_hash: hashOf('a') })).toMatchObject({ ok: true, id: bo.owner, role: 'owner' })
  })

  it('locks an account after five wrong tries, for a quarter of an hour', async () => {
    await bo.sql(`select set_config('platform.now', '2027-01-15 10:00:00+00', false)`)
    for (let left = 4; left >= 1; left--) {
      expect(await bo.call('bo_sign_in', { p_email: 'ventes@hri.example', p_hash: hashOf('z') })).toEqual({ ok: false, code: 'bo_wrong_passphrase', left })
    }
    expect(await bo.call('bo_sign_in', { p_email: 'ventes@hri.example', p_hash: hashOf('z') })).toMatchObject({ ok: false, code: 'bo_locked', minutes: 15 })
    // the right passphrase does not help while it is locked
    expect(await bo.call('bo_sign_in', { p_email: 'ventes@hri.example', p_hash: hashOf('b') })).toMatchObject({ ok: false, code: 'bo_locked' })
    await bo.sql(`select set_config('platform.now', '2027-01-15 10:16:00+00', false)`)
    expect(await bo.call('bo_sign_in', { p_email: 'ventes@hri.example', p_hash: hashOf('b') })).toMatchObject({ ok: true, role: 'sales' })
    await bo.sql(`select set_config('platform.now', '', false)`)
  })

  it('lets someone change his own passphrase only with the old one', async () => {
    await refused(bo.as(bo.support, 'bo_change_passphrase', { p_old_hash: hashOf('x'), p_salt: SALT, p_iterations: ROUNDS, p_hash: hashOf('e') }), 'bo_old_passphrase_wrong')
    await bo.as(bo.support, 'bo_change_passphrase', { p_old_hash: hashOf('c'), p_salt: SALT, p_iterations: ROUNDS, p_hash: hashOf('e') })
    expect(await bo.call('bo_sign_in', { p_email: 'aide@hri.example', p_hash: hashOf('c') })).toMatchObject({ ok: false })
    expect(await bo.call('bo_sign_in', { p_email: 'aide@hri.example', p_hash: hashOf('e') })).toMatchObject({ ok: true })
  })

  it('keeps accounts for the owner alone, and the owner stays the owner', async () => {
    await refused(bo.as(bo.sales, 'bo_accounts'), 'bo_not_allowed')
    await refused(bo.as(bo.sales, 'bo_account_save', { p_account: { name: 'Ami', email: 'ami@hri.example', role: 'sales', salt: SALT, iterations: ROUNDS, hash: hashOf('f') } }), 'bo_not_allowed')
    await refused(bo.as(bo.owner, 'bo_account_save', { p_account: { name: 'Deux', email: 'ventes@hri.example', role: 'support', salt: SALT, iterations: ROUNDS, hash: hashOf('f') } }), 'bo_email_taken')
    await refused(bo.as(bo.owner, 'bo_account_save', { p_account: { name: 'Chef', email: 'chef@hri.example', role: 'owner', salt: SALT, iterations: ROUNDS, hash: hashOf('f') } }), 'bo_role_wrong')
    await refused(bo.as(bo.owner, 'bo_account_save', { p_account: { id: bo.owner, name: 'Le vendeur', email: 'vendeur@hri.example', role: 'sales' } }), 'bo_owner_stays')
    const list = await bo.as(bo.owner, 'bo_accounts')
    expect(list.accounts.map((a: any) => a.role)).toEqual(['owner', 'support', 'sales'])
    // an account switched off can do nothing any more
    await bo.as(bo.owner, 'bo_account_save', { p_account: { id: bo.support, name: 'Assistance', email: 'aide@hri.example', role: 'support', is_active: false } })
    await refused(bo.as(bo.support, 'bo_clients'), 'bo_not_signed_in')
    expect(await bo.call('bo_sign_in', { p_email: 'aide@hri.example', p_hash: hashOf('e') })).toMatchObject({ ok: false, code: 'bo_account_off' })
    await refused(bo.as(newUuid(), 'bo_clients'), 'bo_not_signed_in')
  })
})

describe('a client and his contract', () => {
  let bo: Bo
  beforeAll(async () => { bo = await freshBo('2027-01-15') })

  it('starts a client on trial when nothing else is agreed', async () => {
    const id = (await bo.as(bo.support, 'bo_client_save', { p_client: { shop_name: '  Épicerie   du Centre ', city: 'Rabat' } })).id
    const f = await bo.as(bo.owner, 'bo_client', { p_id: id })
    expect(f.client).toMatchObject({ shop_name: 'Épicerie du Centre', kind: 'trial', state: 'trial', paid_until: '2027-01-29', days_left: 14, price: 0, licence_status: 'none' })
    await refused(bo.as(bo.owner, 'bo_client_save', { p_client: { shop_name: 'A' } }), 'bo_shop_name_needed')
  })

  it('keeps month ends right when a contract starts on the 31st', async () => {
    const id = await addClient(bo, 'Alimentation Atlas', monthly({ started_on: '2027-01-31' }))
    const file = async () => (await bo.as(bo.owner, 'bo_client', { p_id: id })).client
    expect((await file()).paid_until).toBe('2027-02-28')
    setDay('2027-02-20')
    expect(await bo.as(bo.sales, 'bo_renew_preview', { p_client: id, p_periods: 1 })).toMatchObject({ from: '2027-03-01', until: '2027-03-31', amount: 300, restart: false })
    await bo.as(bo.sales, 'bo_renew', { p_client: id, p_periods: 1 })
    expect((await file()).paid_until).toBe('2027-03-31')
    await bo.as(bo.sales, 'bo_renew', { p_client: id, p_periods: 3 })
    expect((await file()).paid_until).toBe('2027-06-30')
    await bo.as(bo.sales, 'bo_renew', { p_client: id, p_periods: 1 })
    expect((await file()).paid_until).toBe('2027-07-31')
    setDay('2027-01-15')
  })

  it('handles the 29th of February for yearly contracts', async () => {
    setDay('2028-02-29')
    const id = await addClient(bo, 'Superette Yasmine', { kind: 'yearly', price: 2500, started_on: '2028-02-29', grace_days: 10, tills: 2, modules: ['credit', 'stock'] })
    const file = async () => (await bo.as(bo.owner, 'bo_client', { p_id: id })).client
    expect((await file()).paid_until).toBe('2029-02-28')
    await bo.as(bo.owner, 'bo_renew', { p_client: id, p_periods: 1 })
    expect((await file()).paid_until).toBe('2030-02-28')
    await bo.as(bo.owner, 'bo_renew', { p_client: id, p_periods: 2 })
    expect((await file()).paid_until).toBe('2032-02-29')
    setDay('2027-01-15')
  })

  it('moves through its states as the days pass, and starts again from today after a long gap', async () => {
    const id = await addClient(bo, 'Hanout Salam', monthly())            // paid until 2027-02-01, 7 days of grace
    const state = async () => (await bo.as(bo.owner, 'bo_client', { p_id: id })).client.state
    expect(await state()).toBe('active')
    setDay('2027-02-01'); expect(await state()).toBe('active')
    setDay('2027-02-02'); expect(await state()).toBe('grace')
    setDay('2027-02-08'); expect(await state()).toBe('grace')
    setDay('2027-02-09'); expect(await state()).toBe('ended')
    setDay('2027-03-10')
    expect(await bo.as(bo.sales, 'bo_renew_preview', { p_client: id })).toMatchObject({ from: '2027-03-10', until: '2027-04-10', restart: true })
    await bo.as(bo.sales, 'bo_renew', { p_client: id })
    expect(await state()).toBe('active')
    setDay('2027-01-15')
  })

  it('refuses what makes no sense', async () => {
    await refused(addClient(bo, 'Magasin X', { kind: 'weekly', price: 10 }), 'bo_kind_wrong')
    await refused(addClient(bo, 'Magasin X', monthly({ price: -5 })), 'bo_amount_wrong')
    await refused(addClient(bo, 'Magasin X', monthly({ paid_until: '2026-12-01' })), 'bo_dates_wrong')
    await refused(addClient(bo, 'Magasin X', monthly({ tills: 0 })), 'bo_number_wrong')
    await refused(addClient(bo, 'Magasin X', monthly({ modules: ['credit', 'drones'] })), 'bo_part_unknown')
    const lifetime = await addClient(bo, 'Bazar Al Amal', { kind: 'lifetime', price: 4000, started_on: '2027-01-10', tills: 1, grace_days: 0, modules: ['credit'], service_until: '2028-01-10' })
    await refused(bo.as(bo.owner, 'bo_renew', { p_client: lifetime }), 'bo_not_a_subscription')
    const f = (await bo.as(bo.owner, 'bo_client', { p_id: lifetime })).client
    expect(f).toMatchObject({ kind: 'lifetime', paid_until: null, state: 'active', days_left: null, service_until: '2028-01-10', modules: ['credit'] })
  })

  it('lets the price be anything agreed with that client', async () => {
    const a = await addClient(bo, 'Mini Market Nour', monthly({ price: 149.5 }))
    const b = await addClient(bo, 'Grossiste Anfa', monthly({ price: 1200 }))
    expect((await bo.as(bo.sales, 'bo_client', { p_id: a })).client.price).toBe(149.5)
    expect((await bo.as(bo.sales, 'bo_client', { p_id: b })).client.price).toBe(1200)
    // a new price changes the next renewals, not what was already asked
    await bo.as(bo.sales, 'bo_client_save', { p_client: { id: a, shop_name: 'Mini Market Nour' }, p_contract: monthly({ price: 180 }) })
    const f = await bo.as(bo.sales, 'bo_client', { p_id: a })
    expect(f.client).toMatchObject({ price: 180, charged: 149.5 })
    expect((await bo.as(bo.sales, 'bo_renew_preview', { p_client: a })).amount).toBe(180)
  })
})

describe('what is owed, what is paid, what is late', () => {
  let bo: Bo
  let id: string
  beforeAll(async () => {
    bo = await freshBo('2027-01-15')
    id = await addClient(bo, 'Épicerie Zitoun', monthly())      // asked 300 on 2027-01-01
  })
  const money = async () => (await bo.as(bo.sales, 'bo_client', { p_id: id })).client

  it('asks for the first period at once and calls it late after the days of grace', async () => {
    expect(await money()).toMatchObject({ charged: 300, paid: 0, owed: 300, owed_since: '2027-01-01', pay_late: true, todo: 'collect' })
    setDay('2027-01-06')
    expect(await money()).toMatchObject({ owed: 300, pay_late: false })
    setDay('2027-01-15')
  })

  it('records a payment once, with a receipt number, even if the button is pressed twice', async () => {
    const pay = { id: newUuid(), paid_on: '2027-01-15', amount: 200, method: 'cash' }
    const first = await bo.as(bo.sales, 'bo_payment_record', { p_client: id, p_payment: pay })
    const again = await bo.as(bo.sales, 'bo_payment_record', { p_client: id, p_payment: pay })
    expect(first.receipt_no).toBe('R-2027-00001')
    expect(again).toMatchObject({ receipt_no: 'R-2027-00001', again: true })
    expect(await money()).toMatchObject({ paid: 200, owed: 100, pay_late: true })
    const second = await bo.as(bo.sales, 'bo_payment_record', { p_client: id, p_payment: { id: newUuid(), amount: 100, method: 'transfer' } })
    expect(second.receipt_no).toBe('R-2027-00002')
    expect(await money()).toMatchObject({ paid: 300, owed: 0, owed_since: null, pay_late: false })
  })

  it('refuses a payment of nothing, a date in the future, an unknown way of paying', async () => {
    await refused(bo.as(bo.sales, 'bo_payment_record', { p_client: id, p_payment: { id: newUuid(), amount: 0, method: 'cash' } }), 'bo_amount_wrong')
    await refused(bo.as(bo.sales, 'bo_payment_record', { p_client: id, p_payment: { id: newUuid(), amount: 10, method: 'cash', paid_on: '2027-02-01' } }), 'bo_date_in_future')
    await refused(bo.as(bo.sales, 'bo_payment_record', { p_client: id, p_payment: { id: newUuid(), amount: 10, method: 'shells' } }), 'bo_method_wrong')
  })

  it('renews and takes the payment in one go, for the right period', async () => {
    const r = await bo.as(bo.sales, 'bo_renew', { p_client: id, p_periods: 2, p_payment: { id: newUuid(), amount: 600, method: 'cheque' } })
    expect(r).toMatchObject({ from: '2027-02-02', paid_until: '2027-04-01', amount: 600 })
    const f = await bo.as(bo.sales, 'bo_client', { p_id: id })
    expect(f.client).toMatchObject({ paid_until: '2027-04-01', charged: 900, paid: 900, owed: 0 })
    expect(f.payments[0]).toMatchObject({ amount: 600, method: 'cheque', period_from: '2027-02-02', period_to: '2027-04-01' })
    expect(f.charges[0]).toMatchObject({ kind: 'period', amount: 600 })
  })

  it('lets only the owner cancel a payment, with a reason, and the debt comes back', async () => {
    const f = await bo.as(bo.sales, 'bo_client', { p_id: id })
    const last = f.payments[0].id
    await refused(bo.as(bo.sales, 'bo_payment_void', { p_id: last, p_reason: 'chèque revenu' }), 'bo_not_allowed')
    await refused(bo.as(bo.owner, 'bo_payment_void', { p_id: last, p_reason: ' ' }), 'bo_reason_needed')
    await bo.as(bo.owner, 'bo_payment_void', { p_id: last, p_reason: 'chèque revenu impayé' })
    expect(await money()).toMatchObject({ paid: 300, owed: 600, owed_since: '2027-01-15' })
    await refused(bo.as(bo.owner, 'bo_payment_void', { p_id: last, p_reason: 'encore' }), 'bo_not_found')
  })

  it('adds an extra and cancels one', async () => {
    await refused(bo.as(bo.sales, 'bo_charge_add', { p_client: id, p_charge: { amount: 250 } }), 'bo_reason_needed')
    const extra = await bo.as(bo.sales, 'bo_charge_add', { p_client: id, p_charge: { amount: 250, note: 'Installation et formation' } })
    expect((await money()).owed).toBe(850)
    await bo.as(bo.sales, 'bo_charge_cancel', { p_id: extra.id, p_reason: 'offert' })
    expect((await money()).owed).toBe(600)
  })

  it('adds everything up on the money screen', async () => {
    await addClient(bo, 'Bazar Al Amal', { kind: 'lifetime', price: 4000, started_on: '2027-01-10', tills: 1, grace_days: 0, modules: ['credit'] })
    await addClient(bo, 'Superette Yasmine', { kind: 'yearly', price: 2400, started_on: '2027-01-12', grace_days: 7, tills: 1, modules: ALL })
    const m = await bo.as(bo.sales, 'bo_money')
    expect(m.totals).toMatchObject({ charged: 7300, paid: 300, owed: 7000, lifetime_count: 1, lifetime_amount: 4000, monthly_count: 1, yearly_count: 1, mrr: 500, arr: 6000, this_month: 300 })
    expect(m.by_month).toHaveLength(12)
    expect(m.by_month[11]).toMatchObject({ month: '2027-01', paid: 300, count: 2 })
    expect(m.payments.filter((p: any) => !p.voided)).toHaveLength(2)
    expect(m.clients.map((c: any) => c.shop_name)).toEqual(['Bazar Al Amal', 'Superette Yasmine', 'Épicerie Zitoun'])
    await refused(bo.as(bo.support, 'bo_money'), 'bo_not_allowed')
  })
})

describe('licence codes follow the contract', () => {
  let bo: Bo
  let id: string
  beforeAll(async () => {
    bo = await freshBo('2027-01-15')
    id = await addClient(bo, 'Épicerie Zitoun', monthly({ tills: 2, modules: ['credit', 'stock', 'backup'] }))
  })
  const draft = (device: string | null = null) => bo.as(bo.owner, 'bo_licence_draft', { p_client: id, p_device: device })
  const status = async () => (await bo.as(bo.sales, 'bo_client', { p_id: id })).client.licence_status

  it('makes nothing before a signing key exists, and only the owner sets the key', async () => {
    await refused(draft(), 'bo_no_key')
    await refused(bo.as(bo.sales, 'bo_key_save', { p_public_key: DEMO_PUBLIC_KEY, p_sealed: null, p_is_demo: true }), 'bo_not_allowed')
    await refused(bo.as(bo.owner, 'bo_key_save', { p_public_key: DEMO_PUBLIC_KEY, p_sealed: null, p_is_demo: false }), 'bo_key_wrong')
    await bo.as(bo.owner, 'bo_key_save', { p_public_key: DEMO_PUBLIC_KEY, p_sealed: null, p_is_demo: true })
    expect(await bo.call('bo_state')).toMatchObject({ has_key: true, demo_key: true })
    await refused(bo.as(bo.support, 'bo_key_get'), 'bo_not_allowed')
    await refused(bo.as(bo.sales, 'bo_key_get'), 'bo_not_allowed')
    expect(await bo.as(bo.owner, 'bo_key_get')).toMatchObject({ public_key: DEMO_PUBLIC_KEY, is_demo: true })
  })

  it('drafts what the contract says and keeps the code', async () => {
    const d = await draft()
    expect(d).toMatchObject({ reason: 'new', public_key: DEMO_PUBLIC_KEY, demo_key: true })
    expect(d.licence).toEqual({ v: 1, id: 'L-000001', client: 'Épicerie Zitoun', kind: 'monthly', issued: '2027-01-15', until: '2027-02-01', grace: 7, tills: 2,
      modules: ['credit', 'stock', 'backup'], device: null, service_until: null })
    expect(await status()).toBe('none')
    const saved = await bo.as(bo.owner, 'bo_licence_save', { p_client: id, p_licence: d.licence, p_code: CODE, p_public_key: d.public_key, p_reason: d.reason })
    expect(saved).toMatchObject({ id: 'L-000001', status: 'live', made_by_name: 'Le vendeur', sent_at: null })
    expect(await status()).toBe('unsent')
    await bo.as(bo.sales, 'bo_licence_sent', { p_id: 'L-000001', p_how: 'whatsapp' })
    expect(await status()).toBe('ok')
    await refused(bo.as(bo.owner, 'bo_licence_save', { p_client: id, p_licence: d.licence, p_code: CODE, p_public_key: d.public_key }), 'bo_licence_exists')
  })

  it('refuses a code that does not say what was agreed', async () => {
    const d = await draft()
    const save = (licence: any) => bo.as(bo.owner, 'bo_licence_save', { p_client: id, p_licence: licence, p_code: CODE, p_public_key: d.public_key, p_reason: 'change' })
    expect((await refused(save({ ...d.licence, until: '2028-02-01' }), 'bo_licence_mismatch')).detail.field).toBe('until')
    expect((await refused(save({ ...d.licence, tills: 9 }), 'bo_licence_mismatch')).detail.field).toBe('tills')
    expect((await refused(save({ ...d.licence, modules: ALL }), 'bo_licence_mismatch')).detail.field).toBe('modules')
    expect((await refused(save({ ...d.licence, kind: 'lifetime', until: null }), 'bo_licence_mismatch')).detail.field).toBe('kind')
    expect((await refused(save({ ...d.licence, id: 'L-000999' }), 'bo_licence_mismatch')).detail.field).toBe('id')
    await refused(bo.as(bo.owner, 'bo_licence_save', { p_client: id, p_licence: d.licence, p_code: CODE, p_public_key: 'another-key-another-key-another-key-another-key' }), 'bo_key_changed')
  })

  it('says the code is out of date when the contract changes, and ties a code to a known computer only', async () => {
    await bo.as(bo.sales, 'bo_client_save', { p_client: { id, shop_name: 'Épicerie Zitoun' }, p_contract: monthly({ tills: 3, modules: ['credit', 'stock', 'backup', 'reports'] }) })
    expect(await status()).toBe('outdated')
    await refused(draft('ABCD-2345'), 'bo_device_unknown')
    await refused(bo.as(bo.support, 'bo_device_save', { p_client: id, p_code: 'abc', p_name: 'Caisse 1' }), 'bo_device_code_wrong')
    const dev = await bo.as(bo.support, 'bo_device_save', { p_client: id, p_code: 'abcd 2345', p_name: 'Caisse 1' })
    expect(dev.code).toBe('ABCD-2345')
    await refused(bo.as(bo.support, 'bo_device_save', { p_client: id, p_code: 'ABCD-2345', p_name: 'Caisse 2' }), 'bo_device_exists')
    const d = await draft('ABCD-2345')
    expect(d).toMatchObject({ reason: 'move', previous: 'L-000001' })
    expect(d.licence).toMatchObject({ tills: 3, device: 'ABCD-2345', modules: ['credit', 'stock', 'reports', 'backup'] })
    await bo.as(bo.owner, 'bo_licence_save', { p_client: id, p_licence: d.licence, p_code: CODE, p_public_key: d.public_key, p_reason: d.reason })
    const f = await bo.as(bo.sales, 'bo_client', { p_id: id })
    expect(f.licences.map((l: any) => [l.id, l.status])).toEqual([[d.licence.id, 'live'], ['L-000001', 'replaced']])
    expect(f.client.licence_status).toBe('unsent')
  })

  it('makes no code for a contract that is over, until it is renewed', async () => {
    setDay('2027-03-20')
    await refused(draft(), 'bo_contract_over')
    await bo.as(bo.sales, 'bo_renew', { p_client: id })
    const d = await draft('ABCD-2345')
    expect(d.reason).toBe('renew')
    expect(d.licence.until).toBe('2027-04-20')
    setDay('2027-01-15')
  })

  it('stops a licence and brings it back: the owner only, and the list to publish grows by one each time', async () => {
    const f = await bo.as(bo.sales, 'bo_client', { p_id: id })
    const live = f.licences[0].id
    await refused(bo.as(bo.sales, 'bo_licence_stop', { p_id: live, p_reason: 'unpaid' }), 'bo_not_allowed')
    await refused(bo.as(bo.owner, 'bo_licence_stop', { p_id: live, p_reason: '' }), 'bo_reason_needed')
    await bo.as(bo.owner, 'bo_licence_stop', { p_id: live, p_reason: 'unpaid' })
    expect((await bo.as(bo.sales, 'bo_client', { p_id: id })).client).toMatchObject({ state: 'stopped', licence_status: 'stopped', todo: null })
    await refused(bo.as(bo.sales, 'bo_status_list_draft'), 'bo_not_allowed')
    const one = await bo.as(bo.owner, 'bo_status_list_draft')
    expect(one.list).toMatchObject({ serial: 1, stopped: [{ id: live, reason: 'unpaid' }] })
    expect((await bo.as(bo.owner, 'bo_status_lists')).dirty).toBe(true)
    await bo.as(bo.owner, 'bo_status_list_save', { p_list: one.list, p_body: 'signed-list-1' })
    expect(await bo.as(bo.owner, 'bo_status_lists')).toMatchObject({ serial: 1, dirty: false })
    await refused(bo.as(bo.owner, 'bo_status_list_save', { p_list: one.list, p_body: 'signed-list-1' }), 'bo_serial_out_of_order')
    await bo.as(bo.owner, 'bo_licence_resume', { p_id: live })
    const two = await bo.as(bo.owner, 'bo_status_list_draft')
    expect(two.list).toMatchObject({ serial: 2, stopped: [] })
    await bo.as(bo.owner, 'bo_status_list_save', { p_list: two.list, p_body: 'signed-list-2' })
    const all = await bo.as(bo.owner, 'bo_status_lists')
    expect(all.lists.map((l: any) => [l.serial, l.count])).toEqual([[2, 0], [1, 1]])
    expect((await bo.as(bo.sales, 'bo_client', { p_id: id })).client.state).toBe('active')
  })
})

describe('what each role sees and may not do', () => {
  let bo: Bo
  let id: string
  beforeAll(async () => {
    bo = await freshBo('2027-01-15')
    id = await addClient(bo, 'Épicerie Zitoun', monthly())
    await bo.as(bo.owner, 'bo_key_save', { p_public_key: DEMO_PUBLIC_KEY, p_sealed: null, p_is_demo: true })
    const d = await bo.as(bo.owner, 'bo_licence_draft', { p_client: id })
    await bo.as(bo.owner, 'bo_licence_save', { p_client: id, p_licence: d.licence, p_code: CODE, p_public_key: d.public_key, p_reason: d.reason })
    await bo.as(bo.sales, 'bo_payment_record', { p_client: id, p_payment: { id: newUuid(), amount: 300, method: 'cash' } })
  })

  it('support works on the files without prices, payments or codes', async () => {
    const list = await bo.as(bo.support, 'bo_clients')
    expect(list.clients[0]).not.toHaveProperty('price')
    expect(list.clients[0]).not.toHaveProperty('owed')
    const f = await bo.as(bo.support, 'bo_client', { p_id: id })
    expect(f.client).not.toHaveProperty('price')
    expect(f).toMatchObject({ charges: null, payments: null, licences: null })
    expect(JSON.stringify(f)).not.toContain(CODE)
    expect(f.journal.map((j: any) => j.action)).toEqual(['client.added'])
    expect(f.journal.every((j: any) => j.data === null)).toBe(true)
    // may correct the file and note a computer, not touch the contract, the money or the codes
    await bo.as(bo.support, 'bo_client_save', { p_client: { id, shop_name: 'Épicerie Zitoun', phone: '0600000001' } })
    await refused(bo.as(bo.support, 'bo_client_save', { p_client: { id, shop_name: 'Épicerie Zitoun' }, p_contract: monthly({ price: 1 }) }), 'bo_not_allowed')
    for (const [fn, args] of [
      ['bo_payment_record', { p_client: id, p_payment: { id: newUuid(), amount: 5, method: 'cash' } }],
      ['bo_renew', { p_client: id }], ['bo_licence_draft', { p_client: id }], ['bo_licences', {}], ['bo_money', {}], ['bo_analytics', {}],
      ['bo_client_lost', { p_id: id }], ['bo_journal', {}], ['bo_settings_save', { p_settings: {} }], ['bo_demo_remove', {}], ['bo_export_done', {}],
      ['bo_clients', { p_filter: { late: true } }],
    ] as const) {
      await refused(bo.as(bo.support, fn, args as any), 'bo_not_allowed')
    }
    const todo = await bo.as(bo.support, 'bo_todo')
    expect(todo).toMatchObject({ collect: null, unsent: null, to_make: null })
  })

  it('sales sells, renews and takes payments, sees the codes but does not sign them, and keeps away from accounts, the key, the stopped list and the safety copy', async () => {
    const f = await bo.as(bo.sales, 'bo_client', { p_id: id })
    expect(f.client.price).toBe(300)
    expect(f.licences).toHaveLength(1)
    for (const [fn, args] of [
      ['bo_accounts', {}], ['bo_key_save', { p_public_key: DEMO_PUBLIC_KEY, p_sealed: null, p_is_demo: true }], ['bo_licence_stop', { p_id: 'L-000001', p_reason: 'unpaid' }],
      ['bo_status_list_draft', {}], ['bo_status_lists', {}], ['bo_settings_save', { p_settings: {} }], ['bo_export_done', {}], ['bo_journal', {}],
      ['bo_backup_open', { p_id: newUuid() }], ['bo_backup_file', { p_id: newUuid() }], ['bo_client_remove', { p_id: id }], ['bo_demo_load', { p_data: {} }],
      ['bo_key_get', {}], ['bo_licence_draft', { p_client: id }],
    ] as const) {
      await refused(bo.as(bo.sales, fn, args as any), 'bo_not_allowed')
    }
    expect((await bo.as(bo.sales, 'bo_me')).rights).toEqual(['clients.read', 'clients.write', 'contract', 'payments', 'licences', 'money', 'analytics', 'backups.read'])
    expect((await bo.as(bo.support, 'bo_me')).rights).toEqual(['clients.read', 'clients.write', 'backups.read', 'backups.write', 'backups.open'])
  })

  it('writes who did what in the journal, and keeps a file with history', async () => {
    const j = await bo.as(bo.owner, 'bo_journal')
    const seen = j.lines.map((l: any) => `${l.action}|${l.actor_name}`)
    for (const line of ['client.added|Le vendeur', 'contract.set|Le vendeur', 'charge.added|Le vendeur', 'key.made|Le vendeur', 'licence.made|Le vendeur',
      'payment.recorded|Commerciale', 'client.changed|Assistance', 'account.added|Le vendeur']) {
      expect(seen).toContain(line)
    }
    expect(j.lines.find((l: any) => l.action === 'licence.made')).toMatchObject({ client_name: 'Épicerie Zitoun', data: { id: 'L-000001', kind: 'monthly' } })
    const onlyPayments = await bo.as(bo.owner, 'bo_journal', { p_filter: { family: 'payment' } })
    expect(onlyPayments.lines.map((l: any) => l.action)).toEqual(['payment.recorded'])
    await refused(bo.as(bo.owner, 'bo_client_remove', { p_id: id }), 'bo_client_has_history')
    const empty = await addClient(bo, 'Erreur de saisie')
    await bo.as(bo.owner, 'bo_client_remove', { p_id: empty })
    expect((await bo.as(bo.owner, 'bo_clients')).total).toBe(1)
  })

  it('records the client’s agreement before his data may be opened', async () => {
    await refused(bo.as(bo.support, 'bo_client_consent', { p_client: id, p_on: '2027-01-14', p_how: ' ' }), 'bo_consent_how_needed')
    await refused(bo.as(bo.support, 'bo_client_consent', { p_client: id, p_on: '2027-02-14', p_how: 'par téléphone' }), 'bo_dates_wrong')
    await bo.as(bo.support, 'bo_client_consent', { p_client: id, p_on: '2027-01-14', p_how: 'Par WhatsApp, pour vérifier son stock' })
    expect((await bo.as(bo.support, 'bo_client', { p_id: id })).client).toMatchObject({ consent_on: '2027-01-14', consent_how: 'Par WhatsApp, pour vérifier son stock' })
    await bo.as(bo.support, 'bo_client_consent', { p_client: id, p_on: null })
    expect((await bo.as(bo.support, 'bo_client', { p_id: id })).client.consent_on).toBeNull()
  })
})

describe('lists, filters, what to do today, analytics', () => {
  let bo: Bo
  const ids: Record<string, string> = {}
  beforeAll(async () => {
    bo = await freshBo('2027-03-15')
    await bo.as(bo.owner, 'bo_key_save', { p_public_key: DEMO_PUBLIC_KEY, p_sealed: null, p_is_demo: true })
    ids.trial = await addClient(bo, 'Essai Fès', { kind: 'trial', started_on: '2027-03-03', paid_until: '2027-03-17', grace_days: 0, tills: 1, modules: ALL }, { city: 'Fès' })
    ids.trialOver = await addClient(bo, 'Essai fini', { kind: 'trial', started_on: '2027-02-20', paid_until: '2027-03-06', grace_days: 0, tills: 1, modules: ALL }, { city: 'Fès' })
    ids.monthly = await addClient(bo, 'Mensuel Rabat', monthly({ started_on: '2027-02-18', price: 250 }), { city: 'Rabat' })        // until 03-18: ends in 3 days
    ids.grace = await addClient(bo, 'En retard Rabat', monthly({ started_on: '2027-02-10', price: 250 }), { city: 'Rabat' })        // until 03-10: grace
    ids.yearly = await addClient(bo, 'Annuel Casa', { kind: 'yearly', price: 3000, started_on: '2026-12-01', grace_days: 7, tills: 1, modules: ['credit', 'backup'] })
    ids.lifetime = await addClient(bo, 'À vie Casa', { kind: 'lifetime', price: 5000, started_on: '2027-01-05', grace_days: 0, tills: 1, modules: ['credit'] })
    ids.lost = await addClient(bo, 'Parti Agadir', monthly({ started_on: '2027-01-05', paid_until: '2027-02-05' }), { city: 'Agadir' })
    await bo.as(bo.owner, 'bo_client_lost', { p_id: ids.lost, p_reason: 'a fermé' })
    for (const k of ['yearly', 'lifetime']) {
      const price = k === 'yearly' ? 3000 : 5000
      await bo.as(bo.owner, 'bo_payment_record', { p_client: ids[k], p_payment: { id: newUuid(), amount: price, method: 'transfer', paid_on: k === 'yearly' ? '2026-12-02' : '2027-01-06' } })
      const d = await bo.as(bo.owner, 'bo_licence_draft', { p_client: ids[k] })
      await bo.as(bo.owner, 'bo_licence_save', { p_client: ids[k], p_licence: d.licence, p_code: CODE, p_public_key: d.public_key, p_reason: d.reason })
    }
    await bo.as(bo.owner, 'bo_licence_sent', { p_id: 'L-000001', p_how: 'email' })
  })
  const names = (r: any) => r.clients.map((c: any) => c.shop_name)

  it('filters the list', async () => {
    const all = await bo.as(bo.owner, 'bo_clients')
    expect(all.total).toBe(7)
    expect(names(all).at(-1)).toBe('Parti Agadir')
    expect(all.cities).toEqual(['Agadir', 'Casablanca', 'Fès', 'Rabat'])
    const f = (filter: Record<string, unknown>) => bo.as(bo.owner, 'bo_clients', { p_filter: filter }).then(names)
    expect(await f({ q: 'rabat' })).toEqual(['En retard Rabat', 'Mensuel Rabat'])
    expect(await f({ state: 'trial' })).toEqual(['Essai Fès'])
    expect(await f({ state: 'ended' })).toEqual(['Essai fini'])
    expect(await f({ state: 'grace' })).toEqual(['En retard Rabat'])
    expect(await f({ state: 'lost' })).toEqual(['Parti Agadir'])
    expect(await f({ kind: 'lifetime' })).toEqual(['À vie Casa'])
    expect(await f({ city: 'Fès', state: 'trial' })).toEqual(['Essai Fès'])
    expect(await f({ ending: true })).toEqual(['Essai Fès', 'Mensuel Rabat'])
    // someone who left still owes what he owes
    expect(await f({ late: true })).toEqual(['En retard Rabat', 'Mensuel Rabat', 'Parti Agadir'])
  })

  it('says what to do today', async () => {
    const t = await bo.as(bo.owner, 'bo_todo')
    const of = (k: string) => t[k].map((c: any) => c.shop_name).sort()
    expect(of('ending')).toEqual(['En retard Rabat', 'Mensuel Rabat'])
    expect(of('trials')).toEqual(['Essai Fès', 'Essai fini'])
    expect(of('collect')).toEqual(['En retard Rabat', 'Mensuel Rabat'])
    expect(of('unsent')).toEqual(['À vie Casa'])
    // a shop on trial needs no code: the shop program starts its own trial
    expect(of('to_make')).toEqual(['En retard Rabat', 'Mensuel Rabat'])
    expect(of('no_backup')).toEqual(['Annuel Casa', 'En retard Rabat'])
    expect(t.flags).toMatchObject({ no_key: false, publish_list: false, export_due: true })
    await bo.as(bo.owner, 'bo_export_done')
    expect((await bo.as(bo.owner, 'bo_todo')).flags.export_due).toBe(false)
  })

  it('counts and charts across all clients', async () => {
    const a = await bo.as(bo.sales, 'bo_analytics')
    expect(a.counts).toEqual({ total: 7, active: 3, trial: 1, grace: 1, ended: 1, stopped: 0, lost: 1, late_pay: 3 })
    expect(a.months).toHaveLength(12)
    const month = (m: string) => a.months.find((x: any) => x.month === m)
    expect(month('2027-02')).toMatchObject({ new: 3, lost: 0, revenue: 0 })
    expect(month('2027-03')).toMatchObject({ new: 1, lost: 1 })
    expect(month('2026-12')).toMatchObject({ new: 1, revenue: 3000, recurring: 250 })
    expect(month('2027-01')).toMatchObject({ revenue: 5000 })
    expect(a.ending.map((e: any) => e.shop_name)).toEqual(['Essai Fès', 'Mensuel Rabat'])
    expect(a.parts.find((p: any) => p.part === 'credit').count).toBe(6)
    expect(a.parts.find((p: any) => p.part === 'stock').count).toBe(4)
    expect(a.cities[0]).toEqual({ city: 'Casablanca', count: 2 })
    expect(a.kinds).toEqual([{ kind: 'trial', count: 2 }, { kind: 'monthly', count: 2 }, { kind: 'yearly', count: 1 }, { kind: 'lifetime', count: 1 }])
    expect(a.backups.map((b: any) => b.shop_name)).toContain('Annuel Casa')
  })
})
