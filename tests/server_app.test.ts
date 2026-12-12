// The online server as a whole, without a network: the back office behind its addresses, its set-up code
// and its sessions; a shop that links, pays on the trial payment page, and receives its new code signed
// by the server; reports mailed; backups filed; the stop list published by itself.
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { newDeviceCode, readLicence, readStatusList, stoppedBy } from '../src/lib/licence'
import { packBackup } from '../src/lib/backupFile'
import { migrate } from '../backoffice/src/lib/store'
import { makeKey } from '../backoffice/src/lib/signing'
import { ROUNDS, SALT, hashOf, setDay } from '../backoffice/testing/helpers'
import { createApp, ipAllowed, type App } from '../server/app'
import { sandboxPay } from '../server/pay'
import type { Mail } from '../server/mail'

const URL0 = 'https://office.example.ma'
const HOME = '203.0.113.10'
const ELSEWHERE = '198.51.100.7'
const PASS = 'la phrase de signature du vendeur'
const SETUP = 'code-de-mise-en-route-1234'

let pg: PGlite
let app: App
let clock = Date.parse('2027-01-15T10:00:00Z')
const mails: Mail[] = []
const pay = sandboxPay('secret-de-test', URL0)
let publicKey: string
let jar = ''

interface Opt { body?: unknown; raw?: string; headers?: Record<string, string>; ip?: string; cookie?: string | null }
async function send(method: string, path: string, o: Opt = {}): Promise<{ status: number; json: any; text: string; headers: Headers }> {
  const headers: Record<string, string> = { host: 'office.example.ma', ...o.headers }
  const c = o.cookie === undefined ? jar : o.cookie
  if (c) headers.cookie = c
  const body = o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body))
  if (body !== undefined && !headers['content-type']) headers['content-type'] = 'application/json'
  const res = await app.handle(new Request(`${URL0}${path}`, { method, headers, body }), o.ip ?? HOME)
  const text = await res.text()
  let json: any = null
  try { json = JSON.parse(text) } catch { /* not json */ }
  const set = res.headers.get('set-cookie')
  if (set && o.cookie === undefined) jar = set.split(';')[0]
  return { status: res.status, json, text, headers: res.headers }
}
/** A call from the back office's own page. */
const bo = (fn: string, args: Record<string, unknown> = {}, o: Opt = {}) =>
  send('POST', '/api/call', { ...o, body: { fn, args }, headers: { 'x-hri-bo': '1', origin: URL0, ...o.headers } })
/** A call from a shop program. */
const shop = (secret: string, path: string, body: unknown, o: Opt = {}) =>
  send('POST', `/shop/v1/${path}`, { ...o, body, ip: o.ip ?? ELSEWHERE, cookie: null, headers: { authorization: `Bearer ${secret}`, ...o.headers } })

const secretOf = (n: number) => n.toString(16).padStart(64, '0')

beforeAll(async () => {
  setDay('2027-01-15')
  pg = new PGlite()
  await pg.waitReady
  await migrate(pg)
  app = createApp({
    pg, pay, now: () => clock,
    mailer: { send: async (m) => { if (m.to.startsWith('panne')) throw new Error('boîte pleine'); mails.push(m) } },
    settings: { publicUrl: URL0, setupCode: SETUP, adminIps: [HOME, '192.0.2.0/24'], signingPassphrase: PASS },
    files: async (p) => p === '/index.html' ? { body: new TextEncoder().encode('<html>back office</html>') as Uint8Array<ArrayBuffer>, type: 'text/html; charset=utf-8' } : null,
  })
}, 240_000)

describe('the list of addresses', () => {
  it('reads exact addresses and ranges', () => {
    expect(ipAllowed('203.0.113.10', ['203.0.113.10'])).toBe(true)
    expect(ipAllowed('::ffff:203.0.113.10', ['203.0.113.10'])).toBe(true)
    expect(ipAllowed('203.0.113.11', ['203.0.113.10'])).toBe(false)
    expect(ipAllowed('192.0.2.200', ['192.0.2.0/24'])).toBe(true)
    expect(ipAllowed('192.0.3.1', ['192.0.2.0/24'])).toBe(false)
    expect(ipAllowed('2001:db8::1', ['2001:DB8::1'])).toBe(true)
    expect(ipAllowed('198.51.100.7', [])).toBe(true)
    expect(ipAllowed('198.51.100.7', ['not an address/99'])).toBe(false)
  })
})

describe('the back office on the server', () => {
  it('does not exist for an address that is not the seller\'s', async () => {
    expect((await send('GET', '/', { ip: ELSEWHERE })).status).toBe(404)
    expect((await bo('bo_state', {}, { ip: ELSEWHERE })).status).toBe(404)
    expect((await send('GET', '/api/export', { ip: ELSEWHERE })).status).toBe(404)
    const home = await send('GET', '/')
    expect(home.status).toBe(200)
    expect(home.text).toContain('back office')
    expect(home.headers.get('x-frame-options')).toBe('DENY')
    expect((await send('GET', '/../etc/passwd')).status).toBe(404)
    expect((await send('GET', '/%2e%2e/secret')).status).toBe(404)
  })

  it('takes calls only from its own page, and only for back office functions', async () => {
    expect((await send('POST', '/api/call', { body: { fn: 'bo_state', args: {} } })).status).toBe(403)
    expect((await bo('bo_state', {}, { headers: { origin: 'https://evil.example' } })).status).toBe(403)
    expect((await bo('srv_checkin', {})).json.error.code).toBe('bo_bad_request')
    expect((await bo('bo_state; drop table x', {})).json.error.code).toBe('bo_bad_request')
    expect((await bo('bo_me', { 'p_actor; --': 1 })).json.error.code).toBe('bo_bad_request')
    const st = await bo('bo_state')
    expect(st.json.r).toMatchObject({ has_owner: false, server: true })
  })

  it('creates the owner only with the set-up code, and only once', async () => {
    const owner = { p_name: 'Le vendeur', p_email: 'vendeur@hri.example', p_salt: SALT, p_iterations: ROUNDS, p_hash: hashOf('a') }
    expect((await bo('bo_setup_owner', owner)).json.error.code).toBe('bo_setup_code_wrong')
    expect((await bo('bo_setup_owner', { ...owner, p_setup_code: 'deviné' })).json.error.code).toBe('bo_setup_code_wrong')
    expect((await bo('bo_me')).status).toBe(401)
    const made = await bo('bo_setup_owner', { ...owner, p_setup_code: SETUP })
    expect(made.json.r).toMatchObject({ name: 'Le vendeur', role: 'owner' })
    expect(made.headers.get('set-cookie')).toMatch(/^hri_bo=[0-9a-f]{64}; Path=\/; HttpOnly; SameSite=Strict; Secure$/)
    expect((await bo('bo_setup_owner', { ...owner, p_email: 'autre@hri.example', p_setup_code: SETUP })).json.error.code).toBe('bo_already_set_up')
  })

  it('names the account from the session, never from what the page sends', async () => {
    const me = await bo('bo_me', { p_actor: '00000000-0000-4000-8000-000000000001' })
    expect(me.json.r).toMatchObject({ name: 'Le vendeur', role: 'owner' })
    expect((await bo('bo_me', {}, { cookie: null })).json.error.code).toBe('bo_not_signed_in')
    expect((await bo('bo_me', {}, { cookie: `hri_bo=${'0'.repeat(64)}` })).status).toBe(401)
  })

  it('closes a session left alone, and opens one again with the passphrase', async () => {
    clock += 31 * 60_000
    expect((await bo('bo_me')).status).toBe(401)
    const start = await bo('bo_sign_in_start', { p_email: 'vendeur@hri.example' })
    expect(start.json.r).toMatchObject({ salt: SALT, iterations: ROUNDS })
    expect((await bo('bo_sign_in', { p_email: 'vendeur@hri.example', p_hash: hashOf('f') })).json.r.ok).toBe(false)
    expect((await bo('bo_me')).status).toBe(401)
    const inn = await bo('bo_sign_in', { p_email: 'vendeur@hri.example', p_hash: hashOf('a') })
    expect(inn.json.r).toMatchObject({ ok: true, role: 'owner' })
    expect((await bo('bo_me')).json.r.name).toBe('Le vendeur')
    const before = jar
    expect((await send('POST', '/api/out', { headers: { 'x-hri-bo': '1' } })).json.r.ok).toBe(true)
    expect((await bo('bo_me', {}, { cookie: before })).status).toBe(401)
    await bo('bo_sign_in', { p_email: 'vendeur@hri.example', p_hash: hashOf('a') })
  })

  it('slows down someone who tries passphrases', async () => {
    let last = 200
    for (let i = 0; i < 31; i += 1) last = (await bo('bo_sign_in_start', { p_email: 'x@hri.example' }, { ip: '192.0.2.44', cookie: null })).status
    expect(last).toBe(429)
    clock += 61_000
    expect((await bo('bo_sign_in_start', { p_email: 'x@hri.example' }, { ip: '192.0.2.44', cookie: null })).status).toBe(200)
  })

  it('hands the whole database to the owner only', async () => {
    expect((await send('GET', '/api/export', { headers: { 'x-hri-bo': '1' }, cookie: null })).status).toBe(401)
    expect((await send('GET', '/api/export')).status).toBe(401)
    const res = await app.handle(new Request(`${URL0}/api/export`, { headers: { host: 'office.example.ma', 'x-hri-bo': '1', cookie: jar } }), HOME)
    expect(res.status).toBe(200)
    const bytes = new Uint8Array(await res.arrayBuffer())
    expect(bytes.length).toBeGreaterThan(1000)
    expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b])
  })
})

describe('a shop, from its first link to its renewed code', () => {
  let client: string
  let ref: string
  const device = newDeviceCode()
  const secret = secretOf(1)

  it('is created by the seller in his back office', async () => {
    const key = await makeKey(PASS)
    publicKey = key.publicKey
    expect((await bo('bo_key_save', { p_public_key: publicKey, p_sealed: key.sealed, p_is_demo: false })).status).toBe(200)
    const made = await bo('bo_client_save', { p_client: { shop_name: 'Épicerie Atlas', city: 'Casablanca', email: 'patron@hri.example' },
      p_contract: { kind: 'monthly', price: 250, started_on: '2027-01-10', grace_days: 5, tills: 1, modules: ['credit', 'stock', 'backup', 'reports'] } })
    client = made.json.r.id
    ref = (await pg.query<{ ref: string }>(`select ref from platform.clients where id = $1`, [client])).rows[0].ref
    await bo('bo_device_save', { p_client: client, p_code: device, p_name: 'Caisse 1', p_id: null })
    expect((await send('GET', '/api/server')).json.r).toMatchObject({ server: true, signs: true, pay: 'sandbox', pay_trial: true, mail: true })
  })

  it('is not let in without its secret', async () => {
    expect((await send('POST', '/shop/v1/checkin', { body: { device }, ip: ELSEWHERE, cookie: null })).status).toBe(401)
    expect((await shop('pas un secret', 'checkin', { device })).status).toBe(401)
    expect((await shop(secret, 'checkin', { device })).json.error.code).toBe('srv_not_linked')
    const pre = await send('OPTIONS', '/shop/v1/checkin', { ip: ELSEWHERE, cookie: null })
    expect(pre.status).toBe(204)
    expect(pre.headers.get('access-control-allow-origin')).toBe('*')
  })

  it('links, and its first visit brings its first code, signed by the server', async () => {
    const hello = await shop(secret, 'hello', { ref, device, app_version: '1.0.0' })
    expect(hello.json).toEqual({ state: 'linked', shop_name: 'Épicerie Atlas' })
    expect(hello.headers.get('access-control-allow-origin')).toBe('*')
    // the secret itself is nowhere in the database
    const kept = (await pg.query<{ token_hash: string }>(`select token_hash from platform.shop_links`)).rows
    expect(kept).toHaveLength(1)
    expect(kept[0].token_hash).not.toBe(secret)
    const t = await app.tick()
    expect(t.signed).toBe(1)
    const visit = await shop(secret, 'checkin', { device, app_version: '1.0.0', licence: null, list_serial: 0, day: '2027-01-15', figures: { sales_total: 820, tickets: 9 } })
    expect(visit.json.contract).toMatchObject({ kind: 'monthly', paid_until: '2027-02-10', can_pay: true })
    const read = await readLicence(visit.json.licence.code, [publicKey])
    expect(read).toMatchObject({ ok: true })
    if (read.ok) expect(read.licence).toMatchObject({ kind: 'monthly', until: '2027-02-10', device, client: 'Épicerie Atlas' })
    const sup = await bo('bo_supervision')
    expect(sup.json.r.totals).toMatchObject({ linked: 1, online: 1, sales_today: 820, tickets_today: 9 })
  })

  it('pays on the payment page, and the renewed code follows by itself', async () => {
    const asked = await shop(secret, 'pay', { device, periods: 1 })
    expect(asked.json).toMatchObject({ amount: 250, currency: 'MAD', until: '2027-03-10', online: true })
    expect(asked.json.url).toBe(`${URL0}/pay/sandbox/${asked.json.id}`)
    // a call that does not prove it comes from the payment company changes nothing
    const forged = await send('POST', '/pay/hook/sandbox', { body: { id: asked.json.id, amount: 250, sig: 'f'.repeat(64) }, ip: ELSEWHERE, cookie: null })
    expect(forged.status).toBe(400)
    expect((await send('POST', '/pay/hook/autre', { body: {}, ip: ELSEWHERE, cookie: null })).status).toBe(404)
    // the trial page opens only from the seller's addresses
    expect((await send('GET', `/pay/sandbox/${asked.json.id}`, { ip: ELSEWHERE, cookie: null })).status).toBe(404)
    const page = await send('GET', `/pay/sandbox/${asked.json.id}`)
    expect(page.text).toContain('250.00 MAD')
    const paid = await send('POST', '/pay/hook/sandbox', { body: { id: asked.json.id, amount: 250, sig: await pay.sign(asked.json.id, 250), token: 'sbx_ok_carte1' }, ip: ELSEWHERE, cookie: null })
    expect(paid.status).toBe(200)
    // said twice by the payment company: nothing more happens
    expect((await send('POST', '/pay/hook/sandbox', { body: { id: asked.json.id, amount: 250, sig: await pay.sign(asked.json.id, 250) }, ip: ELSEWHERE, cookie: null })).status).toBe(200)
    const money = (await pg.query<{ n: number }>(`select count(*)::int as n from platform.payments where client_id = $1`, [client])).rows[0].n
    expect(money).toBe(1)
    const visit = await shop(secret, 'checkin', { device, licence: { id: 'L-000001' }, list_serial: 0 })
    expect(visit.json.contract.paid_until).toBe('2027-03-10')
    expect(visit.json.pay).toBeNull()
    const read = await readLicence(visit.json.licence.code, [publicKey])
    expect(read.ok && read.licence.until).toBe('2027-03-10')
    // once the shop runs on it, the code counts as delivered
    const next = await shop(secret, 'checkin', { device, licence: { id: visit.json.licence.id }, list_serial: 0 })
    expect(next.json.licence).toBeNull()
    const line = (await bo('bo_licences')).json.r
    expect(JSON.stringify(line)).toContain('"sent_how":"server"')
    expect((await send('GET', '/pay/done', { ip: ELSEWHERE, cookie: null })).text).toContain('Merci')
  })

  it('debits the saved card by itself a few days before the end date', async () => {
    setDay('2027-03-06')
    clock += 2 * 3_600_000
    await bo('bo_sign_in', { p_email: 'vendeur@hri.example', p_hash: hashOf('a') })
    const t = await app.tick()
    expect(t).toMatchObject({ asked: 1, charged: 1, signed: 1 })
    const visit = await shop(secret, 'checkin', { device, licence: { id: 'L-000002' }, list_serial: 0 })
    expect(visit.json.contract.paid_until).toBe('2027-04-10')
    const read = await readLicence(visit.json.licence.code, [publicKey])
    expect(read.ok && read.licence.until).toBe('2027-04-10')
    const pays = (await pg.query<{ origin: string; status: string }>(`select origin, status from platform.pay_requests order by created_at`)).rows
    expect(pays).toEqual([{ origin: 'shop', status: 'paid' }, { origin: 'auto', status: 'paid' }])
  })

  it('receives a kept report and mails it to the owner of the shop', async () => {
    const r = await shop(secret, 'report', { device, kind: 'day', period: '2027-03-05', title: 'Rapport du 5 mars 2027', body: 'Ventes : 1 400,00 DH\nTickets : 16', to: 'patron@hri.example' })
    expect(r.json).toEqual({ kept: true, channel: 'email', mailed: true, mail: true, already: false, wa_sent: false, wa: false, wa_already: false })
    expect(mails).toHaveLength(1)
    expect(mails[0]).toMatchObject({ to: 'patron@hri.example', subject: 'Épicerie Atlas · Rapport du 5 mars 2027' })
    expect(mails[0].text).toContain('Ventes : 1 400,00 DH')
    // the same report again is not mailed twice
    expect((await shop(secret, 'report', { device, kind: 'day', period: '2027-03-05', title: 'Rapport du 5 mars 2027', body: 'x', to: 'patron@hri.example' })).json).toMatchObject({ mailed: false, already: true })
    expect(mails).toHaveLength(1)
    // a mail that fails is noted, and tried again with the next sending
    const failed = await shop(secret, 'report', { device, kind: 'week', period: '2027-W09', title: 'Semaine 9', body: 'y', to: 'panne@hri.example' })
    expect(failed.json.mailed).toBe(false)
    const w = await bo('bo_shop_watch', { p_client: client })
    expect(w.json.r.reports.find((x: any) => x.kind === 'week').mail_error).toContain('boîte pleine')
  })

  it('files the backup the shop sends', async () => {
    const org = '11111111-2222-4333-8444-555555555555'
    const text = await packBackup({ shop: { org_id: org, name: 'Épicerie Atlas', city: 'Casablanca' }, made_at: '2027-03-05T22:10:00.000Z', app_version: '1.0.0',
      device, licence_id: null, migrations: [], counts: { products: 3 } }, new Uint8Array([1, 2, 3, 4]))
    const put = (body: string, more: Record<string, string> = {}) => send('PUT', `/shop/v1/backups/L-000003/${encodeURIComponent('atlas 5 mars.hribak')}`,
      { raw: body, ip: ELSEWHERE, cookie: null, headers: { authorization: `Bearer ${secret}`, 'x-hri-device': device, 'content-type': 'application/octet-stream', ...more } })
    expect((await put(text)).status).toBe(201)
    expect((await put(text)).json).toEqual({ ok: true, again: true })
    expect((await put('pas une sauvegarde')).status).toBe(400)
    expect((await put(text, { 'x-hri-device': newDeviceCode() })).status).toBe(401)
    const list = (await pg.query<{ file_name: string }>(`select file_name from platform.backups where client_id = $1`, [client])).rows
    expect(list).toEqual([{ file_name: 'atlas 5 mars.hribak' }])
  })

  it('learns from the server that its licence was stopped', async () => {
    const live = (await pg.query<{ id: string }>(`select id from platform.licences where client_id = $1 and replaced_by is null`, [client])).rows[0].id
    expect((await bo('bo_licence_stop', { p_id: live, p_reason: 'unpaid' })).status).toBe(200)
    const t = await app.tick()
    expect(t.list).toBe(true)
    const visit = await shop(secret, 'checkin', { device, licence: { id: live }, list_serial: 0 })
    const read = await readStatusList(visit.json.stop_list, [publicKey])
    expect(read.ok).toBe(true)
    if (read.ok) expect(stoppedBy(read.list, live)).toMatchObject({ id: live })
    // a shop that already has this list is not sent it again
    const again = await shop(secret, 'checkin', { device, licence: { id: live }, list_serial: read.ok ? read.list.serial : 0 })
    expect(again.json.stop_list).toBeNull()
    expect((await app.tick()).list).toBe(false)
  })
})

describe('a server without the signing passphrase', () => {
  it('prepares nothing by itself and says why', async () => {
    const other = createApp({ pg, settings: { publicUrl: URL0, setupCode: SETUP, adminIps: [], signingPassphrase: null } })
    expect(await other.facts()).toMatchObject({ signs: false, key_problem: 'no_passphrase', pay: null, mail: false })
    const wrong = createApp({ pg, settings: { publicUrl: URL0, signingPassphrase: 'pas la bonne' } })
    expect(await wrong.facts()).toMatchObject({ signs: false, key_problem: 'wrong_passphrase' })
    // with no payment company, a shop that asks to pay is told to see the seller
    const made = await bo('bo_client_save', { p_client: { shop_name: 'Hri Nour', city: 'Fès' }, p_contract: { kind: 'yearly', price: 1800, started_on: '2027-03-01', tills: 1 } })
    const ref = (await pg.query<{ ref: string }>(`select ref from platform.clients where id = $1`, [made.json.r.id])).rows[0].ref
    const d = newDeviceCode()
    await bo('bo_device_save', { p_client: made.json.r.id, p_code: d, p_name: null, p_id: null })
    const hdr = { authorization: `Bearer ${secretOf(2)}`, 'content-type': 'application/json' }
    const call = async (path: string, body: unknown) => {
      const res = await other.handle(new Request(`${URL0}/shop/v1/${path}`, { method: 'POST', headers: hdr, body: JSON.stringify(body) }), ELSEWHERE)
      return res.json() as Promise<any>
    }
    expect((await call('hello', { ref, device: d })).state).toBe('linked')
    expect((await other.tick()).signed).toBe(0)
    const asked = await call('pay', { device: d, periods: 1 })
    expect(asked).toMatchObject({ amount: 1800, url: null, online: false })
    // the seller marks it paid by hand in one click, on the server that signs: the code is made at once
    const paid = await bo('bo_pay_paid', { p_id: asked.id, p_method: 'cash' })
    expect(paid.json.r).toMatchObject({ ok: true, renewed: true })
    const lic = (await pg.query<{ n: number }>(`select count(*)::int as n from platform.licences where client_id = $1`, [made.json.r.id])).rows[0].n
    expect(lic).toBe(1)
  })
})
