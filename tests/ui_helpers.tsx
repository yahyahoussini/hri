// Shared tools for the tests that open the real screens (jsdom) against the real
// database (the demo shop in an embedded Postgres). A test file starts with
//
//   // @vitest-environment jsdom
//   import { watchPage, mountApp, enterAs, open, check, … } from './ui_helpers'
//   watchPage()
//   beforeAll(async () => { mountApp(); await enterAs('owner') }, 180_000)
//
// What these tests cannot check is how a screen LOOKS: there is no layout engine here.
import { afterAll, beforeAll, expect } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { webcrypto } from 'node:crypto'
import App from '../src/App'
import { getDriver } from '../src/lib/api'
import { DICT } from '../src/lib/dict'
import { I18nProvider, translate } from '../src/lib/i18n'
import type { Lang } from '../src/lib/types'
import { ToastProvider } from '../src/ui/kit'

// jsdom has no WebCrypto of its own; licence codes and sealed backups need it.
if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })

export { cleanup, fireEvent, render, screen, waitFor, within }

let lang: Lang = 'fr'
/** Tell the helpers which language the page is in now, after clicking the language switch. */
export const setTestLang = (l: Lang) => { lang = l }

/** The sentence for a text key, in the page's language. A missing key fails the test. */
export const tx = (key: string, vars?: Record<string, string | number>): string => {
  const s = translate(lang, key, vars)
  if (s === null) throw new Error(`no text for ${key}`)
  return s
}
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** A call to the database as whoever is signed in on the page. */
export const api = <T = any>(fn: string, args: Record<string, unknown> = {}) => getDriver()!.rpc<T>(fn, args)
export const org = () => (getDriver() as any).org as string

/** Anything React or the page complains about while the screens are used. */
export const problems: string[] = []

/** Call once at the top of a test file: collects the page's complaints and cleans up at the end. */
export function watchPage() {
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
}

/** Renders the whole shop program, as main.tsx does, on the made-up demo shop unless the test set another mode first. */
export function mountApp() {
  const g = globalThis as { __HRI_CONFIG__?: Record<string, unknown> }
  g.__HRI_CONFIG__ ??= { mode: 'demo' }
  return render(<I18nProvider><ToastProvider><App /></ToastProvider></I18nProvider>)
}

/** Waits until nothing on the page is still loading. */
export async function settle() {
  for (let round = 0; round < 2; round++) {
    await sleep(40)
    await waitFor(() => { if (document.querySelector('.animate-spin')) throw new Error('still loading') }, { timeout: 30_000, interval: 40 })
  }
}

// A text key shown instead of its sentence, e.g. "stock.level_ok". Any word that starts a key in the
// dictionary counts, so a file name shown on a screen must not look like one ("hri-backup.json" is fine,
// " backup.json" is not).
const PREFIXES = [...new Set(Object.keys(DICT).map((k) => k.slice(0, k.indexOf('.'))))].join('|')
const RAW_KEY = new RegExp(`(?:^|[\\s(>·])((?:${PREFIXES})\\.[a-z][a-z0-9_]*(?:\\.[a-z0-9_]+)*)`)

/** A plain ground colour class, with no state or screen-size prefix. */
const GROUND = /^bg-(white|ink|panel|line|mute|body|brand|ok|bad|warn|transparent)(-[a-z]+)?(\/\d+)?$/

/** The page as it stands must show no refusal, no raw text key, no empty screen and no complaint. */
export function check(where: string) {
  const refused = [...document.querySelectorAll('div.rounded-btn.bg-bad-tint')].map((e) => e.textContent)
  expect(refused, `${where}: the screen shows a refusal`).toEqual([])
  const labels = [...document.querySelectorAll('[title], [aria-label], [placeholder]')]
    .flatMap((e) => ['title', 'aria-label', 'placeholder'].map((n) => e.getAttribute(n) ?? ''))
  const leak = [document.body.textContent ?? '', ...labels].map((s) => s.match(RAW_KEY)).find(Boolean)
  expect(leak?.[1], `${where}: a text key is shown instead of its sentence`).toBeUndefined()
  expect(document.querySelector('main')?.textContent?.trim().length, `${where}: the screen is empty`).toBeGreaterThan(20)
  // Two ground colours on one element: the stylesheet's order picks the winner, not the code, and these
  // tests load no stylesheet. A blue card once came out white, with white text, this way.
  const clash = [...document.querySelectorAll<HTMLElement>('[class]')]
    .map((e) => [...e.classList].filter((c) => GROUND.test(c)))
    .find((grounds) => grounds.length > 1)
  expect(clash, `${where}: two ground colours on one element`).toBeUndefined()
  expect(problems, `${where}: the page complained`).toEqual([])
}

export const sideNav = () => [...document.querySelectorAll<HTMLButtonElement>('aside nav button')]
export const navLabels = () => sideNav().map((b) => b.textContent)
export const dialogs = () => [...document.querySelectorAll<HTMLElement>('[role=dialog]')]
export const topDialog = () => { const d = dialogs(); return d[d.length - 1] }

export async function closeDialogs() {
  for (let n = 0; n < 4 && dialogs().length; n++) {
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await sleep(20)
  }
  expect(dialogs().length).toBe(0)
}

/** Enters the demo as one of its ready-made people (leaving whoever was signed in). */
export async function enterAs(role: 'owner' | 'gerant' | 'caissier') {
  if (document.querySelector('aside')) {
    fireEvent.click(within(document.querySelector('aside') as HTMLElement).getByText(tx('nav.switch_role')))
  }
  const button = await screen.findByRole('button', { name: tx('signin.enter_as', { role: tx(`role.${role}`) }) }, { timeout: 120_000 })
  fireEvent.click(button)
  await waitFor(() => expect(document.querySelector('aside nav')).not.toBeNull(), { timeout: 30_000 })
  await settle()
}

/** Opens a screen from the side menu by its id (dashboard, till, purchases, …). */
export async function open(id: string) {
  const b = sideNav().find((x) => x.textContent === tx(`nav.${id}`))
  if (!b) throw new Error(`"${tx(`nav.${id}`)}" is not in the menu`)
  fireEvent.click(b)
  await settle()
}

/** Clicks a tab of the open screen by its label. */
export async function openTab(label: string) {
  fireEvent.click(screen.getByRole('tab', { name: label }))
  await settle()
}

/** Opens every screen in the menu, every tab on it, and the first row's details. */
export async function sweep(who: string): Promise<string[]> {
  const seen: string[] = []
  for (let i = 0; i < sideNav().length; i++) {
    const item = sideNav()[i]
    const name = item.textContent ?? ''
    fireEvent.click(item)
    await settle()
    check(`${who} › ${name}`)
    seen.push(name)
    const tabs = document.querySelectorAll('main [role=tab]').length
    for (let t = 0; t < Math.max(tabs, 1); t++) {
      let label = name
      if (tabs) {
        const tab = document.querySelectorAll<HTMLElement>('main [role=tab]')[t]
        label = `${name} › ${tab.textContent}`
        fireEvent.click(tab)
        await settle()
        check(`${who} › ${label}`)
        seen.push(label)
      }
      const row = document.querySelector<HTMLElement>('main tr.cursor-pointer')
      if (row) {
        fireEvent.click(row)
        await settle()
        expect(dialogs().length, `${who} › ${label}: the row opens its details`).toBe(1)
        check(`${who} › ${label} › details`)
        await closeDialogs()
      }
    }
  }
  return seen
}

/** Puts a product in the ticket by tapping its card on the till. */
export function tap(product: string) {
  const card = [...document.querySelectorAll<HTMLButtonElement>('main button.flex-1')].find((b) => b.textContent?.startsWith(product))
  if (!card) throw new Error(`"${product}" is not on the till`)
  fireEvent.click(card)
}
export const payButton = () => screen.getByRole('button', { name: tx('till.pay') })
export const typeInto = (el: Element, value: string) => fireEvent.change(el, { target: { value } })
export async function typePin(pin: string) {
  const d = topDialog()
  for (const k of pin) fireEvent.click(within(d).getByRole('button', { name: k }))
  fireEvent.click(within(d).getByRole('button', { name: tx('approval.confirm') }))
}
export const latestSale = async () => (await api('list_sales', { p_org: org(), p_filter: { limit: 1 } }))[0]
