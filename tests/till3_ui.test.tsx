// @vitest-environment jsdom
//
// The till's third round of fixes, used by clicking and typing on the real screens against the demo shop:
// an unknown code typed by hand opens the same choice as a scanned one; on a wide screen the till fits the
// window (tiles and ticket lines scroll inside their own areas, never the page).
import { beforeAll, describe, expect, it, vi } from 'vitest'
import {
  api, check, closeDialogs, org, render, setTestLang, dialogs, enterAs, fireEvent, mountApp, open, screen, settle, tap, topDialog, tx, typeInto,
  watchPage, within,
} from './ui_helpers'
import { I18nProvider } from '../src/lib/i18n'
import { ZReport } from '../src/screens/Till'

watchPage()

const ticketLines = () => [...document.querySelectorAll<HTMLElement>('main ul.divide-y > li')]
const qtyOf = (i: number) => ticketLines()[i].querySelector<HTMLInputElement>('input[data-qty]')!
const searchBox = () => screen.getByPlaceholderText<HTMLInputElement>(tx('till.search'))
const typeCode = (code: string) => {
  const box = searchBox()
  box.focus()
  typeInto(box, code)
  // A real key press, not wrapped by the test library: the screen reacts while the press is still on its way
  // up to the window, as in a browser.
  box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
}
const emptyTicket = () => fireEvent.click(screen.getByText(tx('till.empty_ticket')))

describe('an unknown code typed by hand', () => {
  beforeAll(async () => {
    (window as unknown as { print: () => void }).print = () => {}
    mountApp()
    await enterAs('owner')
  }, 180_000)

  it('opens the choice window for the owner, with "create the product" offered, and is never a quantity', async () => {
    await open('till')
    check('till')
    tap('Sucre pain 2 kg')
    typeCode('6119999000017')
    await settle()
    expect(dialogs()).toHaveLength(1)
    const d = topDialog()
    expect(d.textContent).toContain(tx('till.unknown_title'))
    expect(d.textContent).toContain('6119999000017')
    expect(d.textContent).not.toContain(tx('till.misc_title'))
    expect(within(d).getByRole('button', { name: tx('till.unknown_create') })).toBeTruthy()
    expect(within(d).getByRole('button', { name: new RegExp(tx('till.unknown_misc')) })).toBeTruthy()
    expect(searchBox().value).toBe('')
    expect(qtyOf(0).value).toBe('1')                                   // the selected line kept its quantity
    await closeDialogs()
    emptyTicket()
    await settle()
  })

  it('opens the same window for a cashier, without "create the product"', async () => {
    await enterAs('caissier')
    await open('till')
    typeCode('6119999000017')
    await settle()
    const d = topDialog()
    expect(d.textContent).toContain(tx('till.unknown_title'))
    expect(d.textContent).toContain(tx('till.unknown_sub_misc'))
    expect(within(d).queryByRole('button', { name: tx('till.unknown_create') })).toBeNull()
    await closeDialogs()
  })
})

describe('the till fits the window', () => {
  it('scrolls the tiles and the ticket lines inside their own areas, and never moves the page to a line', async () => {
    const into = vi.fn()
    const pageTo = vi.fn()
    const keepInto = Element.prototype.scrollIntoView
    const keepTo = window.scrollTo
    Element.prototype.scrollIntoView = into
    window.scrollTo = pageTo as unknown as typeof window.scrollTo
    try {
      await open('till')
      tap('Sucre pain 2 kg')
      tap('Huile de table 1 L')
      tap('Thé vert 200 g')
      await settle()
      await open('customers')
      await open('till')                                                  // the kept ticket comes back, its last line in hand
      await settle()
      expect(ticketLines()).toHaveLength(3)
      expect(into).not.toHaveBeenCalled()
      expect(pageTo).not.toHaveBeenCalled()
      const fit = document.querySelector<HTMLElement>('[data-testid=till-fit]')!
      expect(fit.className).toContain('lg:h-[var(--till-h)]')
      expect(fit.style.getPropertyValue('--till-h')).toMatch(/^calc\(100dvh - \d+px\)$/)
      expect(fit.contains(searchBox())).toBe(true)
      expect(fit.querySelector('h1')?.textContent).toBe(tx('nav.till'))
      const tiles = document.querySelector<HTMLElement>('[data-testid=till-tiles]')!
      expect(tiles.className).toContain('lg:overflow-y-auto')
      expect(tiles.contains(searchBox())).toBe(false)
      const list = document.querySelector<HTMLElement>('[data-testid=till-lines]')!
      expect(list.className).toContain('overflow-y-auto')
      expect(list.className).toContain('lg:flex-1')
      expect(list.contains(screen.getAllByRole('button', { name: new RegExp(tx('till.pay')) })[0])).toBe(false)
      emptyTicket()
      fireEvent.click(screen.getByText(tx('till.empty_sure', { n: 3 })))
      await settle()
    } finally {
      Element.prototype.scrollIntoView = keepInto
      window.scrollTo = keepTo
    }
  })
})

describe('the till on a phone', () => {
  it('hides the key names, keeps the family chips scrolling inside their row, and leaves room above the total bar', async () => {
    await open('till')
    const caps = [...document.querySelectorAll<HTMLElement>('main kbd.keycap')]
    expect(caps.length).toBeGreaterThan(2)
    for (const k of caps) expect(k.parentElement!.className).toBe('hidden lg:contents')
    const row = document.querySelector<HTMLElement>('[data-testid=till-families]')!
    expect(row.className).toContain('overflow-x-auto')
    expect(row.className).toContain('max-w-full')
    const grid = row.parentElement!.parentElement!
    expect(grid.className).toContain('grid-cols-[minmax(0,1fr)]')
    expect(grid.className).not.toContain('pb-36')
    tap('Sucre pain 2 kg')
    await settle()
    expect(grid.className).toContain('pb-36')
    expect(grid.className).toContain('lg:pb-0')
    emptyTicket()
    await settle()
  })
})

describe('the keyboard hint in Arabic and English', () => {
  it('names the keys in the language of the screen', () => {
    for (const l of ['ar', 'en'] as const) {
      setTestLang(l)
      for (const k of ['till.keys_hint', 'till.qty_typed']) expect(tx(k), `${l} ${k}`).not.toMatch(/Entrée|Suppr/)
    }
    setTestLang('ar')
    expect(tx('till.keys_hint')).toContain('مفتاح الإدخال')
    expect(tx('till.keys_hint')).toContain('مفتاح الحذف')
    setTestLang('en')
    expect(tx('till.keys_hint')).toContain('Enter')
    expect(tx('till.keys_hint')).toContain('Del')
    setTestLang('fr')
  })
})

describe('money in or out of the drawer, and an expense, from the till', () => {
  it('says that the reason is required while it is missing, which is why "Save" waits', async () => {
    await open('till')
    fireEvent.click(screen.getByRole('button', { name: tx('till.cash_move') }))
    await settle()
    const d = topDialog()
    const save = () => within(d).getByRole('button', { name: tx('common.save') }) as HTMLButtonElement
    const reason = within(d).getByLabelText<HTMLInputElement>(tx('common.reason'))
    expect(reason.required).toBe(true)
    typeInto(within(d).getByLabelText(tx('common.amount')), '20')
    expect(d.textContent).toContain(tx('till.reason_needed'))
    expect(save().disabled).toBe(true)
    typeInto(reason, 'Monnaie')
    expect(d.textContent).not.toContain(tx('till.reason_needed'))
    expect(save().disabled).toBe(false)
    typeInto(reason, '')
    expect(d.textContent).toContain(tx('till.reason_needed'))
    check('till, cash move')
    await closeDialogs()
  })
})

describe('the article "divers" window', () => {
  it('keeps "TVA 20 %" on one line', async () => {
    fireEvent.click(screen.getByRole('button', { name: tx('till.misc') }))
    await settle()
    expect(topDialog().textContent).toContain('TVA\u00A020\u00A0%')
    await closeDialogs()
  })
})

describe('the Z report of the open till day', () => {
  it('shows the advance paid from the drawer on its own line, and the drawer lines add up to the expected cash', async () => {
    await enterAs('owner')
    const reg = (await api('my_context')).memberships[0].registers[0]
    const z = await api('cash_session_summary', { p_org: org(), p_session: reg.open_session.id })
    expect(Number(z.salaries)).toBe(300)                                // the demo's advance of 300 DH paid from the till today
    const view = render(<I18nProvider><ZReport z={z} /></I18nProvider>)
    try {
      const rows = [...view.container.querySelectorAll<HTMLElement>('dl')[1].querySelectorAll<HTMLElement>(':scope > div')]
      const value = (label: string) => {
        const row = rows.find((r) => r.querySelector('dt')?.textContent === label)
        expect(row, label).toBeTruthy()
        const text = row!.querySelector('dd')!.textContent!
        const n = Number(text.replace(/[^\d,]/g, '').replace(',', '.'))
        return /−/.test(text) ? -n : n
      }
      expect(value(tx('z.salaries'))).toBe(-300)
      expect(value(tx('z.cash_sales'))).toBeCloseTo(Number(z.sales_by_method.cash ?? 0), 2)
      const parts = [tx('z.opening_float'), tx('z.cash_sales'), tx('z.cash_debt_payments'), tx('z.cash_in'), tx('z.cash_out'), tx('z.expenses'), tx('z.salaries'), tx('z.refunds')]
      expect(parts.reduce((sum, k) => sum + value(k), 0)).toBeCloseTo(Number(z.expected_cash), 2)
      expect(value(tx('z.expected'))).toBeCloseTo(Number(z.expected_cash), 2)
    } finally {
      view.unmount()
    }
  })
})

describe('a "divers" line in another language', () => {
  it('shows the word "Divers" in the language of the screen, the shop\'s own words kept', async () => {
    await open('till')
    fireEvent.click(screen.getByRole('button', { name: tx('till.misc') }))
    await settle()
    const d = topDialog()
    typeInto(within(d).getByPlaceholderText(tx('till.misc')), 'Bougies')
    typeInto(within(d).getByLabelText(tx('till.misc_price')), '3')
    fireEvent.click(within(d).getByRole('button', { name: new RegExp(tx('till.weight_add')) }))
    await settle()
    expect(ticketLines()[0].textContent).toContain('Divers · Bougies')
    const aside = document.querySelector('aside') as HTMLElement
    try {
      for (const [l, label] of [['en', 'EN'], ['ar', 'ع']] as const) {
        fireEvent.click(within(aside).getByRole('button', { name: label }))
        setTestLang(l)
        await settle()
        expect(ticketLines()[0].textContent).toContain(`${tx('till.misc')} · Bougies`)
        expect(ticketLines()[0].textContent).not.toContain('Divers')
      }
    } finally {
      fireEvent.click(within(aside).getByRole('button', { name: 'FR' }))
      setTestLang('fr')
      await settle()
    }
    expect(ticketLines()[0].textContent).toContain('Divers · Bougies')
    fireEvent.click(screen.getByText(tx('till.empty_ticket')))
    await settle()
  })
})
