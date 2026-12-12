// What the seller sets for one client alone, from his back office on the server: whether this client pays by
// card or by hand, whether its reports also leave by WhatsApp and to which number, a kept report sent again,
// a saved card forgotten. And the WhatsApp sender itself, against a stand-in for Meta's service.
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { newDeviceCode } from '../src/lib/licence'
import { migrate } from '../backoffice/src/lib/store'
import { ROUNDS, SALT, hashOf, setDay } from '../backoffice/testing/helpers'
import { createApp, type App } from '../server/app'
import { sandboxPay } from '../server/pay'
import type { Mail } from '../server/mail'
import { briefOf, flat, metaWhatsApp, readLangs, type WaMessage } from '../server/whatsapp'

const URL0 = 'https://office.example.ma'
const HOME = '203.0.113.10'
const ELSEWHERE = '198.51.100.7'
const SETUP = 'code-de-mise-en-route-1234'

let pg: PGlite
let app: App
let bare: App
const clock = Date.parse('2027-01-15T10:00:00Z')
const mails: Mail[] = []
const sent: WaMessage[] = []
let waDown = false
const pay = sandboxPay('secret-de-test', URL0)
let jar = ''

interface Opt { body?: unknown; headers?: Record<string, string>; ip?: string; cookie?: string | null; on?: App }
async function send(method: string, path: string, o: Opt = {}): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = { host: 'office.example.ma', ...o.headers }
  const c = o.cookie === undefined ? jar : o.cookie
  if (c) headers.cookie = c
  const body = o.body === undefined ? undefined : JSON.stringify(o.body)
  if (body !== undefined) headers['content-type'] = 'application/json'
  const res = await (o.on ?? app).handle(new Request(`${URL0}${path}`, { method, headers, body }), o.ip ?? HOME)
  const text = await res.text()
  let json: any = null
  try { json = JSON.parse(text) } catch { /* not json */ }
  const set = res.headers.get('set-cookie')
  if (set && o.cookie === undefined) jar = set.split(';')[0]
  return { status: res.status, json }
}
const bo = (fn: string, args: Record<string, unknown> = {}, o: Opt = {}) =>
  send('POST', '/api/call', { ...o, body: { fn, args }, headers: { 'x-hri-bo': '1', origin: URL0, ...o.headers } })
const shop = (secret: string, path: string, body: unknown, o: Opt = {}) =>
  send('POST', `/shop/v1/${path}`, { ...o, body, ip: ELSEWHERE, cookie: null, headers: { authorization: `Bearer ${secret}` } })
const again = (id: string, channel: string, o: Opt = {}) =>
  send('POST', '/api/report-send', { ...o, body: { id, channel }, headers: { 'x-hri-bo': '1', origin: URL0, ...o.headers } })

const secret = '5'.padStart(64, '0')
const device = newDeviceCode()
let client: string

beforeAll(async () => {
  setDay('2027-01-15')
  pg = new PGlite()
  await pg.waitReady
  await migrate(pg)
  const settings = { publicUrl: URL0, setupCode: SETUP, adminIps: [HOME], signingPassphrase: null }
  app = createApp({
    pg, pay, now: () => clock, settings,
    mailer: { send: async (m) => { mails.push(m) } },
    whatsapp: { name: 'essai', send: async (m) => { if (waDown) throw new Error('Meta 131026 : numéro sans WhatsApp'); sent.push(m); return { id: 'wamid.1' } } },
  })
  // The same database behind a server with no payment company connected and no WhatsApp account.
  bare = createApp({ pg, now: () => clock, settings, payWanted: 'naps' })
  await bo('bo_setup_owner', { p_name: 'Le vendeur', p_email: 'vendeur@hri.example', p_salt: SALT, p_iterations: ROUNDS, p_hash: hashOf('a'), p_setup_code: SETUP })
  const made = await bo('bo_client_save', { p_client: { shop_name: 'Hri Salam', city: 'Meknès', phone: '06 12 34 56 78', email: 'patron@hri.example' },
    p_contract: { kind: 'monthly', price: 300, started_on: '2027-01-10', grace_days: 5, tills: 1, modules: ['credit', 'stock', 'reports'] } })
  client = made.json.r.id
  const ref = (await pg.query<{ ref: string }>(`select ref from platform.clients where id = $1`, [client])).rows[0].ref
  await bo('bo_device_save', { p_client: client, p_code: device, p_name: 'Caisse 1', p_id: null })
  expect((await shop(secret, 'hello', { ref, device, app_version: '1.0.0' })).json.state).toBe('linked')
}, 240_000)

const watch = async () => (await bo('bo_shop_watch', { p_client: client })).json.r
const options = (o: Record<string, unknown>) => bo('bo_shop_options', { p_client: client, p_options: o })
const report = (period: string, more: Record<string, unknown>) =>
  shop(secret, 'report', { device, kind: 'day', period, title: `Rapport du ${period}`, body: `Hri Salam · ${period}\nVentes : 1 400,00 DH\nTickets : 16\n— HRI`, brief: 'Ventes 1 400,00 DH · Tickets 16', ...more })

describe('the WhatsApp sender', () => {
  it('puts a text on one line and shortens it', () => {
    expect(flat('  Ventes :\n\t1 400  DH ', 80)).toBe('Ventes : 1 400 DH')
    expect(flat('abcdefghij', 6)).toBe('abcde…')
    expect(briefOf('Hri Salam · 5 mars\nVentes : 1 400,00 DH\nTickets : 16\n— HRI')).toBe('Ventes : 1 400,00 DH · Tickets : 16')
    expect(briefOf('une seule ligne')).toBe('une seule ligne')
    expect(briefOf(`Titre\n${'x'.repeat(400)}\n${'y'.repeat(400)}\nfin`).length).toBeLessThanOrEqual(600)
  })

  it('reads which template language serves each client language', () => {
    expect(readLangs('fr')).toEqual({ langs: { fr: 'fr' }, first: 'fr' })
    expect(readLangs('ar, fr ,en:en_US')).toEqual({ langs: { ar: 'ar', fr: 'fr', en: 'en_US' }, first: 'ar' })
    expect(readLangs('')).toBeNull()
    expect(readLangs('fr;ar')).toBeNull()
    expect(readLangs('de')).toBeNull()
  })

  it('asks Meta for a template message, with the three blanks filled', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const meta = metaWhatsApp({ token: 'jeton-de-test-0123456789', phoneId: '106540352242922', template: 'hri_rapport', langs: { fr: 'fr', ar: 'ar' }, first: 'fr', version: 'v26.0',
      fetcher: (async (url: any, init: any) => { calls.push({ url: String(url), init }); return new Response(JSON.stringify({ messages: [{ id: 'wamid.ABC' }] }), { status: 200 }) }) as typeof fetch })
    const r = await meta.send({ to: '+212 6 61-23-45-67', lang: 'en', shop: 'Hri\nSalam', title: 'Rapport du 5 mars', brief: 'Ventes 1 400,00 DH · Tickets 16' })
    expect(r).toEqual({ id: 'wamid.ABC' })
    expect(calls[0].url).toBe('https://graph.facebook.com/v26.0/106540352242922/messages')
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe('Bearer jeton-de-test-0123456789')
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      messaging_product: 'whatsapp', recipient_type: 'individual', to: '212661234567', type: 'template',
      // a client whose language has no template gets the first one
      template: { name: 'hri_rapport', language: { code: 'fr' }, components: [{ type: 'body', parameters: [
        { type: 'text', text: 'Hri Salam' }, { type: 'text', text: 'Rapport du 5 mars' }, { type: 'text', text: 'Ventes 1 400,00 DH · Tickets 16' },
      ] }] },
    })
  })

  it('says why Meta refused, and never the token', async () => {
    const meta = (res: () => Promise<Response>) => metaWhatsApp({ token: 'jeton-de-test-0123456789', phoneId: '1065403522', template: 'hri_rapport', langs: { fr: 'fr' }, first: 'fr', version: 'v26.0', fetcher: res as typeof fetch })
    const m: WaMessage = { to: '212661234567', lang: 'fr', shop: 'Hri Salam', title: 'Rapport', brief: 'Ventes 10' }
    const refused = meta(async () => new Response(JSON.stringify({ error: { code: 132001, message: 'Template name does not exist in the translation', error_data: { details: 'template hri_rapport does not exist in fr' } } }), { status: 404 }))
    await expect(refused.send(m)).rejects.toThrow('Meta 132001 : template hri_rapport does not exist in fr')
    await expect(meta(async () => new Response('<html>', { status: 502 })).send(m)).rejects.toThrow('Meta 502 : refusé')
    const down = meta(async () => { throw new Error('socket jeton-de-test-0123456789') })
    await expect(down.send(m)).rejects.toThrow('Meta ne répond pas')
    await expect(down.send({ ...m, to: '12' })).rejects.toThrow('numéro incorrect')
  })
})

describe('what the server says of itself', () => {
  it('names the payment company that is chosen but not connected, and whether WhatsApp is set', async () => {
    expect((await send('GET', '/api/server')).json.r).toMatchObject({ pay: 'sandbox', pay_wanted: null, whatsapp: true, mail: true })
    expect(await bare.facts()).toMatchObject({ pay: null, pay_wanted: 'naps', whatsapp: false, mail: false })
  })
})

describe('reports by WhatsApp, client by client', () => {
  it('sends nothing until the seller switches it on for this client', async () => {
    const w = await watch()
    expect(w).toMatchObject({ report_whatsapp: false, pay_online: true, wa_number: null, wa: { number: '212612345678', from: 'file' } })
    expect((await shop(secret, 'checkin', { device, licence: null, list_serial: 0 })).json).toMatchObject({ reports: true, reports_wa: false })
    const r = await report('2027-01-10', { channel: 'whatsapp', to: '06 11 22 33 44' })
    expect(r.json).toMatchObject({ kept: true, channel: 'whatsapp', wa: false, wa_sent: false, wa_already: false, mailed: false })
    expect(sent).toHaveLength(0)
    // the number the owner typed in the shop is remembered all the same, and comes before the file's phone
    expect((await watch()).wa).toEqual({ number: '212611223344', from: 'shop' })
  })

  it('sends each report once, to the number the owner typed in the shop', async () => {
    expect((await options({ report_whatsapp: true })).json.r).toMatchObject({ report_whatsapp: true })
    expect((await shop(secret, 'checkin', { device, licence: null, list_serial: 0 })).json).toMatchObject({ reports: true, reports_wa: true })
    const r = await report('2027-01-11', { channel: 'whatsapp', to: '0611223344' })
    expect(r.json).toMatchObject({ kept: true, channel: 'whatsapp', wa: true, wa_sent: true, wa_already: false })
    expect(sent).toEqual([{ to: '212611223344', lang: 'fr', shop: 'Hri Salam', title: 'Rapport du 2027-01-11', brief: 'Ventes 1 400,00 DH · Tickets 16' }])
    // the shop is never told which number was used
    expect(JSON.stringify(r.json)).not.toContain('2126')
    expect((await report('2027-01-11', { channel: 'whatsapp', to: '0611223344' })).json).toMatchObject({ wa: false, wa_sent: false, wa_already: true })
    expect(sent).toHaveLength(1)
    const line = (await watch()).reports.find((x: any) => x.period === '2027-01-11')
    expect(line).toMatchObject({ wa_to: '212611223344', wa_error: null })
    expect(line.wa_at).toBeTruthy()
  })

  it('does not send by WhatsApp a report that was handed for e-mail', async () => {
    const r = await report('2027-01-12', { channel: 'email', to: 'patron@hri.example' })
    expect(r.json).toMatchObject({ channel: 'email', mailed: true, wa: false, wa_sent: false })
    expect(sent).toHaveLength(1)
    expect(mails).toHaveLength(1)
  })

  it('uses the number the seller chose, before any other', async () => {
    expect((await options({ wa_number: 'pas un numéro' })).json.error.code).toBe('bo_phone_wrong')
    expect((await options({ wa_number: '+212 6 99 88 77 66' })).json.r.wa_number).toBe('212699887766')
    expect((await watch()).wa).toEqual({ number: '212699887766', from: 'seller' })
    // a report the owner has no WhatsApp line for is handed as "server", and goes to that number
    const r = await report('2027-01-13', { channel: 'server', to: '' })
    expect(r.json).toMatchObject({ channel: 'server', wa_sent: true })
    expect(sent[1].to).toBe('212699887766')
    // emptied, the shop's own number serves again
    expect((await options({ wa_number: '' })).json.r.wa_number).toBeNull()
    expect((await watch()).wa.from).toBe('shop')
  })

  it('notes a message Meta refused, and the seller sends it again from his back office', async () => {
    waDown = true
    const r = await report('2027-01-14', { channel: 'whatsapp', to: '0611223344' })
    expect(r.json).toMatchObject({ wa: true, wa_sent: false })
    const line = (await watch()).reports.find((x: any) => x.period === '2027-01-14')
    expect(line.wa_error).toContain('131026')
    expect(line.wa_at).toBeNull()
    expect((await again(line.id, 'whatsapp')).json.r).toMatchObject({ sent: false, to: '212611223344' })
    waDown = false
    expect((await again(line.id, 'whatsapp')).json.r).toEqual({ sent: true, to: '212611223344', error: null })
    expect(sent[sent.length - 1]).toMatchObject({ to: '212611223344', title: 'Rapport du 2027-01-14' })
    const after = (await watch()).reports.find((x: any) => x.period === '2027-01-14')
    expect(after.wa_at).toBeTruthy()
    expect(after.wa_error).toBeNull()
    // by e-mail, a report never mailed goes to the address in the client's file
    expect((await again(line.id, 'email')).json.r).toEqual({ sent: true, to: 'patron@hri.example', error: null })
    expect(mails[mails.length - 1]).toMatchObject({ to: 'patron@hri.example', subject: 'Hri Salam · Rapport du 2027-01-14' })
    const j = await bo('bo_journal', { p_filter: { family: 'report', limit: 10 } })
    expect(JSON.stringify(j.json.r)).toContain('report.sent_again')
  })

  it('sends again only for the seller, from his own page, on a server that is connected', async () => {
    const id = (await watch()).reports[0].id
    expect((await again(id, 'whatsapp', { cookie: null })).status).toBe(401)
    expect((await again(id, 'whatsapp', { headers: { origin: 'https://evil.example' } })).status).toBe(403)
    expect((await again(id, 'whatsapp', { ip: ELSEWHERE })).status).toBe(404)
    expect((await again(id, 'sms')).json.error.code).toBe('bo_bad_request')
    expect((await again('pas-un-id', 'email')).json.error.code).toBe('bo_bad_request')
    expect((await again('00000000-0000-4000-8000-000000000009', 'email')).json.error.code).toBe('bo_not_found')
    // the same seller, signed in on a server with no e-mail account and no WhatsApp account
    const mine = jar
    await bo('bo_sign_in', { p_email: 'vendeur@hri.example', p_hash: hashOf('a') }, { on: bare })
    expect((await again(id, 'whatsapp', { on: bare })).json.error).toMatchObject({ code: 'bo_not_connected', detail: { channel: 'whatsapp' } })
    expect((await again(id, 'email', { on: bare })).json.error.code).toBe('bo_not_connected')
    jar = mine
  })

  it('stops as soon as the seller switches it off', async () => {
    await options({ report_whatsapp: false })
    const before = sent.length
    expect((await report('2027-01-15', { channel: 'whatsapp', to: '0611223344' })).json).toMatchObject({ wa: false, wa_sent: false })
    expect(sent).toHaveLength(before)
    expect((await shop(secret, 'checkin', { device, licence: null, list_serial: 0 })).json).toMatchObject({ reports_wa: false })
  })
})

describe('paying by card, client by client', () => {
  it('gives the payment page to a client who may pay online, and keeps the card', async () => {
    const asked = await shop(secret, 'pay', { device, periods: 1 })
    expect(asked.json).toMatchObject({ amount: 300, online: true })
    expect(asked.json.url).toBe(`${URL0}/pay/sandbox/${asked.json.id}`)
    const paid = await send('POST', '/pay/hook/sandbox', { body: { id: asked.json.id, amount: 300, sig: await pay.sign(asked.json.id, 300), token: 'sbx_ok_carte1' }, ip: ELSEWHERE, cookie: null })
    expect(paid.status).toBe(200)
    expect((await watch()).saved_card).toBe(true)
  })

  it('forgets the saved card when the seller says so', async () => {
    expect((await bo('bo_pay_forget_card', { p_client: client })).json.r).toEqual({ ok: true, had: true })
    expect((await watch()).saved_card).toBe(false)
    expect((await bo('bo_pay_forget_card', { p_client: client })).json.r).toEqual({ ok: true, had: false })
    expect((await bo('bo_pay_forget_card', { p_client: '00000000-0000-4000-8000-000000000009' })).json.error.code).toBe('bo_not_found')
    const j = await bo('bo_journal', { p_filter: { family: 'pay', limit: 20 } })
    expect(JSON.stringify(j.json.r)).toContain('pay.card_forgotten')
  })

  it('shows no payment page to a client the seller collects by hand', async () => {
    const open = await shop(secret, 'pay', { device, periods: 1 })
    expect(open.json.url).toContain('/pay/sandbox/')
    expect((await options({ pay_online: false })).json.r).toMatchObject({ pay_online: false, auto_pay: true })
    // the request that was waiting stays, without its page
    const now = await shop(secret, 'pay', { device, periods: 1 })
    expect(now.json).toMatchObject({ id: open.json.id, amount: 300, url: null, online: false })
    const visit = await shop(secret, 'checkin', { device, licence: null, list_serial: 0 })
    expect(visit.json.pay).toMatchObject({ id: open.json.id })
    expect(visit.json.pay.url ?? null).toBeNull()
    // the seller marks it paid by hand
    expect((await bo('bo_pay_paid', { p_id: open.json.id, p_method: 'cash' })).json.r).toMatchObject({ ok: true })
    // switched back on, the next request has its page again
    await options({ pay_online: true })
    const next = await shop(secret, 'pay', { device, periods: 1 })
    expect(next.json.online).toBe(true)
    expect(next.json.url).toBe(`${URL0}/pay/sandbox/${next.json.id}`)
  })

  it('lets only an account that may change contracts decide how a client pays', async () => {
    const made = await bo('bo_account_save', { p_account: { name: 'Assistance', email: 'aide@hri.example', role: 'support', salt: SALT, iterations: ROUNDS, hash: hashOf('b') } })
    expect(made.status).toBe(200)
    const mine = jar
    await bo('bo_sign_in', { p_email: 'aide@hri.example', p_hash: hashOf('b') })
    expect((await options({ pay_online: false })).json.error.code).toBe('bo_not_allowed')
    expect((await bo('bo_pay_forget_card', { p_client: client })).json.error.code).toBe('bo_not_allowed')
    jar = mine
  })
})
