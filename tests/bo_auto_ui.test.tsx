// @vitest-environment jsdom
// The back office's routine work, by clicking on its real screens and database (in memory):
// the shop address asked at first start, an offer defined once, a new client in three steps with its
// invitation ready to go, activation by pasting the shop's message, what is due today with its one-click
// actions and its batch, a payment that renews and sends the new code, and the receipt.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { webcrypto } from 'node:crypto'
import { I18nProvider, translate } from '../src/lib/i18n'
import { fromB64u, readLicence } from '../src/lib/licence'
import { ToastProvider } from '../src/ui/kit'
import App from '../backoffice/src/App'
import { downloads } from '../backoffice/src/lib/share'
import { forgetKey, KEY_FILE_NAME } from '../backoffice/src/lib/signing'
import { rawDb } from '../backoffice/src/lib/store'

if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })
;(globalThis as { __HRI_BO_TEST__?: unknown }).__HRI_BO_TEST__ = { memory: true, iterations: 1000, today: '2027-03-10' }

const tx = (key: string, vars?: Record<string, string | number>): string => {
  const s = translate('fr', key, vars)
  if (s === null) throw new Error(`no text for ${key}`)
  return s
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const typeInto = (el: Element, value: string) => fireEvent.change(el, { target: { value } })
const field = (name: string, root: ParentNode = document) => {
  const el = root.querySelector<HTMLInputElement>(`[name="${name}"]`)
  if (!el) throw new Error(`no field ${name}`)
  return el
}
const button = (name: string | RegExp, root: HTMLElement = document.body) => within(root).getByRole('button', { name })
const dialogs = () => [...document.querySelectorAll<HTMLElement>('[role=dialog]')]
const topDialog = () => { const d = dialogs(); return d[d.length - 1] }
const main = () => document.querySelector('main') as HTMLElement
async function settle() {
  for (let round = 0; round < 2; round++) {
    await sleep(40)
    await waitFor(() => { if (document.querySelector('.animate-spin')) throw new Error('still loading') }, { timeout: 30_000, interval: 40 })
  }
}
const closeTop = async () => { fireEvent.click(within(topDialog()).getByLabelText('×')); await settle() }
async function open(page: string) {
  const b = [...document.querySelectorAll<HTMLButtonElement>('aside nav button')].find((x) => x.textContent === tx(`bo.nav.${page}`))
  if (!b) throw new Error(`no ${page} in the menu`)
  fireEvent.click(b)
  await settle()
}
async function openTab(key: string) {
  const tab = [...document.querySelectorAll<HTMLElement>('main [role=tab]')].find((x) => x.textContent?.startsWith(tx(key)))
  if (!tab) throw new Error(`no tab ${key}`)
  fireEvent.click(tab)
  await settle()
}
const sql = async <T = any>(text: string, params: unknown[] = []) => (await rawDb().query<T>(text, params as any[])).rows
const linkIn = (text: string, what: 'invite' | 'code') => {
  const m = new RegExp(`(\\S+)#${what}=(\\S+)`).exec(text)
  if (!m) throw new Error(`no #${what}= link in: ${text}`)
  return { base: m[1], value: m[2] }
}

const problems: string[] = []
const realError = console.error
beforeAll(() => {
  console.error = (...a: unknown[]) => {
    const s = a.map((x) => (x instanceof Error ? x.stack ?? x.message : String(x))).join(' ')
    if (/not wrapped in act|not configured to support act|navigation to another Document/.test(s)) return
    problems.push(s.slice(0, 600))
  }
})
afterAll(() => { console.error = realError; cleanup() })

const SIGN_PASS = 'phrase de signature longue'
let publicKey = ''
let ref = ''

describe('the routine work, by clicking', () => {
  beforeAll(() => { render(<I18nProvider><ToastProvider><App /></ToastProvider></I18nProvider>) })

  it('asks the shop program address at first start, and keeps it', async () => {
    await screen.findByText(tx('bo.first.title'), undefined, { timeout: 120_000 })
    typeInto(field('name'), 'Youssef Vendeur')
    typeInto(field('email'), 'vendeur@hri.example')
    typeInto(field('pass'), 'phrase du vendeur 2027')
    typeInto(field('pass-2'), 'phrase du vendeur 2027')
    fireEvent.click(button(tx('bo.first.create')))
    await screen.findByText(tx('bo.first.key_title'), undefined, { timeout: 30_000 })
    typeInto(field('sign-pass'), SIGN_PASS)
    typeInto(field('sign-pass-2'), SIGN_PASS)
    fireEvent.click(button(tx('bo.key.make_button')))
    await screen.findByText(tx('bo.key.made'), undefined, { timeout: 30_000 })
    fireEvent.click(button(tx('bo.key.copy_download')))
    publicKey = JSON.parse(downloads.find((d) => d.name === KEY_FILE_NAME)!.text).public_key
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(button(tx('bo.common.continue')))
    await screen.findByText(tx('bo.first.config_title'))
    typeInto(field('shop-url'), 'https://caisse.hri.example/')
    fireEvent.click(button(tx('bo.common.save'), field('shop-url').closest('form') as HTMLElement))
    await waitFor(() => expect(field('shop-url').value).toBe('https://caisse.hri.example'), { timeout: 30_000 })
    fireEvent.click(button(tx('bo.first.enter')))
    await waitFor(() => expect(document.querySelector('aside nav')).not.toBeNull(), { timeout: 30_000 })
    await settle()
    expect((await sql('select shop_url from platform.settings'))[0].shop_url).toBe('https://caisse.hri.example')
  }, 240_000)

  it('defines an offer and the business once, in the settings', async () => {
    await open('setup')
    expect((field('shop-url') as HTMLInputElement).value).toBe('https://caisse.hri.example')
    typeInto(field('biz_name'), 'Atlas Logiciels SARL')
    typeInto(field('biz_ice'), '001234567000089')
    fireEvent.click(button(tx('bo.common.save'), field('biz_name').closest('.p-4') as HTMLElement))
    await waitFor(() => expect(document.body.textContent).toContain(tx('bo.common.saved')), { timeout: 30_000 })
    fireEvent.click(button(tx('bo.offer.add'), main()))
    await settle()
    const d = topDialog()
    typeInto(field('offer-name', d), 'Mensuel complet')
    typeInto(within(d).getByRole('combobox', { name: tx('bo.contract.kind') }), 'monthly')
    typeInto(field('price', d), '300')
    fireEvent.click(button(tx('bo.common.save'), d))
    await waitFor(() => expect(main().textContent).toContain('Mensuel complet'), { timeout: 30_000 })
    expect(problems).toEqual([])
  }, 120_000)

  it('makes a new client in three steps and shows the invitation ready to go, in his language', async () => {
    await open('clients')
    fireEvent.click(within(main()).getAllByRole('button', { name: tx('bo.clients.new') })[0])
    const d = topDialog()
    typeInto(field('shop_name', d), 'Hanout Nour')
    typeInto(field('owner_name', d), 'Hassan')
    typeInto(field('phone', d), '0612345678')
    typeInto(field('city', d), 'Fès')
    fireEvent.click(within(d).getByRole('tab', { name: tx('bo.lang.ar') }))
    fireEvent.click(button(tx('bo.new.next'), d))
    const offer = await within(d).findByRole('radio', { name: /Mensuel complet/ }, { timeout: 30_000 })
    expect(offer.getAttribute('aria-checked')).toBe('true')   // his first offer is proposed
    expect(field('price', d).value).toBe('300')
    typeInto(field('price', d), '280')                       // adjusted for this client
    fireEvent.click(button(tx('bo.new.next'), d))
    fireEvent.click(within(d).getByRole('tab', { name: '58 mm' }))
    fireEvent.click(within(d).getByRole('switch', { name: tx('bo.new.card') }))
    fireEvent.click(button(tx('bo.new.finish'), d))
    const text = await within(d).findByTestId('invite-text', undefined, { timeout: 30_000 })
    const row = (await sql(`select id, ref, lang, price, kind, equipment, offer_id from platform.clients where shop_name = 'Hanout Nour'`))[0]
    ref = row.ref
    expect(row).toMatchObject({ lang: 'ar', kind: 'monthly', equipment: { printer: { width: 58, link: 'usb' }, drawer: true, scanner: true, card: true } })
    expect(Number(row.price)).toBe(280)
    expect(text.textContent).toContain(translate('ar', 'bo.tpl.invite')!.slice(0, 8))   // in Arabic
    const link = linkIn(text.textContent ?? '', 'invite')
    expect(link.base).toBe('https://caisse.hri.example/')
    const body = JSON.parse(new TextDecoder().decode(fromB64u(link.value)))
    expect(body).toMatchObject({ v: 1, ref, lang: 'ar', shop: { name: 'Hanout Nour', city: 'Fès', phone: '0612345678' },
      devices: { printer: { width: 58, link: 'usb' }, card: true }, seller: { name: 'Youssef Vendeur' } })
    const wa = within(d).getByRole('link', { name: tx('bo.code.whatsapp') }) as HTMLAnchorElement
    expect(wa.href).toMatch(/^https:\/\/wa\.me\/212612345678\?text=/)
    fireEvent.click(wa)
    await waitFor(async () => expect((await sql(`select count(*)::int as n from platform.messages where kind = 'invite'`))[0].n).toBe(1))
    fireEvent.click(button(tx('bo.new.open_file'), d))
    await screen.findByRole('heading', { name: 'Hanout Nour' }, { timeout: 30_000 })
    await settle()
    expect(problems).toEqual([])
  }, 120_000)

  it('activates in two clicks: paste the shop\'s message, sign and send', async () => {
    forgetKey()
    await open('today')
    fireEvent.click(within(main()).getAllByRole('button', { name: tx('bo.activate.open') })[0])   // the page's own, above the list
    await settle()
    const d = topDialog()
    typeInto(field('request', d), `Bonjour, voici ma demande.\nHRI-REQ:${ref}:wxyz-6789\nHassan`)
    await waitFor(() => expect(d.textContent).toContain(tx('bo.activate.computer', { code: 'WXYZ-6789' })), { timeout: 30_000 })
    expect(d.textContent).toContain('Hanout Nour')
    typeInto(field('sign-pass', d), SIGN_PASS)
    fireEvent.click(button(tx('bo.activate.sign_send'), d))
    const msg = await within(d).findByTestId('code-message', undefined, { timeout: 30_000 })
    const code = (within(d).getByRole('textbox', { name: tx('bo.code.code') }) as HTMLTextAreaElement).value
    const read = await readLicence(code, [publicKey])
    expect(read.ok && read.licence).toMatchObject({ client: 'Hanout Nour', kind: 'monthly', device: 'WXYZ-6789' })
    expect(linkIn(msg.textContent ?? '', 'code')).toEqual({ base: 'https://caisse.hri.example/', value: code })
    expect(msg.textContent).toContain(code)
    fireEvent.click(within(d).getByRole('link', { name: tx('bo.code.whatsapp') }))
    await waitFor(async () => expect((await sql(`select sent_how from platform.licences where code = $1`, [code]))[0].sent_how).toBe('whatsapp'))
    const steps = (await sql(`select action from platform.journal j join platform.clients c on c.id = j.client_id where c.ref = $1 order by j.id`, [ref])).map((r) => r.action)
    expect(steps).toEqual(expect.arrayContaining(['activation.asked', 'device.added', 'licence.made', 'licence.sent']))
    // the key is open now, and the frame offers to close it at once
    await closeTop()
    fireEvent.click(button(tx('bo.key.close_now')))
    await waitFor(() => expect(document.body.textContent).not.toContain(tx('bo.key.close_now')))
    expect(problems).toEqual([])
  }, 120_000)
  it('prepares what is due today: one click per message, renew what is paid, and the batch', async () => {
    const owner = (await sql(`select id from platform.accounts where role = 'owner'`))[0].id
    const ALL = ['credit', 'stock', 'purchases', 'charges', 'staff', 'reports', 'backup']
    const add = async (shop: string, phone: string, contract: Record<string, unknown>) =>
      (await sql(`select public.bo_client_save($1::uuid, $2::jsonb, $3::jsonb) as r`, [owner, { shop_name: shop, whatsapp: phone, city: 'Rabat' }, { tills: 1, modules: ALL, ...contract }]))[0].r.id as string
    const paid = await add('Bakkal Salam', '0622222222', { kind: 'monthly', price: 300, grace_days: 7, started_on: '2027-02-14' })
    await sql(`select public.bo_payment_record($1::uuid, $2::uuid, $3::jsonb)`, [owner, paid, { id: '00000000-0000-4000-8000-0000000000f1', amount: 600 }])
    await add('Épicerie Essai', '0611111111', { kind: 'trial', price: 0, started_on: '2027-02-28', paid_until: '2027-03-12' })
    await add('Hanout Retard', '0633333333', { kind: 'monthly', price: 300, grace_days: 3, started_on: '2026-12-01', paid_until: '2027-04-30' })
    await open('clients')
    await open('today')
    // said once: "automatic" means prepared when the back office opens
    expect(within(main()).getAllByText(tx('bo.due.how'))).toHaveLength(1)
    expect(within(main()).getByTestId('due-export')).toBeTruthy()

    // a trial ending: its offer, one click on WhatsApp
    const trial = within(main()).getByTestId('due-trial')
    expect(trial.textContent).toContain('Épicerie Essai')
    const wa = within(trial).getByRole('link', { name: tx('bo.code.whatsapp') }) as HTMLAnchorElement
    expect(decodeURIComponent(wa.href)).toContain('Mensuel complet')
    fireEvent.click(wa)
    await waitFor(() => expect(within(main()).getByTestId('due-trial').textContent).toContain(tx('bo.due.sent_today')), { timeout: 30_000 })
    expect((await sql(`select kind, how from platform.messages where kind = 'trial'`))).toEqual([{ kind: 'trial', how: 'whatsapp' }])

    // already paid: renew and send, in one go
    fireEvent.click(button(tx('bo.due.renew_send'), within(main()).getByTestId('due-renew_paid')))
    await settle()
    let d = topDialog()
    await within(d).findByTestId('renew-what', undefined, { timeout: 30_000 })
    expect(field('periods', d).value).toBe('1')
    typeInto(field('sign-pass', d), SIGN_PASS)
    fireEvent.click(button(tx('bo.due.renew_send'), d))
    const msg = await within(d).findByTestId('code-message', undefined, { timeout: 30_000 })
    const code = linkIn(msg.textContent ?? '', 'code').value
    const read = await readLicence(code, [publicKey])
    expect(read.ok && read.licence).toMatchObject({ client: 'Bakkal Salam', kind: 'monthly', until: '2027-04-14' })
    expect((await sql(`select paid_until::text as u from platform.clients where id = $1`, [paid]))[0].u).toBe('2027-04-14')
    fireEvent.click(within(d).getByRole('link', { name: tx('bo.code.whatsapp') }))
    await waitFor(async () => expect((await sql(`select sent_how from platform.licences where code = $1`, [code]))[0].sent_how).toBe('whatsapp'))
    await closeTop()
    expect(within(main()).queryByTestId('due-renew_paid')).toBeNull()

    // the batch: every message still to send, ready
    fireEvent.click(button(tx('bo.due.prepare_all'), main()))
    await settle()
    d = topDialog()
    const list = await within(d).findByTestId('batch-list', undefined, { timeout: 30_000 })
    expect(list.textContent).toContain('Hanout Retard')
    expect(list.textContent).not.toContain('Épicerie Essai')   // already sent today
    const late = [...list.querySelectorAll('li')].find((li) => li.textContent?.includes('Hanout Retard'))!
    fireEvent.click(within(late).getByRole('link', { name: tx('bo.code.whatsapp') }))
    await waitFor(async () => expect((await sql(`select kind from platform.messages where kind like 'late%'`)).map((r) => r.kind)).toEqual(['late_firm']))
    await closeTop()
    expect(problems).toEqual([])
  }, 180_000)
  it('records a payment, offers at once the renewal it covers with the new code, and prints the receipt', async () => {
    const printed: number[] = []
    window.print = () => { printed.push(1) }
    await open('clients')
    fireEvent.click(within(main()).getByText('Hanout Nour'))
    await screen.findByRole('heading', { name: 'Hanout Nour' }, { timeout: 30_000 })
    await settle()
    fireEvent.click(within(main()).getByRole('tab', { name: tx('bo.client.tab_money') }))
    await settle()
    fireEvent.click(within(main()).getAllByRole('button', { name: tx('bo.money.record') })[0])
    await settle()
    let d = topDialog()
    expect(field('amount', d).value).toBe('280')                // what he owes, proposed
    typeInto(field('amount', d), '560')                          // he pays the next month too
    fireEvent.click(button(tx('bo.common.save'), d))
    const offer = await within(d).findByTestId('pay-renew', undefined, { timeout: 30_000 })
    const until = (await sql(`select paid_until::text as u from platform.clients where shop_name = 'Hanout Nour'`))[0].u
    expect(offer.textContent).toContain(tx('bo.pay.covers_months.one', { date: '' }).split(':')[0])
    fireEvent.click(button(tx('bo.due.renew_send'), offer))
    await settle()
    d = topDialog()
    if (d.querySelector('[name="sign-pass"]')) typeInto(field('sign-pass', d), SIGN_PASS)
    fireEvent.click(button(tx('bo.due.renew_send'), d))
    const msg = await within(d).findByTestId('code-message', undefined, { timeout: 30_000 })
    const code = linkIn(msg.textContent ?? '', 'code').value
    const read = await readLicence(code, [publicKey])
    const after = (await sql(`select paid_until::text as u from platform.clients where shop_name = 'Hanout Nour'`))[0].u
    expect(after > until).toBe(true)
    expect(read.ok && read.licence).toMatchObject({ client: 'Hanout Nour', until: after, device: 'WXYZ-6789' })
    expect(msg.textContent).toContain(translate('ar', 'bo.tpl.renewed')!.slice(0, 6))   // in his language
    await closeTop()

    // the receipt: numbered, with the seller's business, in the client's language, printable
    const rows = [...main().querySelectorAll('tr')].filter((tr) => tr.textContent?.includes('R-2027-'))
    expect(rows.length).toBeGreaterThan(0)
    fireEvent.click(within(rows[0] as HTMLElement).getByRole('button', { name: tx('bo.receipt.short') }))
    const sheet = await within(topDialog()).findByTestId('receipt', undefined, { timeout: 30_000 })
    expect(sheet.textContent).toContain('Atlas Logiciels SARL')
    expect(sheet.textContent).toContain(translate('ar', 'bo.receipt.title')!)
    expect(sheet.className).toContain('print-sheet')
    fireEvent.click(button(tx('bo.receipt.print'), topDialog()))
    expect(printed).toHaveLength(1)
    await closeTop()
    expect(problems).toEqual([])
  }, 180_000)
  it('proposes what it already knows: the computer for a new code, the name of a new till', async () => {
    await openTab('bo.client.tab_licences')
    fireEvent.click(within(main()).getAllByRole('button', { name: tx('bo.code.make') })[0])
    await settle()
    expect((within(topDialog()).getByRole('combobox', { name: new RegExp(`^${tx('bo.code.device')}`) }) as HTMLSelectElement).value).toBe('WXYZ-6789')
    await closeTop()
    await openTab('bo.client.tab_devices')
    fireEvent.click(within(main()).getAllByRole('button', { name: tx('bo.device.add') })[0])
    await settle()
    expect((within(topDialog()).getByRole('textbox', { name: tx('bo.device.name') }) as HTMLInputElement).value).toBe(tx('bo.device.default_name', { n: 2 }))
    await closeTop()
    expect(problems).toEqual([])
  }, 60_000)
})
