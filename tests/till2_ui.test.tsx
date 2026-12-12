// @vitest-environment jsdom
//
// The till at a real hri's counter, used by clicking and typing on the real screens against the demo shop:
// a ticket that is never lost (another screen, a reload, an earlier day), the article "divers" and the
// unknown code, fast quantities on a long ticket, a price level per line, loose goods by amount and scale
// labels, a big catalogue, a small expense from the till, and the cash limit of the tax code.
import { beforeAll, describe, expect, it } from 'vitest'
import { createEvent } from '@testing-library/react'
import {
  api, check, dialogs, enterAs, fireEvent, latestSale, mountApp, open, org, payButton, problems, screen, settle, sleep, tap, topDialog, tx, typeInto,
  waitFor, watchPage, within,
} from './ui_helpers'

watchPage()

const scan = (code: string) => {
  let at = createEvent.keyDown(document.body, { key: 'Shift' }).timeStamp
  for (const k of [...code, 'Enter']) {
    const e = createEvent.keyDown(document.body, { key: k })
    Object.defineProperty(e, 'timeStamp', { value: (at += 8) })
    fireEvent(document.body, e)
  }
}
const key = (k: string) => fireEvent.keyDown(document.body, { key: k })
const ticketLines = () => [...document.querySelectorAll<HTMLElement>('main ul.divide-y > li')]
const lineText = () => ticketLines().map((li) => li.textContent ?? '')
const qtyOf = (i: number) => ticketLines()[i].querySelector<HTMLInputElement>('input[data-qty]')!
const emptyTicket = () => fireEvent.click(screen.getByText(tx('till.empty_ticket')))
const ctx = async () => (await api('my_context')).memberships[0]
const keptKeys = () => Object.keys(localStorage).filter((k) => k.startsWith('hri.till.ticket:'))
const pay = async () => {
  fireEvent.click(payButton())
  fireEvent.click(within(topDialog()).getByRole('button', { name: tx('pay.confirm') }))
  await screen.findByRole('button', { name: tx('till.next_customer') }, { timeout: 30_000 })
  fireEvent.click(screen.getByRole('button', { name: tx('till.next_customer') }))
  await settle()
}

describe('a ticket is never lost', () => {
  beforeAll(async () => {
    (window as unknown as { print: () => void }).print = () => {}
    mountApp()
    await enterAs('caissier')
  }, 180_000)

  it('comes back as it was after the cashier went to Clients, and is gone once paid', async () => {
    await open('till')
    check('till')
    tap('Sucre pain 2 kg')
    tap('Huile de table 1 L')
    typeInto(qtyOf(1), '3')
    typeInto(document.querySelector<HTMLInputElement>('main input[placeholder="0"]')!, '2')
    fireEvent.click(screen.getByText(tx('till.add_note')))
    typeInto(screen.getByLabelText(tx('common.note')), 'Livrer chez Si Ahmed')
    fireEvent.click(screen.getByText(tx('till.pick_customer')))
    await settle()
    fireEvent.click(within(topDialog()).getByText('Snack Bab Marrakech'))
    await settle()
    expect(keptKeys()).toHaveLength(1)

    await open('customers')
    await open('till')
    expect(lineText()).toHaveLength(2)
    expect(lineText()[0]).toContain('Sucre pain 2 kg')
    expect(qtyOf(1).value).toBe('3')
    expect(document.querySelector<HTMLInputElement>('main input[placeholder="0"]')!.value).toBe('2')
    expect(screen.getByLabelText<HTMLInputElement>(tx('common.note')).value).toBe('Livrer chez Si Ahmed')
    expect(document.querySelector('main')!.textContent).toContain('Snack Bab Marrakech')
    check('till, kept ticket back')

    await pay()
    const sale = await api('get_sale', { p_org: org(), p_sale_id: (await latestSale()).id })
    expect(sale.note).toBe('Livrer chez Si Ahmed')
    expect(Number(sale.discount_total)).toBe(2)
    expect(keptKeys()).toHaveLength(0)
    await open('tickets')
    await open('till')
    expect(lineText()).toHaveLength(0)
  })

  it('is kept for one person only, and emptying it on purpose forgets it', async () => {
    tap('Thé vert 200 g')
    expect(keptKeys()).toHaveLength(1)
    await enterAs('owner')
    await open('till')
    expect(lineText()).toHaveLength(0)                           // the owner's till is the owner's
    await enterAs('caissier')
    await open('till')
    expect(lineText()[0]).toContain('Thé vert 200 g')
    emptyTicket()
    await settle()
    expect(keptKeys()).toHaveLength(0)
  })

  it('offers a ticket of an earlier till day instead of putting it back by itself', async () => {
    const m = await ctx()
    const reg = m.registers[0]
    const cat = await api('pos_catalog', { p_org: org(), p_register: reg.id })
    const tea = cat.products.find((p: any) => p.name === 'Thé vert 200 g')
    const me = (await api('my_context')).user_id
    localStorage.setItem(`hri.till.ticket:${org()}:${me}:${reg.id}`, JSON.stringify({
      v: 1, session: '00000000-0000-0000-0000-000000000000', saved_at: '2026-12-01T10:00:00Z', customer: null, discount: '', note: '',
      lines: [{ product_id: tea.id, packaging_id: null, qty: 4, price: null }],
    }))
    await open('tickets')
    await open('till')
    expect(lineText()).toHaveLength(0)
    expect(document.body.textContent).toContain(tx('till.kept_title', { date: '01/12/2026', n: 1 }).split('·')[0].trim().slice(0, 12))
    fireEvent.click(screen.getByRole('button', { name: tx('till.kept_take') }))
    await settle()
    expect(lineText()[0]).toContain('Thé vert 200 g')
    expect(qtyOf(0).value).toBe('4')
    expect(screen.queryByRole('button', { name: tx('till.kept_take') })).toBeNull()
    emptyTicket()
    await settle()
    expect(keptKeys()).toHaveLength(0)
    expect(problems).toEqual([])
  })
})
