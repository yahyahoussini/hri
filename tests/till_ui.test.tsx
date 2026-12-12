// @vitest-environment jsdom
//
// The till's extras, used by clicking and scanning on the real screens against the demo shop:
// a scanner anywhere on the till (product, pack, unknown code), the function keys, a ticket put on
// hold and taken back, a card payment with the slip's reference (and the setting that makes it
// required), two ways of paying on one ticket, and an invoice that keeps its number.
import { beforeAll, describe, expect, it } from 'vitest'
import { createEvent } from '@testing-library/react'
import { savePrefs } from '../src/lib/devices/prefs'
import {
  api, check, dialogs, enterAs, fireEvent, latestSale, mountApp, open, org, payButton, problems, screen, settle, sleep, tap, topDialog, tx, typeInto,
  waitFor, watchPage, within,
} from './ui_helpers'

watchPage()

// A scanner types the code very fast, then Enter, wherever the cursor is. Each key carries the time a
// scanner gives it (8 ms apart), not the time this test happens to reach it: on a loaded test machine the
// gaps between two fireEvent calls can be long, and the scanner's rule reads the keys' own times.
const scan = (code: string) => {
  let at = createEvent.keyDown(document.body, { key: 'Shift' }).timeStamp
  for (const k of [...code, 'Enter']) {
    const e = createEvent.keyDown(document.body, { key: k })
    Object.defineProperty(e, 'timeStamp', { value: (at += 8) })
    fireEvent(document.body, e)
  }
}
const key = (k: string) => fireEvent.keyDown(document.body, { key: k })
const SUGAR = '6111000000014'          // Sucre pain 2 kg
const SUGAR_CARTON = '6112000000011'   // its carton of 12
const ticketLines = () => [...document.querySelectorAll('main ul.divide-y > li')].map((li) => li.textContent ?? '')
const button = (scope: HTMLElement, text: string) => {
  const b = [...scope.querySelectorAll<HTMLButtonElement>('button')].find((x) => x.textContent?.startsWith(text))
  if (!b) throw new Error(`no button "${text}"`)
  return b
}

describe('the till, with a scanner and its extras', () => {
  beforeAll(async () => {
    (window as unknown as { print: () => void }).print = () => {}
    mountApp()
    await enterAs('caissier')
  }, 180_000)

  it('adds a product and a pack by scanning, without clicking into a field, and pays with F9', async () => {
    await open('till')
    check('till')
    const before = await latestSale()
    scan(SUGAR)
    scan(SUGAR)
    scan(SUGAR_CARTON)
    await sleep(30)
    const lines = ticketLines()
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('Sucre pain 2 kg')
    expect((document.querySelectorAll<HTMLInputElement>('main ul.divide-y > li input')[0]).value).toBe('2')
    expect(lines[1]).toContain('Carton ×12')
    key('-')                                                         // − takes one off the line in hand: the carton
    await sleep(20)
    expect(ticketLines()).toHaveLength(1)
    key('F9')
    await sleep(20)
    const pay = topDialog()
    expect(pay.textContent).toContain('28,00')
    fireEvent.click(within(pay).getByRole('button', { name: tx('pay.confirm') }))
    await screen.findByRole('button', { name: tx('till.next_customer') }, { timeout: 30_000 })
    const sale = await latestSale()
    expect(sale.id).not.toBe(before.id)
    expect(Number(sale.total)).toBe(28)
    // The next customer's first scan closes the last ticket and starts the new one.
    scan(SUGAR)
    await sleep(30)
    expect(dialogs()).toHaveLength(0)
    expect(ticketLines()).toHaveLength(1)
    fireEvent.click(screen.getByText(tx('till.empty_ticket')))
    expect(problems).toEqual([])
  })

  it('says so when a code is unknown, and a cashier cannot create the product (but may sell it as "divers")', async () => {
    scan('6119999999990')
    await sleep(30)
    const d = topDialog()
    expect(d.textContent).toContain(tx('till.unknown_title'))
    expect(d.textContent).toContain(tx('till.unknown_sub_misc'))
    expect(within(d).queryByRole('button', { name: tx('till.unknown_create') })).toBeNull()
    fireEvent.click(within(d).getByRole('button', { name: tx('common.cancel') }))
    await sleep(20)
    expect(ticketLines()).toHaveLength(0)
  })

  it('puts a ticket on hold under a name and takes it back', async () => {
    tap('Huile de table 1 L')
    tap('Huile de table 1 L')
    fireEvent.click(screen.getByRole('button', { name: tx('till.hold') }))
    const hold = topDialog()
    typeInto(within(hold).getByDisplayValue(''), 'Monsieur à la casquette')
    fireEvent.click(within(hold).getByRole('button', { name: tx('held.hold_confirm') }))
    await waitFor(() => expect(dialogs()).toHaveLength(0), { timeout: 30_000 })
    expect(screen.getByText(tx('till.ticket_empty'))).toBeTruthy()
    const reg = (await api('my_context')).memberships[0].registers[0].id
    const waiting = await api('list_held_tickets', { p_org: org(), p_register: reg })
    const mine = waiting.find((h: any) => h.label === 'Monsieur à la casquette')
    expect(mine).toMatchObject({ line_count: 1, total: 38 })
    await settle()

    key('F7')
    await settle()
    const list = topDialog()
    const row = [...list.querySelectorAll<HTMLElement>('li')].find((li) => li.textContent?.includes('Monsieur à la casquette'))!
    fireEvent.click(within(row).getByRole('button', { name: tx('held.take') }))
    await waitFor(() => expect(dialogs()).toHaveLength(0), { timeout: 30_000 })
    expect(ticketLines()[0]).toContain('Huile de table 1 L')
    expect(document.body.textContent).toContain('38,00')
    const after = await api('list_held_tickets', { p_org: org(), p_register: reg })
    expect(after.find((h: any) => h.id === mine.id)).toBeUndefined()
    fireEvent.click(screen.getByText(tx('till.empty_ticket')))
    expect(problems).toEqual([])
  })

  it('never takes a held ticket back on a scan, but does on a key pressed by hand', async () => {
    const reg = (await api('my_context')).memberships[0].registers[0].id
    const waiting = await api('list_held_tickets', { p_org: org(), p_register: reg })
    expect(waiting.length).toBeGreaterThan(0)
    key('F7')
    await settle()
    expect(topDialog().textContent).toContain(waiting[0].label)
    scan(SUGAR)
    await sleep(200)
    expect(dialogs()).toHaveLength(1)
    expect(ticketLines()).toHaveLength(0)
    key('1')
    await waitFor(() => expect(dialogs()).toHaveLength(0), { timeout: 30_000 })
    expect(ticketLines().length).toBe(waiting[0].line_count)
    expect(await api('list_held_tickets', { p_org: org(), p_register: reg })).toHaveLength(waiting.length - 1)
    fireEvent.click(screen.getByText(tx('till.empty_ticket')))
    await settle()
  })

  it('takes a card payment with the slip reference, which the device settings can make required', async () => {
    savePrefs({ cardRefRequired: true })
    tap('Thé vert 200 g')
    fireEvent.click(payButton())
    const pay = topDialog()
    fireEvent.click(within(pay).getByRole('button', { name: tx('method.card') }))
    const confirm = within(pay).getByRole('button', { name: tx('pay.confirm') }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    expect(pay.textContent).toContain(tx('pay.reference_missing'))
    typeInto(pay.querySelector('input[maxlength="40"]')!, 'AUT 551203')
    expect(confirm.disabled).toBe(false)
    fireEvent.click(confirm)
    await screen.findByRole('button', { name: tx('till.next_customer') }, { timeout: 30_000 })
    const sale = await api('get_sale', { p_org: org(), p_sale_id: (await latestSale()).id })
    expect(sale.payments).toEqual([expect.objectContaining({ method: 'card', amount: 16, reference: 'AUT 551203' })])
    expect(topDialog().textContent).toContain('AUT 551203')                    // printed on the ticket
    fireEvent.click(screen.getByRole('button', { name: tx('till.next_customer') }))
    savePrefs({ cardRefRequired: false })
    await settle()
  })

  it('pays one ticket two ways: part in cash, the rest by card', async () => {
    tap('Huile de table 5 L')                                                  // 92 DH
    fireEvent.click(payButton())
    const pay = topDialog()
    typeInto(within(pay).getByDisplayValue('92'), '50')
    fireEvent.click(button(pay, tx('pay.add_part', { amount: 'X' }).split('(')[0].trim()))
    fireEvent.click(within(pay).getByRole('button', { name: tx('method.card') }))
    expect(within(pay).getByDisplayValue('42')).toBeTruthy()
    typeInto(pay.querySelector('input[maxlength="40"]')!, '773311')
    fireEvent.click(within(pay).getByRole('button', { name: tx('pay.confirm') }))
    await screen.findByRole('button', { name: tx('till.next_customer') }, { timeout: 30_000 })
    const sale = await api('get_sale', { p_org: org(), p_sale_id: (await latestSale()).id })
    expect(sale.payments.map((p: any) => [p.method, Number(p.amount), p.reference])).toEqual([['cash', 50, null], ['card', 42, '773311']])
    expect(Number(sale.credit_amount)).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: tx('till.next_customer') }))
    await settle()
    expect(problems).toEqual([])
  })

  it('issues the invoice of a ticket once, with the same number every time', async () => {
    await enterAs('owner')
    const target = await latestSale()
    await open('tickets')
    check('tickets')
    const row = [...document.querySelectorAll<HTMLElement>('main tr.cursor-pointer')].find((r) => r.textContent?.includes(target.ticket_code))!
    fireEvent.click(row)
    await settle()
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('tickets.invoice') }))
    await settle()
    const d = topDialog()
    const inputs = d.querySelectorAll<HTMLInputElement>('form input')
    typeInto(inputs[0], 'Société Nour Distribution SARL')
    typeInto(inputs[1], '8, rue Ibn Batouta, Casablanca')
    typeInto(inputs[2], '00112233445566')                                    // one digit short
    expect(d.textContent).toContain(tx('invoice.ice_bad'))
    typeInto(inputs[2], '001122334455667')
    fireEvent.click(within(d).getByRole('button', { name: tx('invoice.issue') }))
    await waitFor(() => expect(d.querySelector('.print-sheet')).not.toBeNull(), { timeout: 30_000 })
    const number = d.querySelector('.print-sheet')!.textContent!.match(/FA-\d{4}-\d{4}/)![0]
    expect(d.textContent).toContain('Société Nour Distribution SARL')
    expect(d.textContent).toContain('ICE 001122334455667')
    const inv = await api('get_invoice', { p_org: org(), p_sale_id: target.id })
    expect(inv.number).toBe(number)
    expect(Number(inv.total_ttc)).toBe(92)
    // Asked again, the same ticket gives the same number; and it can no longer be cancelled.
    expect((await api('issue_invoice', { p_org: org(), p_sale_id: target.id })).number).toBe(number)
    fireEvent.click(within(d).getByRole('button', { name: tx('common.back') }))
    await settle()
    expect(within(topDialog()).queryByRole('button', { name: tx('tickets.void') })).toBeNull()
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('tickets.delivery') }))
    await settle()
    expect(topDialog().querySelector('.print-sheet')?.textContent).toContain(`BL-${target.ticket_code}`)
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await settle()
    // The list finds the ticket by its invoice number.
    typeInto(screen.getByPlaceholderText(tx('tickets.search')), number)
    await settle()
    const found = [...document.querySelectorAll('main tr.cursor-pointer')]
    expect(found).toHaveLength(1)
    expect(found[0].textContent).toContain(number)
    check('tickets, searched')
  })

  it('offers someone who manages the catalogue to create the product of an unknown code, right at the till', async () => {
    await open('till')
    scan('6119999999990')
    await sleep(30)
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('till.unknown_create') }))
    await settle()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(tx('nav.till'))
    expect(within(topDialog()).getByDisplayValue('6119999999990')).toBeTruthy()
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('common.cancel') }))
    await settle()
    expect(problems).toEqual([])
  })
})
