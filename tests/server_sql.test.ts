// The database part of the online server: a shop links its computer, checks in, pays, sends its
// reports and backups; the seller watches, approves, asks to be paid. The server's own functions
// (platform.srv_*) are out of reach of the back office's screens.
import { beforeAll, describe, expect, it } from 'vitest'
import { newDeviceCode } from '../src/lib/licence'
import { packBackup, readBackupLabel } from '../src/lib/backupFile'
import { addClient, freshBo, refused, setDay, type Bo } from '../backoffice/testing/helpers'
import { makeKey } from '../backoffice/src/lib/signing'
import { sha256Hex, srvCall } from '../server/db'

const PASS = 'une phrase assez longue'
let bo: Bo
let atlas: string
let atlasRef: string
let dev1: string
let tok1: string
const srv = <T = any>(fn: string, args: Record<string, unknown> = {}) => srvCall<T>(bo.pg, fn, args)
const token = (n: number) => sha256Hex(`secret-${n}`)

beforeAll(async () => {
  bo = await freshBo('2027-01-15')
  const key = await makeKey(PASS)
  await bo.as(bo.owner, 'bo_key_save', { p_public_key: key.publicKey, p_sealed: key.sealed, p_is_demo: false })
  atlas = await addClient(bo, 'Épicerie Atlas', { kind: 'monthly', price: 250, started_on: '2027-01-10', grace_days: 5, tills: 2, modules: ['credit', 'stock', 'backup'] },
    { email: 'patron@hri.example' })
  atlasRef = (await bo.sql<{ ref: string }>(`select ref from platform.clients where id = $1`, [atlas]))[0].ref
  dev1 = newDeviceCode()
  await bo.as(bo.owner, 'bo_device_save', { p_client: atlas, p_code: dev1, p_name: 'Caisse 1', p_id: null })
  tok1 = await token(1)
}, 240_000)

describe('a shop links its computer', () => {
  it('answers an unknown reference like a computer that waits, and refuses nonsense', async () => {
    expect(await srv('srv_hello', { p_ref: 'ZZZZ99', p_device: dev1, p_token_hash: await token(90) })).toEqual({ state: 'waiting' })
    await refused(srv('srv_hello', { p_ref: atlasRef, p_device: 'nope', p_token_hash: tok1 }), 'srv_bad_request')
    await refused(srv('srv_hello', { p_ref: atlasRef, p_device: dev1, p_token_hash: 'short' }), 'srv_bad_request')
    expect(await bo.sql(`select 1 from platform.link_requests`)).toHaveLength(0)
  })

  it('links at once a computer the seller registered', async () => {
    const r = await srv('srv_hello', { p_ref: atlasRef.toLowerCase(), p_device: dev1.toLowerCase(), p_token_hash: tok1, p_info: { app_version: '1.0.0' } })
    expect(r).toEqual({ state: 'linked', shop_name: 'Épicerie Atlas' })
    // said again, the same answer and no second link
    expect((await srv('srv_hello', { p_ref: atlasRef, p_device: dev1, p_token_hash: tok1 })).state).toBe('linked')
    expect(await bo.sql(`select 1 from platform.shop_links`)).toHaveLength(1)
  })

  it('makes a second secret for the same computer wait for the seller, then replaces the first', async () => {
    const tok2 = await token(2)
    expect(await srv('srv_hello', { p_ref: atlasRef, p_device: dev1, p_token_hash: tok2 })).toEqual({ state: 'waiting' })
    const sup = await bo.as(bo.owner, 'bo_supervision')
    expect(sup.requests).toHaveLength(1)
    expect(sup.requests[0]).toMatchObject({ shop_name: 'Épicerie Atlas', device: dev1, why: 'again' })
    await bo.as(bo.sales, 'bo_link_approve', { p_id: sup.requests[0].id })
    await refused(bo.as(bo.owner, 'bo_link_approve', { p_id: sup.requests[0].id }), 'bo_not_found')
    // the request was approved by the salesperson above: the new secret is linked, the old one is not
    expect((await srv('srv_hello', { p_ref: atlasRef, p_device: dev1, p_token_hash: tok2 })).state).toBe('linked')
    expect((await srv('srv_hello', { p_ref: atlasRef, p_device: dev1, p_token_hash: tok1 })).state).toBe('refused')
    await refused(srv('srv_checkin', { p_token_hash: tok1, p_info: { device: dev1 } }), 'srv_not_linked')
    tok1 = tok2
  })

  it('asks the seller about a computer he does not know, and a refusal sticks', async () => {
    const other = newDeviceCode()
    const t3 = await token(3)
    expect(await srv('srv_hello', { p_ref: atlasRef, p_device: other, p_token_hash: t3 })).toEqual({ state: 'waiting' })
    const req = (await bo.as(bo.owner, 'bo_supervision')).requests
    expect(req).toHaveLength(1)
    expect(req[0]).toMatchObject({ device: other, why: 'new_device' })
    await bo.as(bo.support, 'bo_link_refuse', { p_id: req[0].id })
    expect((await srv('srv_hello', { p_ref: atlasRef, p_device: other, p_token_hash: t3 })).state).toBe('refused')
    await refused(srv('srv_checkin', { p_token_hash: t3, p_info: { device: other } }), 'srv_not_linked')
  })

  it('keeps at most five computers waiting for one client', async () => {
    for (let i = 10; i < 18; i += 1) await srv('srv_hello', { p_ref: atlasRef, p_device: newDeviceCode(), p_token_hash: await token(i) })
    const req = (await bo.as(bo.owner, 'bo_supervision')).requests
    expect(req).toHaveLength(5)
    for (const q of req) await bo.as(bo.owner, 'bo_link_refuse', { p_id: q.id })
  })

  it('refuses a secret that is used with another device code', async () => {
    await refused(srv('srv_checkin', { p_token_hash: tok1, p_info: { device: newDeviceCode() } }), 'srv_not_linked')
  })
})

describe('the visit of a shop', () => {
  const org = '11111111-2222-4333-8444-555555555555'

  it('keeps the totals of the day and learns which shop it is', async () => {
    const r = await srv('srv_checkin', { p_token_hash: tok1, p_info: { device: dev1, app_version: '1.0.0', org_id: org, licence: null, list_serial: 0, day: '2027-01-15',
      figures: { sales_total: 1250.5, tickets: 14, credit_given: 300, cash_open: true } } })
    expect(r).toMatchObject({ shop_name: 'Épicerie Atlas', watch: true, reports: true, backup: true, licence: null, stop_list: null, pay: null })
    expect(r.contract).toMatchObject({ kind: 'monthly', state: 'active', can_pay: true, currency: 'MAD' })
    const sup = await bo.as(bo.owner, 'bo_supervision')
    const shop = sup.shops.find((x: any) => x.client_id === atlas)
    expect(shop.figures).toMatchObject({ sales_total: 1250.5, tickets: 14 })
    expect(shop.link).toMatchObject({ device: dev1, online: true, app_version: '1.0.0' })
    expect(sup.totals).toMatchObject({ linked: 1, online: 1, sales_today: 1250.5, tickets_today: 14 })
    expect((await bo.sql<{ org_id: string }>(`select org_id from platform.clients where id = $1`, [atlas]))[0].org_id).toBe(org)
  })

  it('shows nothing of a shop the seller chose not to watch, and forgets what it had', async () => {
    expect(await bo.as(bo.support, 'bo_shop_options', { p_client: atlas, p_options: { watch: false } })).toMatchObject({ watch: false })
    const r = await srv('srv_checkin', { p_token_hash: tok1, p_info: { device: dev1, day: '2027-01-15', figures: { sales_total: 9999, tickets: 99 } } })
    expect(r.watch).toBe(false)
    const shop = (await bo.as(bo.owner, 'bo_supervision')).shops.find((x: any) => x.client_id === atlas)
    expect(shop.figures).toBeNull()
    expect(await bo.sql(`select 1 from platform.shop_now where client_id = $1`, [atlas])).toHaveLength(0)
    expect(await bo.sql(`select 1 from platform.shop_days where client_id = $1`, [atlas])).toHaveLength(0)
    await bo.as(bo.owner, 'bo_shop_options', { p_client: atlas, p_options: { watch: true } })
    await srv('srv_checkin', { p_token_hash: tok1, p_info: { device: dev1, day: '2027-01-15', figures: { sales_total: 1400, tickets: 16 } } })
    const w = await bo.as(bo.owner, 'bo_shop_watch', { p_client: atlas })
    expect(w.now.figures).toMatchObject({ sales_total: 1400 })
    expect(w.days).toHaveLength(1)
  })

  it('refuses a heap of figures', async () => {
    await srv('srv_checkin', { p_token_hash: tok1, p_info: { device: dev1, day: '2027-01-15', figures: { junk: 'x'.repeat(5000) } } })
    const w = await bo.as(bo.owner, 'bo_shop_watch', { p_client: atlas })
    expect(w.now.figures).toMatchObject({ sales_total: 1400 })
  })

  it('lets a salesperson see the payments and hides them from support', async () => {
    expect((await bo.as(bo.sales, 'bo_supervision')).pays).toEqual([])
    expect((await bo.as(bo.support, 'bo_supervision')).pays).toBeNull()
    await refused(bo.as(bo.support, 'bo_shop_options', { p_client: atlas, p_options: { auto_pay: false } }), 'bo_not_allowed')
  })
})

describe('a subscription paid from the shop', () => {
  let pay: any

  it('prepares one request for the price of the contract', async () => {
    pay = await srv('srv_pay_open', { p_token_hash: tok1, p_device: dev1, p_periods: 1 })
    expect(pay).toMatchObject({ amount: 250, currency: 'MAD', periods: 1, origin: 'shop', status: 'open', from: '2027-02-11', until: '2027-03-10' })
    expect(pay.client).toMatchObject({ ref: atlasRef, shop_name: 'Épicerie Atlas', email: 'patron@hri.example' })
    // asked again with three months: the same request, changed
    const again = await srv('srv_pay_open', { p_token_hash: tok1, p_device: dev1, p_periods: 3 })
    expect(again).toMatchObject({ id: pay.id, amount: 750, periods: 3 })
    pay = await srv('srv_pay_open', { p_token_hash: tok1, p_device: dev1, p_periods: 1 })
    expect(pay.amount).toBe(250)
    const seen = await srv('srv_checkin', { p_token_hash: tok1, p_info: { device: dev1 } })
    expect(seen.pay).toMatchObject({ id: pay.id, amount: 250, status: 'open' })
    expect(seen.pay.client_id).toBeUndefined()
  })

  it('does not renew for less money than asked', async () => {
    await srv('srv_pay_started', { p_id: pay.id, p_provider: 'sandbox', p_ref: 'SBX-1', p_url: 'https://office.example.ma/pay/sandbox/x' })
    expect(await srv('srv_pay_find', { p_provider: 'sandbox', p_ref: 'SBX-1' })).toBe(pay.id)
    const r = await srv('srv_pay_confirm', { p_id: pay.id, p_provider: 'sandbox', p_ref: 'SBX-1', p_amount: 1 })
    expect(r).toMatchObject({ ok: false, reason: 'amount' })
    expect((await bo.sql<{ paid_until: string }>(`select paid_until::text from platform.clients where id = $1`, [atlas]))[0].paid_until).toBe('2027-02-10')
    expect((await bo.sql<{ status: string }>(`select status from platform.pay_requests where id = $1`, [pay.id]))[0].status).toBe('failed')
  })

  it('renews the contract and records the payment when the money arrives, once', async () => {
    pay = await srv('srv_pay_open', { p_token_hash: tok1, p_device: dev1, p_periods: 1 })
    const r = await srv('srv_pay_confirm', { p_id: pay.id, p_provider: 'sandbox', p_ref: 'SBX-2', p_amount: 250, p_token: 'sbx_ok_12345678' })
    expect(r).toMatchObject({ ok: true, again: false, paid_until: '2027-03-10', renewed: true })
    expect(r.receipt_no).toMatch(/^R-2027-/)
    const twice = await srv('srv_pay_confirm', { p_id: pay.id, p_provider: 'sandbox', p_ref: 'SBX-2', p_amount: 250 })
    expect(twice).toMatchObject({ ok: true, again: true })
    const money = await bo.sql<{ n: string; total: string }>(`select count(*)::text as n, sum(amount)::text as total from platform.payments where client_id = $1`, [atlas])
    expect(money[0]).toEqual({ n: '1', total: '250.00' })
    expect(await bo.sql(`select 1 from platform.pay_tokens where client_id = $1`, [atlas])).toHaveLength(1)
    const journal = await bo.sql<{ actor_name: string }>(`select actor_name from platform.journal where action = 'pay.received'`)
    expect(journal).toEqual([{ actor_name: 'Serveur' }])
    const shop = (await bo.as(bo.owner, 'bo_supervision')).shops.find((x: any) => x.client_id === atlas)
    expect(shop).toMatchObject({ paid_until: '2027-03-10', saved_card: true, licence_status: 'none' })
  })

  it('names the shop for the server to make its code, since its one computer is linked', async () => {
    const list = await srv('srv_to_sign')
    expect(list).toEqual([{ client_id: atlas, device: dev1, shop_name: 'Épicerie Atlas' }])
    const d = await srv('srv_licence_draft', { p_client: atlas, p_device: dev1 })
    expect(d.licence).toMatchObject({ kind: 'monthly', until: '2027-03-10', device: dev1 })
    const line = await srv('srv_licence_save', { p_client: atlas, p_licence: d.licence, p_code: `HRI1.${'a'.repeat(60)}.sig`, p_public_key: d.public_key, p_reason: d.reason })
    expect(line).toMatchObject({ id: d.licence.id, made_by_name: 'Serveur' })
    expect(await srv('srv_to_sign')).toEqual([])
    // the shop gets the code at its next visit, and once it says it runs on it the code counts as sent
    const first = await srv('srv_checkin', { p_token_hash: tok1, p_info: { device: dev1, licence: null } })
    expect(first.licence).toEqual({ id: d.licence.id, code: `HRI1.${'a'.repeat(60)}.sig` })
    const second = await srv('srv_checkin', { p_token_hash: tok1, p_info: { device: dev1, licence: { id: d.licence.id } } })
    expect(second.licence).toBeNull()
    const kept = await bo.sql<{ sent_how: string }>(`select sent_how from platform.licences where id = $1`, [d.licence.id])
    expect(kept[0].sent_how).toBe('server')
    expect((await bo.as(bo.owner, 'bo_supervision')).shops.find((x: any) => x.client_id === atlas).licence_status).toBe('ok')
  })

  it('prepares the next payment by itself when the end date is near, once for each end date', async () => {
    setDay('2027-03-05')
    const d = await srv('srv_daily')
    expect(d.asked).toBe(1)
    expect(d.charge).toHaveLength(1)
    expect(d.charge[0]).toMatchObject({ amount: 250, origin: 'auto', token: 'sbx_ok_12345678', token_provider: 'sandbox', shop_name: 'Épicerie Atlas' })
    expect((await srv('srv_daily')).asked).toBe(0)
    // the seller cancels it: it is not asked again for the same end date
    await bo.as(bo.sales, 'bo_pay_cancel', { p_id: d.charge[0].id })
    expect((await srv('srv_daily')).asked).toBe(0)
  })

  it('lets the seller ask, and mark a request paid by hand in one click', async () => {
    const asked = await bo.as(bo.sales, 'bo_pay_ask', { p_client: atlas, p_periods: 2 })
    expect(asked).toMatchObject({ amount: 500, origin: 'seller', status: 'open', until: '2027-05-10' })
    await refused(bo.as(bo.support, 'bo_pay_paid', { p_id: asked.id }), 'bo_not_allowed')
    const paid = await bo.as(bo.sales, 'bo_pay_paid', { p_id: asked.id, p_method: 'transfer' })
    expect(paid).toMatchObject({ ok: true, paid_until: '2027-05-10', renewed: true })
    const last = await bo.sql<{ method: string; amount: string; note: string }>(`select method, amount::text, note from platform.payments where client_id = $1 order by created_at desc limit 1`, [atlas])
    expect(last[0]).toMatchObject({ method: 'transfer', amount: '500.00' })
    await refused(bo.as(bo.sales, 'bo_pay_paid', { p_id: asked.id }), 'bo_not_found')
    expect(await srv('srv_to_sign')).toEqual([{ client_id: atlas, device: dev1, shop_name: 'Épicerie Atlas' }])
  })

  it('forgets the saved card when automatic payment is turned off', async () => {
    await bo.as(bo.owner, 'bo_shop_options', { p_client: atlas, p_options: { auto_pay: false } })
    expect(await bo.sql(`select 1 from platform.pay_tokens where client_id = $1`, [atlas])).toHaveLength(0)
    setDay('2027-05-08')
    expect((await srv('srv_daily')).asked).toBe(0)
    await bo.as(bo.owner, 'bo_shop_options', { p_client: atlas, p_options: { auto_pay: true } })
    setDay('2027-03-05')
  })

  it('refuses to prepare a payment for a licence for ever', async () => {
    const life = await addClient(bo, 'Hri Salam', { kind: 'lifetime', price: 6000, started_on: '2027-01-02', tills: 1 })
    await refused(bo.as(bo.owner, 'bo_pay_ask', { p_client: life }), 'bo_not_a_subscription')
  })
})

describe('reports and backups sent by the shop', () => {
  it('keeps a report once for each period and says whether to mail it', async () => {
    const r = await srv('srv_report', { p_token_hash: tok1, p_report: { device: dev1, kind: 'day', period: '2027-03-04', title: 'Rapport du 4 mars', body: 'Ventes 1 400,00 DH', to: 'Patron@Hri.example' } })
    expect(r).toMatchObject({ mail: true, to: 'patron@hri.example', shop_name: 'Épicerie Atlas', title: 'Rapport du 4 mars' })
    await srv('srv_report_mailed', { p_id: r.id, p_to: r.to, p_error: null })
    const again = await srv('srv_report', { p_token_hash: tok1, p_report: { device: dev1, kind: 'day', period: '2027-03-04', title: 'Rapport du 4 mars', body: 'Ventes 1 450,00 DH', to: 'patron@hri.example' } })
    expect(again).toMatchObject({ id: r.id, mail: false })
    const w = await bo.as(bo.owner, 'bo_shop_watch', { p_client: atlas })
    expect(w.reports).toHaveLength(1)
    expect(w.reports[0]).toMatchObject({ kind: 'day', period: '2027-03-04', mail_to: 'patron@hri.example' })
    expect((await bo.as(bo.support, 'bo_shop_report', { p_id: r.id })).body).toBe('Ventes 1 450,00 DH')
  })

  it('mails nothing to an address that is not one, nor when the seller turned it off', async () => {
    const bad = await srv('srv_report', { p_token_hash: tok1, p_report: { device: dev1, kind: 'week', period: '2027-W09', body: 'x', to: 'a@b.ma, c@d.ma' } })
    expect(bad).toMatchObject({ mail: false, to: null })
    await bo.as(bo.owner, 'bo_shop_options', { p_client: atlas, p_options: { report_mail: false } })
    const off = await srv('srv_report', { p_token_hash: tok1, p_report: { device: dev1, kind: 'month', period: '2027-02', body: 'x', to: 'patron@hri.example' } })
    expect(off.mail).toBe(false)
    await bo.as(bo.owner, 'bo_shop_options', { p_client: atlas, p_options: { report_mail: true } })
    await refused(srv('srv_report', { p_token_hash: tok1, p_report: { device: dev1, kind: 'hour', period: '2027-02', body: 'x' } }), 'srv_bad_request')
  })

  it('files a sealed backup under its client, and takes the same one twice without fuss', async () => {
    const org = (await bo.sql<{ org_id: string }>(`select org_id from platform.clients where id = $1`, [atlas]))[0].org_id
    const text = await packBackup({ shop: { org_id: org, name: 'Épicerie Atlas', city: 'Casablanca' }, made_at: '2027-03-04T22:10:00.000Z', app_version: '1.0.0', counts: { products: 3 } } as any,
      new Uint8Array([1, 2, 3, 4]))
    const label = readBackupLabel(text)
    const sent = { id: '00000000-0000-4000-8000-00000000aaaa', file_name: 'atlas.hribak', label, size_bytes: text.length, content: text }
    expect(await srv('srv_backup', { p_token_hash: tok1, p_device: dev1, p_backup: sent })).toMatchObject({ again: false, client_id: atlas })
    expect(await srv('srv_backup', { p_token_hash: tok1, p_device: dev1, p_backup: { ...sent, id: '00000000-0000-4000-8000-00000000aaab' } })).toEqual({ again: true })
    expect(await bo.sql(`select 1 from platform.backups where client_id = $1`, [atlas])).toHaveLength(1)
    const j = await bo.sql<{ actor_name: string }>(`select actor_name from platform.journal where action = 'backup.received'`)
    expect(j).toEqual([{ actor_name: 'Serveur' }])
  })

  it('refuses the backup of a client whose contract does not include it', async () => {
    const plain = await addClient(bo, 'Hri Nour', { kind: 'monthly', price: 150, started_on: '2027-03-01', tills: 1, modules: ['credit'] })
    const ref = (await bo.sql<{ ref: string }>(`select ref from platform.clients where id = $1`, [plain]))[0].ref
    const d = newDeviceCode()
    await bo.as(bo.owner, 'bo_device_save', { p_client: plain, p_code: d, p_name: null, p_id: null })
    const t = await token(40)
    expect((await srv('srv_hello', { p_ref: ref, p_device: d, p_token_hash: t })).state).toBe('linked')
    await refused(srv('srv_backup', { p_token_hash: t, p_device: d, p_backup: {} }), 'srv_not_included')
  })
})

describe('what stays closed', () => {
  it('stops a computer the seller no longer trusts, and a lost client', async () => {
    const w = await bo.as(bo.owner, 'bo_shop_watch', { p_client: atlas })
    const live = w.links.find((k: any) => !k.revoked_at)
    await bo.as(bo.support, 'bo_link_revoke', { p_id: live.id })
    await refused(srv('srv_checkin', { p_token_hash: tok1, p_info: { device: dev1 } }), 'srv_not_linked')
    await refused(srv('srv_pay_open', { p_token_hash: tok1, p_device: dev1 }), 'srv_not_linked')
    expect((await srv('srv_hello', { p_ref: atlasRef, p_device: dev1, p_token_hash: tok1 })).state).toBe('refused')
    // a new secret from that computer is not linked by itself any more: it waits for the seller's word
    expect(await srv('srv_hello', { p_ref: atlasRef, p_device: dev1, p_token_hash: await token(77) })).toEqual({ state: 'waiting' })
    expect((await bo.as(bo.owner, 'bo_supervision')).requests.at(-1)).toMatchObject({ device: dev1, why: 'again' })
  })

  it('keeps the server functions out of reach of the back office screens', async () => {
    await expect(bo.call('srv_checkin', { p_token_hash: tok1, p_info: {} })).rejects.toThrow()
    await expect(srv('bo_state')).rejects.toThrow()
    const reachable = await bo.sql<{ proname: string }>(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'srv%'`)
    expect(reachable).toEqual([])
  })
})
