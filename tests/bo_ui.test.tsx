// @vitest-environment jsdom
// The back office's real screens, on its real database kept in memory: first start (owner account,
// own signing key, settings file for the shops), the made-up clients, a new client, a licence code
// signed by clicking (after typing the signing passphrase), then every screen and tab in French,
// Arabic and English with no refusal, no raw text key and no complaint from the page.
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
    typeInto(d.querySelector('input[name="whatsapp"]')!, '0612345678')
    typeInto(within(d).getByRole('combobox', { name: tx('bo.contract.kind') }), 'monthly')
    typeInto(within(d).getByRole('spinbutton', { name: new RegExp(`^${tx('bo.contract.price_monthly')}`) }), '350')
    fireEvent.click(within(d).getByRole('switch', { name: tx('bo.part.staff') }))
    fireEvent.click(button(tx('bo.common.save'), d))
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
