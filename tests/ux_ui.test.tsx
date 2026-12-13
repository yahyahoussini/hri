// @vitest-environment jsdom
//
// The faster screens, used by clicking on the real program against the demo shop: the caissier's till
// (a one-row header, short ticket lines with the line in hand opened, the count beside the total, how much
// of a product the ticket holds, the change shown big and kept in sight, sounds on scan with their switch,
// the products sold most often, a number pad on screen), the menu that folds to its icons, and the owner's
// shortcuts with yesterday's sales beside today's.
import { beforeAll, describe, expect, it } from 'vitest'
import { createEvent } from '@testing-library/react'
import {
  api, check, closeDialogs, dialogs, enterAs, fireEvent, mountApp, navLabels, open, org, payButton, problems, screen, settle, sideNav, sleep, tap, topDialog, tx, typeInto,
  waitFor, watchPage, within,
} from './ui_helpers'

watchPage()

// The browser's sound, replaced by a counter: one oscillator per note played.
let notes = 0
class FakeAudio {
  state = 'running'
  currentTime = 0
  destination = {}
  resume() { return Promise.resolve() }
  createOscillator() { notes++; return { type: '', frequency: { value: 0 }, connect() {}, start() {}, stop() {} } }
  createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} } }
}

const scan = (code: string) => {
  let at = createEvent.keyDown(document.body, { key: 'Shift' }).timeStamp
  for (const k of [...code, 'Enter']) {
    const e = createEvent.keyDown(document.body, { key: k })
    Object.defineProperty(e, 'timeStamp', { value: (at += 8) })
    fireEvent(document.body, e)
  }
}
const SUGAR_CODE = '6111000000014'
const one = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel)
const ticketLines = () => [...document.querySelectorAll<HTMLElement>('main ul.divide-y > li')]
const qtyOf = (i: number) => ticketLines()[i].querySelector<HTMLInputElement>('input[data-qty]')!
const openLines = () => ticketLines().map((li) => li.hasAttribute('data-open'))
const tiles = () => [...document.querySelectorAll<HTMLElement>('main [data-tile]')]
const tileOf = (name: string) => tiles().find((b) => b.textContent?.startsWith(name))!.parentElement!
/** "Vider": one tap on a short ticket; from three lines on it asks once more. */
const emptyTicket = () => {
  for (let n = 0; n < 2 && ticketLines().length; n++) {
    const words = [tx('till.empty_ticket'), tx('till.empty_sure', { n: ticketLines().length })]
    fireEvent.click([...document.querySelectorAll<HTMLButtonElement>('main button')].find((b) => words.includes(b.textContent ?? ''))!)
  }
}
const ctx = async () => (await api('my_context')).memberships[0]
const digits = (text: string | null | undefined) => (text ?? '').replace(/[^\d,]/g, '')

describe('the caissier’s till, faster', () => {
  beforeAll(async () => {
    (window as unknown as { print: () => void }).print = () => {}
    ;(globalThis as any).AudioContext = FakeAudio
    mountApp()
    await enterAs('caissier')
  }, 180_000)

  it('keeps its header on one row, with the sound switch', async () => {
    await open('till')
    const head = one('[data-testid=till-head]')!
    expect(head.querySelector('h1')!.textContent).toBe(tx('nav.till'))
    expect(head.className).toContain('items-center')
    expect(head.textContent).toContain(tx('till.close'))
    expect(one('[data-testid=till-fit]')!.firstElementChild).toBe(head)          // nothing stands above it
    expect(one('[data-testid=till-sound]')!.getAttribute('aria-pressed')).toBe('true')
    check('till, header')
  })

  it('opens the line in hand and keeps the others on one short row', async () => {
    tap('Sucre pain 2 kg')
    tap('Huile de table 1 L')
    tap('Thé vert 200 g')
    await settle()
    expect(openLines()).toEqual([false, false, true])
    // A short line: its quantity box, its name, its price and its total; no − or +, no way to remove it by mistake.
    const short = ticketLines()[0]
    expect(short.querySelectorAll('button[aria-label="−"], button[aria-label="+"]')).toHaveLength(0)
    expect(short.querySelector(`button[aria-label="${tx('common.remove')}"]`)).toBeNull()
    expect(short.textContent).toContain('Sucre pain 2 kg')
    expect(qtyOf(0).value).toBe('1')
    // The line in hand: − and +, and the cross.
    const hand = ticketLines()[2]
    expect(hand.querySelectorAll('button[aria-label="−"], button[aria-label="+"]')).toHaveLength(2)
    expect(hand.querySelector(`button[aria-label="${tx('common.remove')}"]`)).not.toBeNull()
    // Tapping a short line brings it in hand; its quantity box is the same element, so typing goes on.
    const box = qtyOf(0)
    fireEvent.click(box)
    expect(openLines()).toEqual([true, false, false])
    expect(qtyOf(0)).toBe(box)
    typeInto(box, '5')
    expect(qtyOf(0).value).toBe('5')
    fireEvent.click(ticketLines()[0].querySelector('button[aria-label="+"]')!)
    expect(qtyOf(0).value).toBe('6')
    // A short line's quantity can be typed without opening it first.
    typeInto(qtyOf(1), '2')
    expect(qtyOf(1).value).toBe('2')
    check('till, short lines')
  })

  it('counts the lines and the articles beside the total, and shows on a tile how many the ticket holds', async () => {
    expect(one('[data-testid=till-count]')!.textContent).toBe(`${tx('till.bar_lines', { n: 3 })} · ${tx('till.items', { n: 9 })}`)
    expect(tileOf('Sucre pain 2 kg').querySelector('[data-have]')!.textContent).toBe('× 6')
    expect(tileOf('Huile de table 1 L').querySelector('[data-have]')!.textContent).toBe('× 2')
    expect(tileOf('Lait UHT 1 L').querySelector('[data-have]')).toBeNull()
    // A carton counts for its units on the product's tile.
    const pack = [...tileOf('Sucre pain 2 kg').querySelectorAll('button')].find((b) => b.textContent?.includes('Carton'))!
    fireEvent.click(pack)
    await settle()
    expect(tileOf('Sucre pain 2 kg').querySelector('[data-have]')!.textContent).toBe('× 18')
    expect(one('[data-testid=till-count]')!.textContent).toBe(`${tx('till.bar_lines', { n: 4 })} · ${tx('till.items', { n: 10 })}`)
    emptyTicket()
    await settle()
    expect(ticketLines()).toHaveLength(0)
    expect(one('[data-testid=till-count]')).toBeNull()
    expect(document.querySelector('main [data-have]')).toBeNull()
  })

  it('shows the change big in the payment window, on the saved ticket, and keeps the last ticket in sight', async () => {
    tap('Sucre pain 2 kg')                                                          // 14,00
    await settle()
    fireEvent.click(payButton())
    const received = topDialog().querySelector<HTMLInputElement>('input[inputmode=decimal]')!
    expect(topDialog().querySelector('[data-testid=pay-change]')).toBeNull()        // the exact amount: nothing to give back
    typeInto(received, '100')
    const change = topDialog().querySelector<HTMLElement>('[data-testid=pay-change]')!
    expect(change.textContent).toContain(tx('ticket.change'))
    expect(digits(change.textContent)).toBe('86,00')
    expect(change.querySelector('dd')!.className).toContain('text-[30px]')
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('pay.confirm') }))
    await screen.findByRole('button', { name: tx('till.next_customer') }, { timeout: 30_000 })
    const sold = topDialog().querySelector<HTMLElement>('[data-testid=sold-panel]')!
    expect(sold.textContent).toContain(tx('ux.change_due'))
    expect(digits(one('[data-testid=sold-change]')!.textContent)).toBe('86,00')
    expect(one('[data-testid=sold-change]')!.className).toContain('text-[40px]')
    expect(sold.textContent).toContain(tx('ux.received_total', { received: '100,00 DH', total: '14,00 DH' }).replace(/\s/g, ' ').slice(0, 4))
    expect(one('[data-testid=till-last]')).toBeNull()                               // not behind the open ticket
    fireEvent.click(screen.getByRole('button', { name: tx('till.next_customer') }))
    await settle()
    // The next customer is not there yet: the last ticket's number, total and change stay on the empty ticket.
    const last = one('[data-testid=till-last]')!
    const sale = (await api('list_sales', { p_org: org(), p_filter: { limit: 1 } }))[0]
    expect(last.textContent).toContain(tx('ux.last_ticket'))
    expect(last.textContent).toContain(sale.ticket_code)
    expect(digits(last.textContent)).toContain('86,00')
    expect(document.body.textContent).toContain(tx('till.ticket_empty'))
    fireEvent.click(within(last).getByRole('button', { name: tx('ux.see_ticket') }))
    await settle()
    expect(dialogs()).toHaveLength(1)
    expect(topDialog().textContent).toContain(sale.ticket_code)
    await closeDialogs()
    // The first article of the next customer takes its place.
    tap('Lait UHT 1 L')
    await settle()
    expect(one('[data-testid=till-last]')).toBeNull()
    emptyTicket()
    await settle()
    check('till, change')
  })

  it('says the exact amount and the credit on the saved ticket', async () => {
    tap('Lait UHT 1 L')
    await settle()
    fireEvent.click(payButton())
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('pay.confirm') }))
    await screen.findByRole('button', { name: tx('till.next_customer') }, { timeout: 30_000 })
    const sold = topDialog().querySelector<HTMLElement>('[data-testid=sold-panel]')!
    expect(sold.querySelector('[data-testid=sold-change]')).toBeNull()
    expect(sold.textContent).toContain(tx('ux.paid_exact', { total: 'X' }).split('X')[0].trim())
    fireEvent.click(screen.getByRole('button', { name: tx('till.next_customer') }))
    await settle()
    expect(one('[data-testid=till-last]')!.textContent).not.toContain(tx('ux.change_due'))
  })

  it('beeps on a scanned article, twice lower on an unknown code, and stays silent once switched off', async () => {
    notes = 0
    scan(SUGAR_CODE)
    await sleep(120)
    expect(ticketLines()).toHaveLength(1)
    expect(notes).toBe(1)
    scan('9999999999994')
    await sleep(120)
    expect(notes).toBe(3)                                                           // two low notes
    expect(dialogs()).toHaveLength(1)                                               // the unknown code's choice
    await closeDialogs()
    const sw = one('[data-testid=till-sound]')!
    fireEvent.click(sw)
    await settle()
    expect(localStorage.getItem('hri.device.sound')).toBe('0')
    expect(one('[data-testid=till-sound]')!.getAttribute('aria-pressed')).toBe('false')
    expect(one('[data-testid=till-sound]')!.getAttribute('aria-label')).toBe(tx('ux.sound_off'))
    const before = notes
    scan(SUGAR_CODE)
    await sleep(120)
    expect(qtyOf(0).value).toBe('2')
    expect(notes).toBe(before)
    fireEvent.click(one('[data-testid=till-sound]')!)
    await settle()
    expect(localStorage.getItem('hri.device.sound')).toBe('1')
    expect(notes).toBe(before + 1)                                                  // switching on is heard
    emptyTicket()
    await settle()
    check('till, sounds')
  })

  it('offers the products sold most often first, without narrowing the search', async () => {
    // The list is read when the till opens and holds still while selling, so the tiles do not move under
    // the hand; opening the till again reads it with the sales made above.
    await open('customers')
    await open('till')
    const reg = (await ctx()).registers[0].id
    const top: string[] = await api('pos_top', { p_org: org(), p_register: reg })
    const cat = await api('pos_catalog', { p_org: org(), p_register: reg })
    expect(top.length).toBeGreaterThanOrEqual(4)
    expect(new Set(top).size).toBe(top.length)
    for (const id of top) expect(cat.products.some((p: any) => p.id === id)).toBe(true)
    const all = tiles().length
    expect(all).toBe(Math.min(cat.products.length, 48))
    const chip = one('[data-testid=till-frequent]')!.closest('button')!
    expect(chip.textContent).toBe(tx('ux.frequent'))
    fireEvent.click(chip)
    await settle()
    expect(localStorage.getItem('hri.device.till_frequent')).toBe('1')
    expect(tiles()).toHaveLength(top.length)
    const name = (id: string) => cat.products.find((p: any) => p.id === id).name as string
    expect(tiles().map((b) => b.textContent!.startsWith(name(top[tiles().indexOf(b)])))).not.toContain(false)   // most sold first
    // A product outside the list is still found by its name.
    const other = cat.products.find((p: any) => !top.includes(p.id))
    const search = screen.getByPlaceholderText(tx('till.search'))
    if (other) {
      typeInto(search, other.name)
      await settle()
      expect(tiles().some((b) => b.textContent!.startsWith(other.name))).toBe(true)
      typeInto(search, '')
      await settle()
    }
    // "Tout" comes back to every product, and the choice is kept for the next opening.
    fireEvent.click(screen.getByRole('button', { name: tx('common.all') }))
    await settle()
    expect(tiles()).toHaveLength(all)
    expect(localStorage.getItem('hri.device.till_frequent')).toBe('0')
    // The list belongs to the till's own shop: another till's id is refused.
    await expect(api('pos_top', { p_org: org(), p_register: '00000000-0000-4000-8000-000000000000' })).rejects.toMatchObject({ code: 'register_not_found' })
    const few: string[] = await api('pos_top', { p_org: org(), p_register: reg, p_days: 30, p_limit: 2 })
    expect(few).toEqual(top.slice(0, 2))
    check('till, frequent')
  })

  it('types the amount received on a number pad on screen, for a till without a keyboard', async () => {
    tap('Sucre pain 2 kg')
    await settle()
    fireEvent.click(payButton())
    expect(topDialog().querySelector('[data-testid=pay-pad]')).toBeNull()
    fireEvent.click(topDialog().querySelector('[data-testid=pay-pad-toggle]')!)
    await settle()
    expect(localStorage.getItem('hri.device.pay_pad')).toBe('1')
    const pad = topDialog().querySelector<HTMLElement>('[data-testid=pay-pad]')!
    const received = () => topDialog().querySelector<HTMLInputElement>('input[inputmode=decimal]')!
    expect(received().value).toBe('14')
    const press = (k: string) => fireEvent.click(within(pad).getByRole('button', { name: k }))
    press('5'); press('0')                                                          // the first key replaces the amount proposed
    expect(received().value).toBe('50')
    expect(digits(topDialog().querySelector('[data-testid=pay-change]')!.textContent)).toBe('36,00')
    press('⌫')
    expect(received().value).toBe('5')
    press('.'); press('5')
    expect(received().value).toBe('5,5')
    press('.')
    expect(received().value).toBe('5,5')                                            // one comma only
    // A quick amount, then a key: the key starts a new amount.
    fireEvent.click(within(topDialog()).getByRole('button', { name: '20,00' }))
    expect(received().value).toBe('20')
    press('1'); press('0'); press('0')
    expect(received().value).toBe('100')
    fireEvent.click(topDialog().querySelector('[data-testid=pay-pad-toggle]')!)
    await settle()
    expect(topDialog().querySelector('[data-testid=pay-pad]')).toBeNull()
    expect(localStorage.getItem('hri.device.pay_pad')).toBe('0')
    await closeDialogs()
    emptyTicket()
    await settle()
    check('till, number pad')
  })
})

describe('the menu folds to its icons', () => {
  it('leaves the width to the screen, keeps every entry reachable by its name, and remembers the choice', async () => {
    const labels = navLabels()
    const aside = one('aside')!
    expect(aside.hasAttribute('data-rail')).toBe(false)
    expect(aside.className).toContain('w-[248px]')
    fireEvent.click(one('[data-testid=nav-fold]')!)
    await settle()
    expect(localStorage.getItem('hri.device.nav_rail')).toBe('1')
    expect(one('aside')!.hasAttribute('data-rail')).toBe(true)
    expect(one('aside')!.className).toContain('w-[68px]')
    expect(sideNav().map((b) => b.textContent)).toEqual(labels.map(() => ''))       // icons only…
    expect(sideNav().map((b) => b.getAttribute('aria-label'))).toEqual(labels)      // …each still named
    expect(sideNav().map((b) => b.title)).toEqual(labels)
    expect(one('aside')!.textContent).not.toContain('Hri Al Baraka')
    fireEvent.click(sideNav().find((b) => b.getAttribute('aria-label') === tx('nav.stock'))!)
    await settle()
    expect(one('main h1')!.textContent).toBe(tx('nav.stock'))
    expect(sideNav().find((b) => b.getAttribute('aria-current') === 'page')!.getAttribute('aria-label')).toBe(tx('nav.stock'))
    expect(one('aside')!.querySelector(`button[aria-label="${tx('nav.switch_role')}"]`)).not.toBeNull()
    fireEvent.click(one('[data-testid=nav-fold]')!)
    await settle()
    expect(localStorage.getItem('hri.device.nav_rail')).toBe('0')
    expect(navLabels()).toEqual(labels)
    check('menu, folded')
  })
})

describe('the owner’s first screen', () => {
  it('puts the day’s usual work one tap away, only what the reader may open', async () => {
    await enterAs('owner')
    await open('dashboard')
    const quick = () => [...document.querySelectorAll<HTMLElement>('[data-testid=dash-quick] button')]
    // The demo has products to order: "À commander" opens Achats on its orders, next to "Réception".
    expect(quick().map((b) => (b.dataset.quickTab ? `${b.dataset.quick}.${b.dataset.quickTab}` : b.dataset.quick)))
      .toEqual(['till', 'purchases', 'purchases.orders', 'customers', 'stock', 'charges', 'reports', 'team'])
    expect(quick()[0].textContent).toBe(tx('ux.q_sale'))
    fireEvent.click(quick().find((b) => b.dataset.quick === 'purchases')!)
    await settle()
    expect(one('main h1')!.textContent).toBe(tx('nav.purchases'))
    await open('dashboard')
    fireEvent.click(quick()[0])
    await settle()
    expect(one('main h1')!.textContent).toBe(tx('nav.till'))
    check('owner, shortcuts')
    // The gérant sees the shortcuts of the screens the menu gives them, no more.
    await enterAs('gerant')
    await open('dashboard')
    const menu = navLabels()
    for (const b of quick()) expect(menu, b.dataset.quick).toContain(tx(`nav.${b.dataset.quick}`))
    expect(quick().length).toBeGreaterThan(2)
    check('gérant, shortcuts')
  })

  it('shows yesterday’s sales beside today’s, as a share and not as a verdict', async () => {
    await enterAs('owner')
    await open('dashboard')
    const d = await api('dashboard_summary', { p_org: org(), p_days: 7 })
    const yesterday = Number(d.days[d.days.length - 2].total)
    const box = one('[data-testid=dash-yesterday]')
    if (yesterday > 0) {
      const pct = Math.round((Number(d.today.sales_total) / yesterday) * 100)
      expect(box!.textContent).toContain(tx('ux.vs_yesterday', { pct }))
      expect(box!.textContent).toContain(tx('ux.yesterday', { amount: 'X' }).split('X')[0].trim())
      expect(box!.querySelector<HTMLElement>('i')!.style.width).toBe(`${Math.min(pct, 100)}%`)
    } else {
      expect(box).toBeNull()
    }
    await waitFor(() => expect(problems).toEqual([]))
  })
})
