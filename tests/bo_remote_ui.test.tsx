// @vitest-environment jsdom
// The back office as the seller's server serves it: the same screens, but every call goes through the
// server (here without a network), the first account needs the set-up code, and the Supervision page fills:
// a computer asks to be linked and is approved in one click, its day's totals show, a payment is asked,
// marked paid by hand, and the renewed code is signed by the server itself. In French, Arabic and English.
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { webcrypto } from 'node:crypto'
import { I18nProvider, translate } from '../src/lib/i18n'
import { newDeviceCode, readLicence } from '../src/lib/licence'
import type { Lang } from '../src/lib/types'
import { ToastProvider } from '../src/ui/kit'
import App from '../backoffice/src/App'
import { downloads } from '../backoffice/src/lib/share'
import { KEY_FILE_NAME } from '../backoffice/src/lib/signing'
import { call, migrate } from '../backoffice/src/lib/store'
import { createApp, type App as ServerApp } from '../server/app'
import type { WaMessage } from '../server/whatsapp'

if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })

const URL0 = 'https://office.example.ma'
const HOME = '203.0.113.10'
const ELSEWHERE = '198.51.100.7'
const SETUP = 'code-de-mise-en-route-1234'
const OWNER_PASS = 'phrase du vendeur 2027'
const SIGN_PASS = 'phrase de signature longue'

let app: ServerApp
let pg: PGlite
let jar = ''
const seen: string[] = []
const waSent: WaMessage[] = []
/** What stands for the network between the page and its server: same origin, the page's cookie, the seller's address. */
const network = async (path: string, init: RequestInit): Promise<Response> => {
  seen.push(path)
  const headers = new Headers(init.headers)
  headers.set('host', 'office.example.ma')
  headers.set('origin', URL0)
  if (jar) headers.set('cookie', jar)
  const res = await app.handle(new Request(`${URL0}/${path}`, { method: init.method, headers, body: init.body as string | undefined }), HOME)
  const set = res.headers.get('set-cookie')
  if (set) jar = set.split(';')[0]
  return res
}
;(globalThis as { __HRI_BO_TEST__?: unknown }).__HRI_BO_TEST__ = { memory: true, iterations: 1000, today: '2027-01-15', remote: network }

/** A shop program calling the server from its own address. */
async function shop(secret: string, path: string, body: unknown): Promise<any> {
  const res = await app.handle(new Request(`${URL0}/shop/v1/${path}`, { method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` }, body: JSON.stringify(body) }), ELSEWHERE)
  return res.json()
}

let lang: Lang = 'fr'
const tx = (key: string, vars?: Record<string, string | number>): string => {
  const s = translate(lang, key, vars)
  if (s === null) throw new Error(`no text for ${key}`)
  return s
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const typeInto = (el: Element, value: string) => fireEvent.change(el, { target: { value } })
const field = (name: string) => {
  const el = document.querySelector<HTMLInputElement>(`input[name="${name}"]`)
  if (!el) throw new Error(`no field ${name}`)
  return el
}
const button = (name: string, root: HTMLElement = document.body) => within(root).getByRole('button', { name })
const dialogs = () => [...document.querySelectorAll<HTMLElement>('[role=dialog]')]
const topDialog = () => { const d = dialogs(); return d[d.length - 1] }
const main = () => document.querySelector('main') as HTMLElement

async function settle() {
  for (let round = 0; round < 2; round++) {
    await sleep(40)
    await waitFor(() => { if (document.querySelector('.animate-spin')) throw new Error('still loading') }, { timeout: 30_000, interval: 40 })
  }
}

const problems: string[] = []
const realError = console.error
beforeAll(async () => {
  console.error = (...a: unknown[]) => {
    const s = a.map((x) => (x instanceof Error ? x.stack ?? x.message : String(x))).join(' ')
    if (/not wrapped in act|not configured to support act/.test(s)) return
    problems.push(s.slice(0, 600))
  }
  window.addEventListener('error', (e) => problems.push(`uncaught: ${e.error?.stack ?? e.message}`))
  pg = new PGlite()
  await pg.waitReady
  await migrate(pg)
  // A server where NAPS is chosen but not connected yet, with the seller's WhatsApp account set and no e-mail account.
  app = createApp({ pg, payWanted: 'naps', whatsapp: { name: 'essai', send: async (m) => { waSent.push(m); return { id: 'wamid.1' } } },
    settings: { publicUrl: URL0, setupCode: SETUP, adminIps: [HOME], signingPassphrase: SIGN_PASS } })
}, 240_000)
afterAll(() => { console.error = realError; cleanup() })

const RAW_KEY = /(?:^|[\s(>·:])((?:bo|err)\.[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*)/
function check(where: string) {
  const refused = [...document.querySelectorAll('div.p-4 > div.rounded-btn.bg-bad-tint')].map((e) => e.textContent)
  expect(refused, `${where}: the screen shows a refusal`).toEqual([])
  const labels = [...document.querySelectorAll('[title], [aria-label], [placeholder]')]
    .flatMap((e) => ['title', 'aria-label', 'placeholder'].map((n) => e.getAttribute(n) ?? ''))
  const leak = [document.body.textContent ?? '', ...labels].map((s) => s.match(RAW_KEY)).find(Boolean)
  expect(leak?.[1], `${where}: a text key is shown instead of its sentence`).toBeUndefined()
  expect(main()?.textContent?.trim().length, `${where}: the screen is empty`).toBeGreaterThan(20)
  expect(problems, `${where}: the page complained`).toEqual([])
}

const menu = () => [...document.querySelectorAll<HTMLButtonElement>('aside nav button')]
async function open(page: string) {
  const b = menu().find((x) => x.textContent === tx(`bo.nav.${page}`))
  if (!b) throw new Error(`"${tx(`bo.nav.${page}`)}" is not in the menu`)
  fireEvent.click(b)
  await settle()
}
async function setLang(l: Lang) {
  const label = { fr: 'FR', ar: 'ع', en: 'EN' }[l]
  fireEvent.click(within(document.querySelector('aside') as HTMLElement).getByRole('button', { name: label }))
  lang = l
  await settle()
}
/** Leaves the page and comes back, so that it asks the server again. */
async function reopenWatch() { await open('today'); await open('watch') }

let publicKey = ''
let client = ''
let ref = ''
const device = newDeviceCode()
const secret = 'ab'.repeat(32)

describe('the back office on the seller’s server', () => {
  beforeAll(() => { render(<I18nProvider><ToastProvider><App /></ToastProvider></I18nProvider>) })

  it('creates the first account only with the set-up code, then the signing key', async () => {
    await screen.findByText(tx('bo.first.title'), undefined, { timeout: 120_000 })
    typeInto(field('name'), 'Youssef Vendeur')
    typeInto(field('email'), 'vendeur@hri.example')
    typeInto(field('pass'), OWNER_PASS)
    typeInto(field('pass-2'), OWNER_PASS)
    expect((button(tx('bo.first.create')) as HTMLButtonElement).disabled).toBe(true)   // not without the set-up code
    typeInto(field('setup-code'), 'pas-le-bon-code')
    fireEvent.click(button(tx('bo.first.create')))
    await waitFor(() => expect(document.body.textContent).toContain(tx('err.bo_setup_code_wrong')), { timeout: 30_000 })
    typeInto(field('setup-code'), SETUP)
    fireEvent.click(button(tx('bo.first.create')))
    await screen.findByText(tx('bo.first.key_title'), undefined, { timeout: 30_000 })
    expect(jar).toMatch(/^hri_bo=[0-9a-f]{64}$/)

    typeInto(field('sign-pass'), SIGN_PASS)
    typeInto(field('sign-pass-2'), SIGN_PASS)
    fireEvent.click(button(tx('bo.key.make_button')))
    await screen.findByText(tx('bo.key.made'), undefined, { timeout: 30_000 })
    fireEvent.click(button(tx('bo.key.copy_download')))
    publicKey = JSON.parse(downloads.find((d) => d.name === KEY_FILE_NAME)!.text).public_key
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(button(tx('bo.common.continue')))

    await screen.findByText(tx('bo.first.config_title'))
    fireEvent.click(await screen.findByRole('button', { name: tx('bo.config.download') }, { timeout: 30_000 }))
    await waitFor(() => expect(downloads.some((d) => d.name === 'hri-config.json')).toBe(true))
    // the shops' settings file says where the server is
    expect(JSON.parse(downloads.find((d) => d.name === 'hri-config.json')!.text)).toMatchObject({ mode: 'local', licencePublicKeys: [publicKey], server: URL0 })
    fireEvent.click(button(tx('bo.first.enter')))
    await waitFor(() => expect(document.querySelector('aside nav')).not.toBeNull(), { timeout: 30_000 })
    await settle()
    check('today, empty')
    // nothing lives in this browser: every call went to the server
    expect(seen.filter((p) => p === 'api/call').length).toBeGreaterThan(5)
  }, 240_000)

  it('shows the Supervision page, empty, and what the server does by itself', async () => {
    await open('watch')
    expect(main().textContent).toContain(tx('bo.watch.srv_title'))
    expect(main().textContent).toContain(tx('bo.watch.srv_signs_yes'))
    expect(main().textContent).toContain(tx('bo.watch.srv_pay_wanted', { name: 'NAPS' }))
    expect(main().textContent).toContain(tx('bo.watch.srv_wa_yes'))
    expect(main().textContent).toContain(tx('bo.watch.srv_mail_no'))
    expect(main().textContent).toContain(tx('bo.watch.none'))
    check('supervision, empty')
  }, 60_000)

  it('approves in one click a computer that asks to be linked, and the server signs its first code', async () => {
    const made = await call<{ id: string }>('bo_client_save', { p_client: { shop_name: 'Épicerie Atlas', city: 'Casablanca', email: 'patron@hri.example' },
      p_contract: { kind: 'monthly', price: 250, started_on: '2027-01-10', grace_days: 5, tills: 1, modules: ['credit', 'stock', 'backup', 'reports'] } })
    client = made.id
    ref = (await pg.query<{ ref: string }>(`select ref from platform.clients where id = $1`, [client])).rows[0].ref
    // a computer the seller never registered: it waits
    expect(await shop(secret, 'hello', { ref, device, app_version: '1.0.0' })).toEqual({ state: 'waiting' })
    await reopenWatch()
    expect(main().textContent).toContain(tx('bo.watch.req_title'))
    expect(main().textContent).toContain(device)
    expect(main().textContent).toContain(tx('bo.watch.req_new_device'))
    check('supervision, a request')
    fireEvent.click(button(tx('bo.watch.approve'), main()))
    await waitFor(() => expect(document.body.textContent).toContain(tx('bo.watch.approved')), { timeout: 30_000 })
    await settle()
    expect(main().textContent).not.toContain(tx('bo.watch.req_title'))
    expect(await shop(secret, 'hello', { ref, device, app_version: '1.0.0' })).toEqual({ state: 'linked', shop_name: 'Épicerie Atlas' })

    const visit = await shop(secret, 'checkin', { device, app_version: '1.0.0', licence: null, list_serial: 0, day: '2027-01-15',
      figures: { sales_total: 1820.5, tickets: 23, credit_given: 300, credit_collected: 120, customers_owe: 4100, stock_out: 2, stock_low: 5, cash_open: true } })
    // approving made the server sign at once: the first visit already brings the code
    const read = await readLicence(visit.licence.code, [publicKey])
    expect(read.ok && read.licence).toMatchObject({ kind: 'monthly', until: '2027-02-10', device, client: 'Épicerie Atlas' })
  }, 120_000)

  it('shows the shop live, in three languages', async () => {
    for (const l of ['fr', 'ar', 'en'] as const) {
      await setLang(l)
      await reopenWatch()
      const row = [...main().querySelectorAll('tbody tr')].find((r) => r.textContent?.includes('Épicerie Atlas')) as HTMLElement
      expect(row.textContent).toContain(tx('bo.watch.online_now'))
      expect(row.textContent).toMatch(/1[\s  ,.]?820/)
      expect(row.textContent).toContain('23')
      check(`supervision in ${l}`)
      fireEvent.click(button(tx('bo.watch.see'), row))
      await settle()
      const d = topDialog()
      expect(d.textContent).toContain(tx('bo.watch.now_title'))
      expect(d.textContent).toContain(tx('bo.watch.tickets_n', { n: 23 }))
      expect(d.textContent).toContain(tx('bo.watch.fig_stock_v', { out: 2, low: 5 }))
      expect(d.textContent).toContain(tx('bo.watch.cash_open'))
      expect(d.textContent).toContain(tx('bo.watch.privacy'))
      expect(d.textContent).toContain(device)
      expect(d.textContent).toContain(tx('bo.watch.reports_none'))
      check(`one shop in ${l}`)
      fireEvent.click(within(d).getByLabelText('×'))
      await settle()
    }
    await setLang('fr')
  }, 180_000)

  it('asks for a payment, marks it paid by hand, and the renewed code leaves by itself', async () => {
    await reopenWatch()
    const row = () => [...main().querySelectorAll('tbody tr')].find((r) => r.textContent?.includes('Épicerie Atlas')) as HTMLElement
    fireEvent.click(button(tx('bo.watch.see'), row()))
    await settle()
    let d = topDialog()
    fireEvent.click(button(tx('bo.watch.pay_ask'), d))
    await settle()
    fireEvent.click(within(topDialog()).getAllByRole('button', { name: tx('bo.watch.pay_ask') }).at(-1)!)
    await waitFor(() => expect(document.body.textContent).toContain(tx('bo.watch.pay_asked')), { timeout: 30_000 })
    await settle()
    d = dialogs()[0]
    expect(d.textContent).toContain(tx('bo.watch.pay_st_open'))
    expect(d.textContent).toContain(tx('bo.watch.pay_by_seller'))
    // the shop sees the request at its next visit
    const visit = await shop(secret, 'checkin', { device, licence: { id: 'L-000001' }, list_serial: 0 })
    expect(visit.pay).toMatchObject({ amount: 250, until: '2027-03-10' })

    fireEvent.click(button(tx('bo.watch.pay_mark'), d))
    await settle()
    const m = topDialog()
    expect(m.textContent).toContain(tx('bo.watch.pay_mark_text'))
    typeInto(within(m).getByRole('combobox'), 'transfer')
    fireEvent.click(within(m).getAllByRole('button', { name: tx('bo.watch.pay_mark') }).at(-1)!)
    await waitFor(() => expect(document.body.textContent).toContain(tx('bo.watch.pay_marked')), { timeout: 30_000 })
    await settle()
    expect(dialogs()[0].textContent).toContain(tx('bo.watch.pay_st_paid'))
    check('one shop after the payment')

    const next = await shop(secret, 'checkin', { device, licence: { id: 'L-000001' }, list_serial: 0 })
    expect(next.contract.paid_until).toBe('2027-03-10')
    expect(next.pay).toBeNull()
    const read = await readLicence(next.licence.code, [publicKey])
    expect(read.ok && read.licence.until).toBe('2027-03-10')
    const money = (await pg.query<{ method: string; amount: string }>(`select method, amount::text from platform.payments where client_id = $1`, [client])).rows
    expect(money).toEqual([{ method: 'transfer', amount: '250.00' }])
    fireEvent.click(within(dialogs()[0]).getByLabelText('×'))
    await settle()
  }, 180_000)

  it('sets for this client alone how it pays and where its reports go', async () => {
    // the owner typed a WhatsApp number in the shop: nothing leaves while the seller has not switched it on
    const handed = await shop(secret, 'report', { device, kind: 'day', period: '2027-01-14', title: 'Rapport du 14/01/2027',
      body: 'Épicerie Atlas · Rapport du 14/01/2027\nVentes : 1 820,50 DH\nTickets : 23\n— HRI', brief: 'Ventes 1 820,50 DH · Tickets 23', channel: 'whatsapp', to: '06 11 22 33 44' })
    expect(handed).toMatchObject({ kept: true, wa: false, wa_sent: false })
    expect(waSent).toHaveLength(0)
    await reopenWatch()
    const row = () => [...main().querySelectorAll('tbody tr')].find((r) => r.textContent?.includes('Épicerie Atlas')) as HTMLElement
    fireEvent.click(button(tx('bo.watch.see'), row()))
    await settle()
    expect(topDialog().textContent).toContain(tx('bo.watch.opt_pay_online'))
    expect(topDialog().textContent).toContain(tx('bo.watch.wa_number_is'))
    expect(topDialog().textContent).toContain('+212611223344')
    expect(topDialog().textContent).toContain(tx('bo.watch.wa_from_shop'))
    fireEvent.click(within(topDialog()).getByRole('switch', { name: tx('bo.watch.opt_report_whatsapp') }))
    await waitFor(async () => expect((await pg.query<{ on: boolean }>(`select report_whatsapp as on from platform.clients where id = $1`, [client])).rows[0].on).toBe(true), { timeout: 30_000 })
    await settle()

    // the seller prefers another number for this client
    fireEvent.click(button(tx('bo.watch.wa_set'), topDialog()))
    const box = within(topDialog()).getByPlaceholderText('+212 6 00 00 00 00')
    typeInto(box, '12')
    expect((button(tx('bo.common.save'), topDialog()) as HTMLButtonElement).disabled).toBe(true)
    typeInto(box, '06 99 88 77 66')
    fireEvent.click(button(tx('bo.common.save'), topDialog()))
    await waitFor(() => expect(topDialog().textContent).toContain('+212699887766'), { timeout: 30_000 })
    expect(topDialog().textContent).toContain(tx('bo.watch.wa_from_seller'))
    await settle()

    // a report the server keeps goes again in one click, to that number
    fireEvent.click(button(tx('bo.watch.again_whatsapp'), topDialog()))
    await waitFor(() => expect(waSent).toHaveLength(1), { timeout: 30_000 })
    expect(waSent[0]).toEqual({ to: '212699887766', lang: 'fr', shop: 'Épicerie Atlas', title: 'Rapport du 14/01/2027', brief: 'Ventes 1 820,50 DH · Tickets 23' })
    await waitFor(() => expect(topDialog().textContent).toContain(tx('bo.watch.wa_sent_to')), { timeout: 30_000 })
    expect(document.body.textContent).toContain(tx('bo.watch.again_sent'))
    await settle()
    // by e-mail, this server has no account: it says so plainly
    fireEvent.click(button(tx('bo.watch.again_email'), topDialog()))
    await waitFor(() => expect(document.body.textContent).toContain(tx('err.bo_not_connected')), { timeout: 30_000 })
    await settle()

    // this client pays by hand from now on
    fireEvent.click(within(topDialog()).getByRole('switch', { name: tx('bo.watch.opt_pay_online') }))
    await waitFor(() => expect(topDialog().textContent).toContain(tx('bo.watch.pay_by_hand_note')), { timeout: 30_000 })
    await settle()
    expect((await pg.query(`select report_whatsapp, pay_online, wa_number from platform.clients where id = $1`, [client])).rows[0])
      .toEqual({ report_whatsapp: true, pay_online: false, wa_number: '212699887766' })
    for (const l of ['ar', 'en', 'fr'] as const) {
      await setLang(l)
      expect(topDialog().textContent).toContain(tx('bo.watch.opt_report_whatsapp_hint'))
      check(`one shop's options in ${l}`)
    }
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await settle()

    // the same window opens from the client's own file
    fireEvent.click(within(row()).getByRole('button', { name: 'Épicerie Atlas' }))
    await settle()
    fireEvent.click(button(tx('bo.watch.open_file'), main()))
    await settle()
    expect(topDialog().textContent).toContain(tx('bo.watch.opt_title'))
    expect(topDialog().textContent).toContain('+212699887766')
    check('the shop window from the client file')
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await settle()
  }, 180_000)

  it('stops watching a client at one switch, and cuts a link', async () => {
    await reopenWatch()
    const row = () => [...main().querySelectorAll('tbody tr')].find((r) => r.textContent?.includes('Épicerie Atlas')) as HTMLElement
    fireEvent.click(button(tx('bo.watch.see'), row()))
    await settle()
    const d = topDialog()
    fireEvent.click(within(d).getByRole('switch', { name: tx('bo.watch.opt_watch') }))
    await waitFor(() => expect(document.body.textContent).toContain(tx('bo.watch.opt_saved')), { timeout: 30_000 })
    await settle()
    expect(topDialog().textContent).toContain(tx('bo.watch.not_watched_note'))
    // the server kept none of its figures
    expect((await pg.query(`select 1 from platform.shop_now where client_id = $1 union all select 1 from platform.shop_days where client_id = $1`, [client])).rows).toHaveLength(0)

    fireEvent.click(button(tx('bo.watch.link_revoke'), topDialog()))
    await settle()
    const c = topDialog()
    expect(c.textContent).toContain(tx('bo.watch.link_revoke_text'))
    fireEvent.click(within(c).getAllByRole('button', { name: tx('bo.watch.link_revoke') }).at(-1)!)
    await settle()
    expect(dialogs()[0].textContent).toContain(tx('bo.watch.link_cut'))
    expect((await shop(secret, 'checkin', { device, licence: null, list_serial: 0 })).error.code).toBe('srv_not_linked')
    fireEvent.click(within(dialogs()[0]).getByLabelText('×'))
    await settle()
    expect(row().textContent).toContain(tx('bo.watch.not_linked'))
    expect(row().textContent).toContain(tx('bo.watch.not_watched'))
    check('supervision at the end')
  }, 120_000)

  it('writes all of it in the journal, and ends the session on the server when the page is locked', async () => {
    await open('journal')
    for (const a of ['link.asked', 'link.approved', 'pay.asked', 'pay.received', 'shop.options', 'report.sent_again', 'link.revoked']) expect(main().textContent).toContain(tx(`bo.act.${a}`))
    check('journal')
    fireEvent.click(within(document.querySelector('aside') as HTMLElement).getByRole('button', { name: tx('bo.nav.lock') }))
    await waitFor(() => expect(seen).toContain('api/out'), { timeout: 30_000 })
    await waitFor(() => expect(document.querySelector('aside nav')).toBeNull(), { timeout: 30_000 })
    // the page's old cookie opens nothing any more
    const res = await network('api/call', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hri-bo': '1' }, body: JSON.stringify({ fn: 'bo_clients', args: {} }) })
    expect(res.status).toBe(401)
  }, 60_000)
})
