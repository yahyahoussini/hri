// @vitest-environment jsdom
//
// The app itself, opened and used: the real screens are rendered and clicked,
// against the real database (the demo shop in an embedded Postgres), as the
// owner, the gérant and the caissier.
//
// What this checks: every screen and tab opens for the people allowed to open
// it, with real data and no crash, no refusal and no missing text; the till
// sells; a caissier is stopped where a manager's PIN is needed; and a right
// the owner switches on changes what a caissier sees.
//
// What it cannot check: how the screens LOOK (there is no layout engine here).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from '../src/App'
import { getDriver } from '../src/lib/api'
import { I18nProvider, translate } from '../src/lib/i18n'
import type { Lang } from '../src/lib/types'
import { ToastProvider } from '../src/ui/kit'

let lang: Lang = 'fr'
const tx = (key: string, vars?: Record<string, string | number>): string => {
  const s = translate(lang, key, vars)
  if (s === null) throw new Error(`no text for ${key}`)
  return s
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const api = <T = any>(fn: string, args: Record<string, unknown> = {}) => getDriver()!.rpc<T>(fn, args)
const org = () => (getDriver() as any).org as string

// Anything React or the page complains about while the screens are used.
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

/** Waits until nothing on the page is still loading. */
async function settle() {
  for (let round = 0; round < 2; round++) {
    await sleep(40)
    await waitFor(() => { if (document.querySelector('.animate-spin')) throw new Error('still loading') }, { timeout: 30_000, interval: 40 })
  }
}

// A text key shown instead of its sentence, e.g. "stock.level_ok".
const RAW_KEY = /(?:^|[\s(>·])((?:nav|role|level|method|unit|shell|boot|signin|auth|onboard|common|approval|ticket|till|stock|pay|cheque|z|tickets|customers|catalog|purchases|cash|cheques|expense|team|dash|permgroup|perm|err|ledger|move|audit)\.[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*)/

/** The page as it stands must show no refusal, no raw text key and no complaint. */
/** A plain ground colour class, with no state or screen-size prefix. */
const GROUND = /^bg-(white|ink|panel|line|mute|body|brand|ok|bad|warn|transparent)(-[a-z]+)?(\/\d+)?$/

function check(where: string) {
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

const sideNav = () => [...document.querySelectorAll<HTMLButtonElement>('aside nav button')]
const navLabels = () => sideNav().map((b) => b.textContent)
const dialogs = () => [...document.querySelectorAll<HTMLElement>('[role=dialog]')]
const topDialog = () => { const d = dialogs(); return d[d.length - 1] }

async function closeDialogs() {
  for (let n = 0; n < 4 && dialogs().length; n++) {
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await sleep(20)
  }
  expect(dialogs().length).toBe(0)
}

async function enterAs(role: 'owner' | 'gerant' | 'caissier') {
  if (document.querySelector('aside')) {
    fireEvent.click(within(document.querySelector('aside') as HTMLElement).getByText(tx('nav.switch_role')))
  }
  const button = await screen.findByRole('button', { name: tx('signin.enter_as', { role: tx(`role.${role}`) }) }, { timeout: 120_000 })
  fireEvent.click(button)
  await waitFor(() => expect(document.querySelector('aside nav')).not.toBeNull(), { timeout: 30_000 })
  await settle()
}

async function open(id: string) {
  const b = sideNav().find((x) => x.textContent === tx(`nav.${id}`))
  if (!b) throw new Error(`"${tx(`nav.${id}`)}" is not in the menu`)
  fireEvent.click(b)
  await settle()
}

/** Opens every screen in the menu, every tab on it, and the first row's details. */
async function sweep(who: string): Promise<string[]> {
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
function tap(product: string) {
  const card = [...document.querySelectorAll<HTMLButtonElement>('main button.flex-1')].find((b) => b.textContent?.startsWith(product))
  if (!card) throw new Error(`"${product}" is not on the till`)
  fireEvent.click(card)
}
const payButton = () => screen.getByRole('button', { name: tx('till.pay') })
const typeInto = (el: Element, value: string) => fireEvent.change(el, { target: { value } })
async function typePin(pin: string) {
  const d = topDialog()
  for (const k of pin) fireEvent.click(within(d).getByRole('button', { name: k }))
  fireEvent.click(within(d).getByRole('button', { name: tx('approval.confirm') }))
}
const latestSale = async () => (await api('list_sales', { p_org: org(), p_filter: { limit: 1 } }))[0]

describe('the app, used as each of the three roles', () => {
  beforeAll(async () => {
    render(<I18nProvider><ToastProvider><App /></ToastProvider></I18nProvider>)
    await enterAs('caissier')
  }, 180_000)

  it('shows a caissier the till, the tickets, the customers and the stock, and nothing else', async () => {
    expect(navLabels()).toEqual(['till', 'tickets', 'customers', 'stock'].map((id) => tx(`nav.${id}`)))
    const seen = await sweep('caissier')
    expect(seen.length).toBeGreaterThanOrEqual(4)
    // Typing the address of a screen they may not open gets them a locked door, not the screen.
    window.location.hash = 'team'
    await screen.findByText(tx('shell.no_access'))
    window.location.hash = 'dashboard'
    await sleep(60)
    expect(screen.getByText(tx('shell.no_access'))).toBeTruthy()
    expect(document.body.textContent).not.toContain(tx('dash.sales_today'))
  })

  it('lets the caissier sell for cash and hands back the ticket', async () => {
    await open('till')
    const before = await latestSale()
    tap('Sucre pain 2 kg')
    tap('Sucre pain 2 kg')
    tap('Huile de table 1 L')
    fireEvent.click(payButton())
    const pay = topDialog()
    expect(pay.textContent).toContain('47,00')                       // 2 × 14 + 19
    typeInto(within(pay).getByDisplayValue('47'), '50')
    expect(pay.textContent).toContain(tx('ticket.change'))
    fireEvent.click(within(pay).getByRole('button', { name: tx('pay.confirm') }))
    await screen.findByRole('button', { name: tx('till.next_customer') }, { timeout: 30_000 })
    const sale = await latestSale()
    expect(sale.id).not.toBe(before.id)
    expect(Number(sale.total)).toBe(47)
    expect(topDialog().textContent).toContain(sale.ticket_code)
    expect(topDialog().textContent).toContain('3,00')                // the change
    fireEvent.click(screen.getByRole('button', { name: tx('till.next_customer') }))
    await settle()
    expect(dialogs().length).toBe(0)
    expect(screen.getByText(tx('till.ticket_empty'))).toBeTruthy()
    expect(problems).toEqual([])
  })

  it('stops the caissier at a big discount until a manager types their PIN', async () => {
    await open('till')
    const before = await latestSale()
    tap('Huile de table 5 L')                                         // 92 DH
    typeInto(screen.getByPlaceholderText('0'), '20')                  // 20 DH off is far above the 5 % a caissier may give
    fireEvent.click(payButton())
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('pay.confirm') }))
    await screen.findByText(tx('approval.title'), undefined, { timeout: 30_000 })
    expect((await latestSale()).id).toBe(before.id)                   // nothing was sold yet
    const ask = topDialog()
    expect(ask.textContent).toContain(tx('perm.sales.discount'))
    await within(ask).findByText('Salma Bennani')
    expect(ask.textContent).toContain('Hassan El Amrani')
    expect(ask.textContent).not.toContain('Khadija')                  // another caissier cannot approve
    fireEvent.click(within(ask).getByText('Salma Bennani'))
    await typePin('9999')
    await within(ask).findByText(tx('approval.wrong_pin', { n: 4 }))
    expect((await latestSale()).id).toBe(before.id)                   // a wrong PIN sells nothing
    await typePin('2222')
    await screen.findByRole('button', { name: tx('till.next_customer') }, { timeout: 30_000 })
    const sale = await latestSale()
    expect(sale.id).not.toBe(before.id)
    expect(Number(sale.total)).toBe(72)
    fireEvent.click(screen.getByRole('button', { name: tx('till.next_customer') }))
    await settle()
    expect(problems).toEqual([])
  })

  it('stops the caissier when a customer would go over their credit limit', async () => {
    await open('till')
    const before = await latestSale()
    fireEvent.click(screen.getByText(tx('till.walk_in')))
    const picker = topDialog()
    fireEvent.click(await within(picker).findByText('Mme Naïma (voisine)'))   // her limit is 300 DH
    await sleep(30)
    for (let n = 0; n < 4; n++) tap('Huile de table 5 L')                     // 4 × 92 = 368 DH
    fireEvent.click(payButton())
    const pay = topDialog()
    fireEvent.click(within(pay).getByText(tx('pay.all_credit')))
    expect(pay.textContent).toContain(tx('pay.over_limit'))
    fireEvent.click(within(pay).getByRole('button', { name: tx('pay.confirm_credit') }))
    await screen.findByText(tx('approval.title'), undefined, { timeout: 30_000 })
    expect(topDialog().textContent).toContain(tx('perm.sales.credit_over_limit'))
    // The manager says no: the ticket stays on the till and nothing is written.
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('common.cancel') }))
    await sleep(80)
    expect((await latestSale()).id).toBe(before.id)
    await closeDialogs()
    expect(document.body.textContent).toContain('368,00')
    fireEvent.click(screen.getByText(tx('till.empty_ticket')))
    expect(problems).toEqual([])
  })

  it('opens every screen for the gérant, but keeps the profit and the journal for the owner', async () => {
    await enterAs('gerant')
    expect(navLabels()).toEqual(['dashboard', 'till', 'tickets', 'customers', 'stock', 'cash', 'team'].map((id) => tx(`nav.${id}`)))
    const seen = await sweep('gérant')
    expect(seen).not.toContain(`${tx('nav.team')} › ${tx('team.tab_journal')}`)
    expect(seen).not.toContain(`${tx('nav.team')} › ${tx('team.tab_shop')}`)
    await open('dashboard')
    expect(document.body.textContent).toContain(tx('dash.profit_locked_sub'))
    expect(document.body.textContent).not.toContain(tx('dash.profit_sub'))
    // The rights table is shown to the gérant, but every switch is locked.
    await open('team')
    fireEvent.click(screen.getByRole('tab', { name: tx('team.tab_rights') }))
    await settle()
    const switches = [...document.querySelectorAll<HTMLButtonElement>('main [role=switch]')]
    expect(switches.length).toBeGreaterThan(60)
    expect(switches.every((s) => s.disabled)).toBe(true)
    // On a phone, "More" lists the screens past the fifth, and a pick opens it and closes the list.
    const moreButton = () => [...document.querySelectorAll<HTMLButtonElement>('body nav:not(aside nav) button')].find((x) => x.textContent === tx('nav.more'))!
    await open('dashboard')
    fireEvent.click(moreButton())
    const menu = screen.getByRole('menu')
    expect(within(menu).getAllByRole('menuitem').map((x) => x.textContent)).toEqual([tx('nav.cash'), tx('nav.team')])
    fireEvent.click(within(menu).getByRole('menuitem', { name: tx('nav.team') }))
    await settle()
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(tx('nav.team'))
    check('gérant › phone menu')
  })

  it('opens everything for the owner, and a right the owner switches on reaches the caissier', async () => {
    await enterAs('owner')
    const seen = await sweep('propriétaire')
    expect(seen).toContain(`${tx('nav.team')} › ${tx('team.tab_journal')}`)
    expect(seen).toContain(`${tx('nav.team')} › ${tx('team.tab_shop')}`)
    await open('dashboard')
    expect(document.body.textContent).toContain(tx('dash.profit_sub'))
    expect(document.body.textContent).not.toContain(tx('dash.profit_locked_sub'))

    await open('team')
    fireEvent.click(screen.getByRole('tab', { name: tx('team.tab_rights') }))
    await settle()
    const right = screen.getByRole('switch', { name: `${tx('role.caissier')} · ${tx('perm.reports.view')}` })
    expect(right.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(right)
    await waitFor(() => expect(screen.getByRole('switch', { name: `${tx('role.caissier')} · ${tx('perm.reports.view')}` }).getAttribute('aria-checked')).toBe('true'), { timeout: 30_000 })
    // Rights the owner alone holds cannot be handed out from this table.
    expect((screen.getByRole('switch', { name: `${tx('role.gerant')} · ${tx('perm.org.manage')}` }) as HTMLButtonElement).disabled).toBe(true)

    await enterAs('caissier')
    expect(navLabels()).toContain(tx('nav.dashboard'))
    await open('dashboard')
    check('caissier › tableau de bord, once allowed')
    expect(document.body.textContent).toContain(tx('dash.profit_locked_sub'))   // still no profit figure

    await enterAs('owner')
    await open('team')
    fireEvent.click(screen.getByRole('tab', { name: tx('team.tab_rights') }))
    await settle()
    fireEvent.click(screen.getByRole('switch', { name: `${tx('role.caissier')} · ${tx('perm.reports.view')}` }))
    await waitFor(() => expect(screen.getByRole('switch', { name: `${tx('role.caissier')} · ${tx('perm.reports.view')}` }).getAttribute('aria-checked')).toBe('false'), { timeout: 30_000 })
    await enterAs('caissier')
    expect(navLabels()).not.toContain(tx('nav.dashboard'))
    expect(problems).toEqual([])
  })

  it('reads right to left in Arabic, and left to right in English, on every screen', async () => {
    await enterAs('owner')
    for (const [next, label, dir] of [['ar', 'ع', 'rtl'], ['en', 'EN', 'ltr']] as const) {
      fireEvent.click(within(document.querySelector('aside') as HTMLElement).getByRole('button', { name: label }))
      lang = next
      await settle()
      expect(document.documentElement.dir).toBe(dir)
      expect(document.documentElement.lang).toBe(next)
      expect(navLabels()).toEqual(['dashboard', 'till', 'tickets', 'customers', 'stock', 'cash', 'team'].map((id) => tx(`nav.${id}`)))
      const seen = await sweep(`owner (${next})`)
      expect(seen.length).toBeGreaterThanOrEqual(12)
    }
    await open('till')
    expect(document.body.textContent).toContain('Sucre pain 2 kg')
    fireEvent.click(within(document.querySelector('aside') as HTMLElement).getByRole('button', { name: 'ع' }))
    lang = 'ar'
    await settle()
    expect(document.body.textContent).toContain('قالب السكر 2 كغ')            // product names follow the language
    expect(document.body.textContent).not.toContain('Sucre pain 2 kg')
    expect(problems).toEqual([])
  })
})
