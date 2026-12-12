// @vitest-environment jsdom
//
// The three prices at the counter, used by clicking on the real screens against the demo shop: the ticket's
// level in one tap (التقسيط, نصف الجملة, الجملة), the price that drops by itself when the quantity is reached,
// a ticket on hold that keeps its level, and the two fields of the product sheet.
import { beforeAll, describe, expect, it } from 'vitest'
import { createEvent } from '@testing-library/react'
import {
  api, check, dialogs, enterAs, fireEvent, latestSale, mountApp, open, org, payButton, problems, screen, settle, tap, topDialog, tx, typeInto, waitFor, watchPage, within,
} from './ui_helpers'

watchPage()

const key = (k: string) => fireEvent.keyDown(document.body, { key: k })
const ticketLines = () => [...document.querySelectorAll<HTMLElement>('main ul.divide-y > li')]
const lineText = () => ticketLines().map((li) => li.textContent ?? '')
const qtyOf = (i: number) => ticketLines()[i].querySelector<HTMLInputElement>('input[data-qty]')!
const levels = () => screen.getByRole('radiogroup', { name: tx('till.ticket_level') })
const levelButton = (lv: 'detail' | 'demi_gros' | 'gros') => within(levels()).getByRole('radio', { name: tx(`level.${lv}`) })
const chosen = () => within(levels()).getAllByRole('radio').filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.textContent)
const pay = async () => {
  fireEvent.click(payButton())
  fireEvent.click(within(topDialog()).getByRole('button', { name: tx('pay.confirm') }))
  await screen.findByRole('button', { name: tx('till.next_customer') }, { timeout: 30_000 })
  fireEvent.click(screen.getByRole('button', { name: tx('till.next_customer') }))
  await settle()
}
const lastSale = async () => api('get_sale', { p_org: org(), p_sale_id: (await latestSale()).id })
async function scan(code: string) {
  let at = createEvent.keyDown(document.body, { key: 'Shift' }).timeStamp
  for (const k of [...code, 'Enter']) {
    const e = createEvent.keyDown(document.body, { key: k })
    Object.defineProperty(e, 'timeStamp', { value: (at += 8) })
    fireEvent(document.body, e)
  }
  await settle()
}

describe('the ticket’s level in one tap', () => {
  beforeAll(async () => {
    (window as unknown as { print: () => void }).print = () => {}
    mountApp()
    await enterAs('caissier')
  }, 180_000)

  it('sells a walk-in at the gros price, and the next ticket is a retail ticket again', async () => {
    await open('till')
    expect(chosen()).toEqual([tx('level.detail')])
    tap('Thé vert 200 g')
    expect(lineText()[0]).toContain('16,00')
    fireEvent.click(levelButton('gros'))
    expect(chosen()).toEqual([tx('level.gros')])
    expect(lineText()[0]).toContain('14,50')
    tap('Huile de table 1 L')
    expect(lineText()[1]).toContain('18,00')
    check('till › ticket level')
    await pay()
    const sale = await lastSale()
    expect(sale.price_level).toBe('gros')
    expect(sale.lines.map((l: any) => Number(l.unit_price))).toEqual([14.5, 18])
    expect(Number(sale.total)).toBe(32.5)
    expect(chosen()).toEqual([tx('level.detail')])
  }, 90_000)

  it('follows the customer’s card, and lets the till choose another level for this ticket', async () => {
    fireEvent.click(screen.getByText(tx('till.pick_customer')))
    await settle()
    const gros = [...topDialog().querySelectorAll<HTMLElement>('button')].find((b) => b.textContent?.includes(tx('level.gros')) && !b.textContent?.includes(tx('till.walk_in')))!
    fireEvent.click(gros)
    await settle()
    expect(chosen()).toEqual([tx('level.gros')])
    tap('Thé vert 200 g')
    expect(lineText()[0]).toContain('14,50')
    fireEvent.click(levelButton('demi_gros'))
    expect(lineText()[0]).toContain('15,00')
    fireEvent.click(levelButton('gros'))
    expect(lineText()[0]).toContain('14,50')
    fireEvent.click(screen.getByText(tx('till.empty_ticket')))
    await settle()
    expect(chosen()).toEqual([tx('level.detail')])
  }, 60_000)

  it('keeps the chosen level on a ticket put on hold', async () => {
    fireEvent.click(levelButton('demi_gros'))
    tap('Thé vert 200 g')
    expect(lineText()[0]).toContain('15,00')
    fireEvent.click(screen.getByRole('button', { name: tx('till.hold') }))
    typeInto(within(topDialog()).getByDisplayValue(''), 'Moul hanout')
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('held.hold_confirm') }))
    await waitFor(() => expect(dialogs()).toHaveLength(0), { timeout: 30_000 })
    await settle()
    expect(chosen()).toEqual([tx('level.detail')])
    key('F7')
    await settle()
    const row = [...topDialog().querySelectorAll<HTMLElement>('li')].find((li) => li.textContent?.includes('Moul hanout'))!
    fireEvent.click(within(row).getByRole('button', { name: tx('held.take') }))
    await waitFor(() => expect(dialogs()).toHaveLength(0), { timeout: 30_000 })
    expect(lineText()[0]).toContain('15,00')
    await pay()
    expect((await lastSale()).lines.map((l: any) => Number(l.unit_price))).toEqual([15])
  }, 90_000)
})

describe('the price that drops by itself', () => {
  it('says what is missing, then gives the lower price once the quantity is on the ticket', async () => {
    // Tea in the demo: demi-gros from 6, gros from a carton's worth (20).
    tap('Thé vert 200 g')
    typeInto(qtyOf(0), '5')
    expect(lineText()[0]).toContain(tx('till.step_next', { n: '1', level: tx('level.demi_gros') }))
    expect(lineText()[0]).toContain('80,00')
    typeInto(qtyOf(0), '6')
    expect(lineText()[0]).toContain(tx('till.step_earned', { level: tx('level.demi_gros') }))
    expect(lineText()[0]).toContain('90,00')
    expect(lineText()[0]).toContain(tx('till.step_next', { n: '14', level: tx('level.gros') }))
    typeInto(qtyOf(0), '20')
    expect(lineText()[0]).toContain(tx('till.step_earned', { level: tx('level.gros') }))
    expect(lineText()[0]).toContain('290,00')
    typeInto(qtyOf(0), '6')
    check('till › price by quantity')
    await pay()
    const sale = await lastSale()
    expect(sale.price_level).toBe('detail')
    expect(sale.lines.map((l: any) => [Number(l.qty), Number(l.unit_price)])).toEqual([[6, 15]])
    expect(Number(sale.total)).toBe(90)
    expect(problems).toEqual([])
  }, 90_000)
})

describe('the product sheet', () => {
  it('shows the two steps and saves a change', async () => {
    await enterAs('gerant')
    await open('stock')
    const [tea] = await api<any[]>('list_products', { p_org: org(), p_search: 'Thé vert 200 g' })
    expect(tea).toMatchObject({ demi_gros_from: 6, gros_from: 20 })
    await scan(tea.barcodes[0])
    const d = topDialog()
    const demi = within(d).getByLabelText(tx('catalog.step_from', { level: tx('level.demi_gros') }))
    const gros = within(d).getByLabelText(tx('catalog.step_from', { level: tx('level.gros') }))
    expect([(demi as HTMLInputElement).value, (gros as HTMLInputElement).value]).toEqual(['6', '20'])
    typeInto(demi, '30')
    expect(d.textContent).toContain(tx('err.price_steps_order'))
    typeInto(demi, '10')
    expect(d.textContent).not.toContain(tx('err.price_steps_order'))
    fireEvent.click(within(d).getByRole('button', { name: tx('common.save') }))
    await settle()
    expect(dialogs()).toHaveLength(0)
    const [after] = await api<any[]>('list_products', { p_org: org(), p_search: 'Thé vert 200 g' })
    expect(after).toMatchObject({ demi_gros_from: 10, gros_from: 20 })
    check('stock › price by quantity')
  }, 90_000)
})
