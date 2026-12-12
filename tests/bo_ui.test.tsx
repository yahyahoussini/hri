// @vitest-environment jsdom
// The back office's real screens, on its real database kept in memory: first start (owner account,
// own signing key, settings file for the shops), the made-up clients, a new client, a licence code
// signed by clicking (after typing the signing passphrase), then every screen and tab in French,
// Arabic and English with no refusal, no raw text key and no complaint from the page. Then the work a seller
// does by hand: renewing, a payment, moving a licence to another computer, stopping one, receiving a client's
// backup and opening it (not before the client agreed), the sealed copy of the back office and its restore,
// and what a sales account is shown in place of the owner's buttons.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { webcrypto } from 'node:crypto'
import { I18nProvider, translate } from '../src/lib/i18n'
import { readLicence } from '../src/lib/licence'
import type { Lang } from '../src/lib/types'
import { ToastProvider } from '../src/ui/kit'
import App from '../backoffice/src/App'
import { downloads } from '../backoffice/src/lib/share'
import { forgetKey, KEY_FILE_NAME } from '../backoffice/src/lib/signing'
import { readConfig } from '../src/lib/config'
import { openLocalShop } from '../src/lib/local/shop'

if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })
;(globalThis as { __HRI_BO_TEST__?: unknown }).__HRI_BO_TEST__ = { memory: true, iterations: 1000, today: '2027-01-15' }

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

async function settle() {
  for (let round = 0; round < 2; round++) {
    await sleep(40)
    await waitFor(() => { if (document.querySelector('.animate-spin')) throw new Error('still loading') }, { timeout: 30_000, interval: 40 })
  }
}

const problems: string[] = []
const realError = console.error
beforeAll(() => {
  console.error = (...a: unknown[]) => {
    const s = a.map((x) => (x instanceof Error ? x.stack ?? x.message : String(x))).join(' ')
    if (/not wrapped in act|not configured to support act/.test(s)) return
    problems.push(s.slice(0, 600))
  }
  window.addEventListener('error', (e) => problems.push(`uncaught: ${e.error?.stack ?? e.message}`))
})
afterAll(() => { console.error = realError; cleanup() })

const RAW_KEY = /(?:^|[\s(>·:])((?:bo|err)\.[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*)/
const GROUND = /^bg-(white|ink|panel|line|mute|body|brand|ok|bad|warn|transparent)(-[a-z]+)?(\/\d+)?$/

function check(where: string) {
  const refused = [...document.querySelectorAll('div.p-4 > div.rounded-btn.bg-bad-tint')].map((e) => e.textContent)
  expect(refused, `${where}: the screen shows a refusal`).toEqual([])
  const labels = [...document.querySelectorAll('[title], [aria-label], [placeholder]')]
    .flatMap((e) => ['title', 'aria-label', 'placeholder'].map((n) => e.getAttribute(n) ?? ''))
  const leak = [document.body.textContent ?? '', ...labels].map((s) => s.match(RAW_KEY)).find(Boolean)
  expect(leak?.[1], `${where}: a text key is shown instead of its sentence`).toBeUndefined()
  expect(document.querySelector('main')?.textContent?.trim().length, `${where}: the screen is empty`).toBeGreaterThan(20)
  const clash = [...document.querySelectorAll<HTMLElement>('[class]')]
    .map((e) => [...e.classList].filter((c) => GROUND.test(c)))
    .find((grounds) => grounds.length > 1)
  expect(clash, `${where}: two ground colours on one element`).toBeUndefined()
  expect(problems, `${where}: the page complained`).toEqual([])
}

const main = () => document.querySelector('main') as HTMLElement
const pickFile = (input: HTMLInputElement, name: string, text: string) => {
  Object.defineProperty(input, 'files', { value: [new File([text], name, { type: 'application/json' })], configurable: true })
  fireEvent.change(input)
}
const closeTop = async () => { fireEvent.click(within(topDialog()).getByLabelText('×')); await settle() }
async function openTab(key: string) {
  const tab = [...document.querySelectorAll<HTMLElement>('main [role=tab]')].find((x) => x.textContent?.startsWith(tx(key)))
  if (!tab) throw new Error(`no tab ${key}`)
  fireEvent.click(tab)
  await settle()
}
async function openClient(name: string) {
  await open('clients')
  fireEvent.click(within(document.querySelector('main table') as HTMLElement).getByRole('button', { name }))
  await settle()
}
/** Signs the code in the open "make a code" box, typing the signing passphrase if it is asked again. */
async function signCode(deviceCode?: string) {
  const m = topDialog()
  if (deviceCode) fireEvent.change(within(m).getByRole('combobox', { name: new RegExp(`^${tx('bo.code.device')}`) }), { target: { value: deviceCode } })
  await waitFor(() => expect(m.querySelector('input[name="sign-pass"]') || !(button(tx('bo.code.sign'), m) as HTMLButtonElement).disabled).toBeTruthy(), { timeout: 30_000 })
  const pass = m.querySelector<HTMLInputElement>('input[name="sign-pass"]')
  if (pass) typeInto(pass, SIGN_PASS)
  await waitFor(() => expect((button(tx('bo.code.sign'), m) as HTMLButtonElement).disabled).toBe(false), { timeout: 30_000 })
  fireEvent.click(button(tx('bo.code.sign'), m))
  const box = await screen.findByRole('textbox', { name: tx('bo.code.code') }, { timeout: 30_000 })
    .catch(() => { throw new Error(`no code; the box says: ${topDialog()?.textContent}`) }) as HTMLTextAreaElement
  const read = await readLicence(box.value, [publicKey])
  if (!read.ok) throw new Error('the code does not read')
  await closeTop()
  return read.licence
}
async function signIn(email: string, pass: string) {
  const p = await waitFor(() => field('pass'), { timeout: 30_000 })
  typeInto(field('email'), email)
  typeInto(p, pass)
  fireEvent.submit(p.closest('form')!)
  await waitFor(() => expect(document.querySelector('aside nav')).not.toBeNull(), { timeout: 30_000 })
  await settle()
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

const OWNER_PASS = 'phrase du vendeur 2027'
const SIGN_PASS = 'phrase de signature longue'
let publicKey = ''
let firstUntil = ''

describe('the back office, screen by screen', () => {
  beforeAll(() => { render(<I18nProvider><ToastProvider><App /></ToastProvider></I18nProvider>) })

  it('starts with the owner account, a signing key of its own and the settings file for the shops', async () => {
    await screen.findByText(tx('bo.first.title'), undefined, { timeout: 120_000 })
    typeInto(field('name'), 'Youssef Vendeur')
    typeInto(field('email'), 'vendeur@hri.example')
    typeInto(field('pass'), 'court')
    typeInto(field('pass-2'), 'court')
    expect((button(tx('bo.first.create')) as HTMLButtonElement).disabled).toBe(true)
    typeInto(field('pass'), OWNER_PASS)
    typeInto(field('pass-2'), OWNER_PASS)
    fireEvent.click(button(tx('bo.first.create')))
    await screen.findByText(tx('bo.first.key_title'), undefined, { timeout: 30_000 })

    typeInto(field('sign-pass'), SIGN_PASS)
    typeInto(field('sign-pass-2'), SIGN_PASS)
    fireEvent.click(button(tx('bo.key.make_button')))
    await screen.findByText(tx('bo.key.made'), undefined, { timeout: 30_000 })
    const goOn = button(tx('bo.common.continue')) as HTMLButtonElement
    expect(goOn.disabled).toBe(true)   // not before the sealed copy is saved and kept
    fireEvent.click(button(tx('bo.key.copy_download')))
    const keyFile = JSON.parse(downloads.find((d) => d.name === KEY_FILE_NAME)!.text)
    publicKey = keyFile.public_key
    expect(keyFile.box.box).toBe('hri-box-1')
    expect(JSON.stringify(keyFile)).not.toContain('"d"')   // the private half is only inside the sealed box
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(goOn)

    await screen.findByText(tx('bo.first.config_title'))
    const meta = screen.getByRole('textbox', { name: tx('bo.config.meta_title') }) as HTMLTextAreaElement
    expect(meta.value).toBe(`<meta name="hri-licence-keys" content="${publicKey}">`)
    expect(document.body.textContent).toContain(tx('bo.config.meta_where'))
    fireEvent.click(button(tx('bo.config.meta_copy')))
    fireEvent.click(button(tx('bo.config.download')))
    await waitFor(() => expect(downloads.some((d) => d.name === 'hri-config.json')).toBe(true))
    const config = JSON.parse(downloads.find((d) => d.name === 'hri-config.json')!.text)
    expect(config).toMatchObject({ mode: 'local', licencePublicKeys: [publicKey], trialDays: 14 })
    fireEvent.click(button(tx('bo.first.enter')))
    await waitFor(() => expect(document.querySelector('aside nav')).not.toBeNull(), { timeout: 30_000 })
    await settle()
    check('today, empty')
    expect(document.body.textContent).not.toContain(tx('bo.frame.demo_key'))
  }, 240_000)

  it('fills an empty back office with the made-up clients', async () => {
    fireEvent.click(button(tx('bo.demo.load'), document.querySelector('main') as HTMLElement))
    await waitFor(() => expect(document.body.textContent).toContain(tx('bo.demo.loaded')), { timeout: 60_000 })
    await settle()
    await open('clients')
    expect(document.querySelectorAll('main tbody tr').length).toBeGreaterThan(5)
    check('clients with examples')
  }, 120_000)

  it('adds a client on a monthly contract and signs its code by clicking', async () => {
    await open('clients')
    fireEvent.click(button(tx('bo.clients.new')))
    const d = topDialog()
    typeInto(within(d).getByRole('textbox', { name: tx('bo.client.shop_name') }), 'Épicerie Test')
    typeInto(d.querySelector('input[name="phone"]')!, '0612345678')
    fireEvent.click(button(tx('bo.new.next'), d))
    typeInto(await within(d).findByRole('combobox', { name: tx('bo.contract.kind') }, { timeout: 30_000 }), 'monthly')
    typeInto(within(d).getByRole('spinbutton', { name: new RegExp(`^${tx('bo.contract.price_monthly')}`) }), '350')
    fireEvent.click(within(d).getByRole('switch', { name: tx('bo.part.staff') }))
    fireEvent.click(button(tx('bo.new.next'), d))
    fireEvent.click(button(tx('bo.new.finish'), d))
    fireEvent.click(await within(d).findByRole('button', { name: tx('bo.new.open_file') }, { timeout: 30_000 }))
    await screen.findByRole('heading', { name: 'Épicerie Test' }, { timeout: 30_000 })
    await settle()
    check('the new client')

    forgetKey()   // as after a while: the signing passphrase is asked again
    fireEvent.click(button(tx('bo.code.make'), document.querySelector('main') as HTMLElement))
    await settle()
    const m = topDialog()
    typeInto(m.querySelector('input[name="sign-pass"]')!, 'pas la bonne phrase')
    fireEvent.click(button(tx('bo.code.sign'), m))
    await waitFor(() => expect(document.body.textContent).toContain(tx('err.bo_wrong_signing_passphrase')), { timeout: 30_000 })
    typeInto(m.querySelector('input[name="sign-pass"]')!, SIGN_PASS)
    fireEvent.click(button(tx('bo.code.sign'), m))
    const box = await screen.findByRole('textbox', { name: tx('bo.code.code') }, { timeout: 30_000 }) as HTMLTextAreaElement
    const read = await readLicence(box.value, [publicKey])
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.licence).toMatchObject({ kind: 'monthly', client: 'Épicerie Test', tills: 1, device: null })
    expect(read.licence.modules).not.toContain('staff')
    firstUntil = String(read.licence.until)

    const sheet = topDialog()
    const wa = within(sheet).getByRole('link', { name: tx('bo.code.whatsapp') }) as HTMLAnchorElement
    expect(wa.href).toMatch(/^https:\/\/wa\.me\/212612345678\?text=/)
    expect(decodeURIComponent(wa.href)).toContain(box.value)
    fireEvent.click(button(tx('bo.code.file'), sheet))
    expect(downloads.at(-1)).toMatchObject({ name: `hri-licence-${read.licence.id}.txt` })
    fireEvent.click(button(tx('bo.code.print'), sheet))
    await waitFor(() => expect(document.querySelector('.print-sheet')?.textContent).toContain(read.licence.id))
    await sleep(700)
    fireEvent.click(within(sheet).getByLabelText('×'))
    await settle()
    check('the client after the code')
  }, 120_000)

  it('signs and hands out the list of stopped licences', async () => {
    await open('licences')
    const stop = within(document.querySelector('main') as HTMLElement).getAllByRole('button', { name: tx('bo.licences.stop') })[0]
    fireEvent.click(stop)
    await settle()
    const d = topDialog()
    fireEvent.click(within(d).getAllByRole('button').find((b) => b.textContent === tx('bo.licences.stop'))!)
    await settle()
    fireEvent.click(button(tx('bo.stoplist.publish'), document.querySelector('main') as HTMLElement))
    await settle()
    const sign = dialogs().length ? topDialog() : (document.querySelector('main') as HTMLElement)
    const pass = sign.querySelector<HTMLInputElement>('input[name="sign-pass"]')
    if (pass) typeInto(pass, SIGN_PASS)
    fireEvent.click(within(sign).getByRole('button', { name: tx('bo.stoplist.sign_download') }))
    await waitFor(() => expect(downloads.at(-1)?.name).toBe('hri-licences.txt'), { timeout: 30_000 })
    await settle()
    if (dialogs().length) fireEvent.click(within(topDialog()).getByLabelText('×'))
    await settle()
    check('licences after the list')
  }, 120_000)


  it('renews the client, records a payment, and moves its licence to another computer', async () => {
    await openClient('Épicerie Test')
    fireEvent.click(button(tx('bo.renew.title'), main()))
    await settle()
    fireEvent.click(button(tx('bo.renew.go'), topDialog()))
    await waitFor(() => expect(topDialog()?.textContent).toContain(tx('bo.code.preview')), { timeout: 30_000 })   // the new code is offered at once
    const renewed = await signCode()
    expect(String(renewed.until) > firstUntil).toBe(true)

    fireEvent.click(button(tx('bo.money.record'), main()))
    await settle()
    fireEvent.click(button(tx('bo.common.save'), topDialog()))
    await waitFor(() => expect(document.body.textContent).toContain(tx('bo.money.recorded')), { timeout: 30_000 })
    await settle()
    fireEvent.click(button(tx('bo.common.close'), topDialog()))   // the receipt and the renewal it may cover are offered
    await settle()
    await openTab('bo.client.tab_money')
    expect(main().textContent).toContain(tx('bo.method.cash'))
    check('the client after a payment')

    await openTab('bo.client.tab_devices')
    for (const [code, name] of [['ABCD-2345', 'Caisse 1'], ['WXYZ-6789', 'Nouveau PC']]) {
      fireEvent.click(button(tx('bo.device.add'), main()))
      await settle()
      const d = topDialog()
      typeInto(within(d).getByPlaceholderText('ABCD-2345'), code)
      typeInto(within(d).getByRole('textbox', { name: tx('bo.device.name') }), name)
      fireEvent.click(button(tx('bo.common.save'), d))
      await waitFor(() => expect(main().textContent).toContain(code), { timeout: 30_000 })
      await settle()
    }
    expect(main().textContent).toContain(tx('bo.device.move'))
    fireEvent.click(button(tx('bo.code.make'), main()))
    await settle()
    expect((await signCode('ABCD-2345')).device).toBe('ABCD-2345')
    fireEvent.click(button(tx('bo.code.make'), main()))
    await settle()
    expect((await signCode('WXYZ-6789')).device).toBe('WXYZ-6789')
    await openTab('bo.client.tab_licences')
    for (const r of ['new', 'renew', 'move']) expect(main().textContent).toContain(tx(`bo.reason.${r}`))
    check('the client after the move')
  }, 180_000)

  it('receives a client\'s backup, and opens or hands it back only once the client agreed', async () => {
    const shop = await openLocalShop(readConfig({ mode: 'local', storage: 'memory' }))
    await shop.createShop({ name: 'Épicerie Test', city: 'Salé', phone: '', owner: 'Hassan', pin: '1234' })
    await shop.rpc('upsert_product', { p_org: shop.org, p_product: { name: 'Thé vert', price_detail: 10 } })
    const made = await shop.makeBackup()
    await shop.close()

    await openClient('Épicerie Test')
    await openTab('bo.client.tab_backups')
    expect(main().textContent).toContain(tx('bo.backups.no_agreement'))
    fireEvent.click(button(tx('bo.backups.import'), main()))
    await settle()
    pickFile(within(topDialog()).getByLabelText(tx('bo.backups.file')) as HTMLInputElement, made.name, made.text)
    await waitFor(() => expect(topDialog().textContent).toContain(tx('bo.backups.label')), { timeout: 30_000 })
    fireEvent.click(button(tx('bo.backups.keep'), topDialog()))
    await waitFor(() => expect(document.body.textContent).toContain(tx('bo.backups.received')), { timeout: 30_000 })
    await settle()
    // no agreement yet: nothing leaves and nothing opens
    expect(main().textContent).toContain(tx('bo.backups.need_agreement'))
    expect((button(tx('bo.backups.hand_back'), main()) as HTMLButtonElement).disabled).toBe(true)
    expect((button(tx('bo.backups.open'), main()) as HTMLButtonElement).disabled).toBe(true)
    check('a backup without agreement')

    await openTab('bo.client.tab_file')
    fireEvent.click(button(tx('bo.consent.record'), main()))
    await settle()
    typeInto(within(topDialog()).getByRole('textbox', { name: new RegExp(`^${tx('bo.consent.how')}`) }), 'Par WhatsApp, message du 15 janvier')
    fireEvent.click(button(tx('bo.common.save'), topDialog()))
    await waitFor(() => expect(main().textContent).toContain(tx('bo.consent.withdraw')), { timeout: 30_000 })
    await openTab('bo.client.tab_backups')
    expect(main().textContent).not.toContain(tx('bo.backups.need_agreement'))
    fireEvent.click(button(tx('bo.backups.hand_back'), main()))
    await waitFor(() => expect(downloads.at(-1)).toMatchObject({ name: made.name, text: made.text }), { timeout: 30_000 })
    fireEvent.click(button(tx('bo.backups.open'), main()))
    await settle()
    fireEvent.click(button(tx('bo.view.open'), topDialog()))
    await waitFor(() => expect(topDialog().textContent).toContain(tx('bo.view.read_only')), { timeout: 60_000 })
    expect(topDialog().textContent).toContain(tx('bo.view.products', { n: 1 }))
    check('a client\'s figures, read-only')
    await closeTop()
    await openTab('bo.client.tab_journal')
    for (const a of ['consent.recorded', 'backup.received', 'backup.handed_back', 'backup.opened']) expect(main().textContent).toContain(tx(`bo.act.${a}`))
  }, 180_000)

  for (const l of ['fr', 'ar', 'en'] as const) {
    it(`shows every screen and tab in ${l} with no raw key and no complaint`, async () => {
      await setLang(l)
      expect(document.documentElement.dir).toBe(l === 'ar' ? 'rtl' : 'ltr')
      for (const item of menu().map((b) => b.textContent ?? '')) {
        fireEvent.click(menu().find((b) => b.textContent === item)!)
        await settle()
        check(`${l} › ${item}`)
        const tabs = document.querySelectorAll('main [role=tab]').length
        for (let i = 0; i < tabs; i++) {
          const tab = document.querySelectorAll<HTMLElement>('main [role=tab]')[i]
          const name = tab.textContent
          fireEvent.click(tab)
          await settle()
          check(`${l} › ${item} › ${name}`)
        }
      }
      // a client's file, every tab
      await open('clients')
      fireEvent.click(within(document.querySelector('main table') as HTMLElement).getByRole('button', { name: 'Épicerie Test' }))
      await settle()
      const tabs = document.querySelectorAll('main [role=tab]').length
      expect(tabs).toBe(6)
      for (let i = 0; i < tabs; i++) {
        const tab = document.querySelectorAll<HTMLElement>('main [role=tab]')[i]
        const name = tab.textContent
        fireEvent.click(tab)
        await settle()
        check(`${l} › client file › ${name}`)
      }
    }, 180_000)
  }


  it('shows a sales account the licences, but leaves signing codes and opening backups to others', async () => {
    await setLang('fr')
    await open('access')
    expect(main().textContent).toContain(tx('bo.access.this_computer'))
    fireEvent.click(button(tx('bo.access.add'), main()))
    await settle()
    const d = topDialog()
    typeInto(within(d).getByRole('textbox', { name: tx('bo.first.name') }), 'Salma Commerciale')
    typeInto(within(d).getByRole('textbox', { name: tx('bo.first.email') }), 'ventes@hri.example')
    typeInto(d.querySelector('input[type=password]')!, 'phrase de la commerciale')
    fireEvent.click(button(tx('bo.common.save'), d))
    await waitFor(() => expect(main().textContent).toContain('ventes@hri.example'), { timeout: 30_000 })
    fireEvent.click(button(tx('bo.nav.lock'), document.querySelector('aside') as HTMLElement))
    await signIn('ventes@hri.example', 'phrase de la commerciale')

    await openClient('Épicerie Test')
    expect(within(main()).queryByRole('button', { name: tx('bo.code.make') })).toBeNull()
    await openTab('bo.client.tab_licences')
    expect(main().textContent).toContain(tx('bo.code.owner_only'))
    expect(within(main()).queryByRole('button', { name: tx('bo.code.make') })).toBeNull()
    await openTab('bo.client.tab_backups')
    expect(main().textContent).toContain(tx('bo.backups.open_who'))
    expect(within(main()).queryByRole('button', { name: tx('bo.backups.open') })).toBeNull()
    check('a sales account in a client file')
    await open('licences')
    expect(main().textContent).toContain(tx('bo.code.owner_only'))
    check('a sales account on the licences')
    fireEvent.click(button(tx('bo.nav.lock'), document.querySelector('aside') as HTMLElement))
    await signIn('vendeur@hri.example', OWNER_PASS)
  }, 180_000)

  it('makes the sealed copy of the back office, and puts it back', async () => {
    await open('safety')
    expect(main().textContent).toContain(tx('bo.safety.one_computer'))
    const meta = screen.getByRole('textbox', { name: tx('bo.config.meta_title') }) as HTMLTextAreaElement
    expect(meta.value).toContain(publicKey)
    fireEvent.click(button(tx('bo.safety.export'), main()))
    await settle()
    const [p1, p2] = topDialog().querySelectorAll('input[type=password]')
    typeInto(p1, 'copie scellée de la semaine')
    typeInto(p2, 'copie scellée de la semaine')
    fireEvent.click(button(tx('bo.safety.export_go'), topDialog()))
    await waitFor(() => expect(downloads.at(-1)?.name).toMatch(/^hri-backoffice-.*\.hribo$/), { timeout: 60_000 })
    const copy = downloads.at(-1)!
    expect(copy.text).not.toContain('Épicerie Test')   // sealed
    await settle()

    await open('clients')   // something done after the copy
    fireEvent.click(button(tx('bo.clients.new')))
    typeInto(within(topDialog()).getByRole('textbox', { name: tx('bo.client.shop_name') }), 'Après la copie')
    fireEvent.click(button(tx('bo.new.next'), topDialog()))
    await within(topDialog()).findByRole('combobox', { name: tx('bo.contract.kind') }, { timeout: 30_000 })
    fireEvent.click(button(tx('bo.new.next'), topDialog()))
    fireEvent.click(button(tx('bo.new.finish'), topDialog()))
    fireEvent.click(await within(topDialog()).findByRole('button', { name: tx('bo.new.open_file') }, { timeout: 30_000 }))
    await screen.findByRole('heading', { name: 'Après la copie' }, { timeout: 30_000 })
    await settle()

    await open('safety')
    fireEvent.click(button(tx('bo.safety.restore'), main()))
    await settle()
    pickFile(within(topDialog()).getByLabelText(tx('bo.safety.restore_file')) as HTMLInputElement, copy.name, copy.text)
    await waitFor(() => expect(topDialog().textContent).toContain(tx('bo.safety.copy_of', { date: '' }).replace(/[.\s]+$/, '').slice(0, 8)), { timeout: 30_000 })
    typeInto(topDialog().querySelector('input[type=password]')!, 'copie scellée de la semaine')
    fireEvent.click(within(topDialog()).getByRole('checkbox'))
    fireEvent.click(button(tx('bo.safety.restore_go'), topDialog()))
    await signIn('vendeur@hri.example', OWNER_PASS)
    await open('clients')
    expect(main().textContent).toContain('Épicerie Test')
    expect(main().textContent).not.toContain('Après la copie')
    check('after the restore')
  }, 240_000)

  it('locks, and lets the owner back in with the passphrase only', async () => {
    await setLang('fr')
    fireEvent.click(button(tx('bo.nav.lock'), document.querySelector('aside') as HTMLElement))
    const pass = await waitFor(() => field('pass'), { timeout: 30_000 })
    typeInto(pass, 'mauvaise phrase secrète')
    fireEvent.submit(pass.closest('form')!)
    await waitFor(() => expect(document.body.textContent).toContain(tx('bo.signin.wrong')), { timeout: 30_000 })
    expect(field('email').value).toBe('vendeur@hri.example')
    expect(document.querySelector('aside nav')).toBeNull()
    typeInto(field('pass'), OWNER_PASS)
    fireEvent.submit(field('pass').closest('form')!)
    await waitFor(() => expect(document.querySelector('aside nav')).not.toBeNull(), { timeout: 30_000 })
    await settle()
    check('back in')
  }, 120_000)
})
