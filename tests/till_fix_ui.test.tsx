// @vitest-environment jsdom
//
// The till's fixes, used by clicking on the real screens against the demo shop:
// the cash received printed above the change, the cashier told at once that a large discount will need a
// manager's code, the bar that keeps the total and "Encaisser" in view on a narrow window, a line sold
// below its purchase cost marked for those who may see costs (and only for them), prices with two decimals.
import { beforeAll, describe, expect, it } from 'vitest'
import {
  api, check, dialogs, enterAs, fireEvent, latestSale, mountApp, open, org, problems, screen, settle, tap, topDialog, tx, typeInto,
  waitFor, watchPage, within,
} from './ui_helpers'

watchPage()

const SUGAR = 'Sucre pain 2 kg'                 // 14,00 DH at the detail price, bought at 12,20 DH
const ctx = async () => (await api('my_context')).memberships[0]
const discountBox = () => document.querySelector<HTMLInputElement>('main input[placeholder="0"]')!
const bar = () => document.querySelector<HTMLElement>('[data-testid=till-bar]')
const lineItems = () => [...document.querySelectorAll<HTMLElement>('main ul.divide-y > li')]
const emptyTicket = () => fireEvent.click(screen.getByText(tx('till.empty_ticket')))

describe('the till, fixed', () => {
  beforeAll(async () => {
    (window as unknown as { print: () => void }).print = () => {}
    mountApp()
    await enterAs('caissier')
  }, 180_000)

  it('keeps the total and the pay button in a bar for narrow windows, which pays', async () => {
    await open('till')
    check('till')
    expect(bar()).toBeNull()
    tap(SUGAR)
    expect(bar()).not.toBeNull()
    expect(bar()!.className).toContain('fixed')
    expect(bar()!.className).toContain('lg:hidden')                         // the desktop keeps its own layout
    expect(bar()!.textContent).toContain(tx('till.bar_lines', { n: 1 }))
    expect(tx('till.bar_lines', { n: 1 })).toBe('1 ligne')
    expect(bar()!.textContent).toContain('14,00')
    // The ticket's own pay button keeps its name: the bar's says the amount too.
    expect(screen.getAllByRole('button', { name: tx('till.pay') })).toHaveLength(1)
    fireEvent.click(within(bar()!).getByRole('button', { name: new RegExp(`^${tx('till.pay')} .*14,00`) }))
    await settle()
    expect(topDialog().textContent).toContain(tx('pay.title'))
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await settle()
  })

  it('shows the cash received, then the change, after a cash sale', async () => {
    fireEvent.click(screen.getByRole('button', { name: tx('till.pay') }))
    const pay = topDialog()
    typeInto(within(pay).getByDisplayValue('14'), '100')
    fireEvent.click(within(pay).getByRole('button', { name: tx('pay.confirm') }))
    await screen.findByRole('button', { name: tx('till.next_customer') }, { timeout: 30_000 })
    const text = topDialog().querySelector('.print-area')!.textContent!
    expect(text).toContain(`${tx('ticket.received')}100,00`)
    expect(text).toContain(`${tx('ticket.change')}86,00`)
    expect(text.indexOf(tx('ticket.received'))).toBeLessThan(text.indexOf(tx('ticket.change')))
    const sale = await api('get_sale', { p_org: org(), p_sale_id: (await latestSale()).id })
    expect(Number(sale.change_given)).toBe(86)
    fireEvent.click(screen.getByRole('button', { name: tx('till.next_customer') }))
    await settle()
    expect(dialogs()).toHaveLength(0)
  })

  it('tells a cashier at once that a discount above the ceiling will need a manager’s code', async () => {
    const max = Number((await ctx()).settings.cashier_max_discount_pct)
    tap(SUGAR)
    tap(SUGAR)                                                                 // 28,00 DH
    const note = tx('till.discount_needs_code', { max })
    typeInto(discountBox(), String(Math.floor(28 * max) / 100))               // at the ceiling: nothing to say
    expect(document.body.textContent).not.toContain(note)
    typeInto(discountBox(), String(Math.ceil(28 * max) / 100 + 1))            // above it: said next to the discount
    expect(document.body.textContent).toContain(note)
    typeInto(discountBox(), '')
    expect(document.body.textContent).not.toContain(note)
    emptyTicket()
  })

  it('shows a cashier nothing of costs, even for a line sold far below them', async () => {
    const reg = (await ctx()).registers[0].id
    const cat = await api('pos_catalog', { p_org: org(), p_register: reg })
    expect(cat.products.every((p: any) => p.cost == null)).toBe(true)
    tap(SUGAR)
    expect(document.body.textContent).not.toContain(tx('till.below_cost', { cost: 'X' }).split('(')[0].trim())
    emptyTicket()
    expect(problems).toEqual([])
  })

  it('marks a line sold below its purchase cost for the owner, and edits prices with two decimals', async () => {
    await enterAs('owner')
    const reg = (await ctx()).registers[0].id
    const cat = await api('pos_catalog', { p_org: org(), p_register: reg })
    const sugar = cat.products.find((p: any) => p.name === SUGAR)
    expect(Number(sugar.cost)).toBeGreaterThan(1)
    await open('till')
    tap(SUGAR)
    const marker = tx('till.below_cost', { cost: 'X' }).split('(')[0].trim()
    expect(lineItems()[0].textContent).not.toContain(marker)
    const price = [...lineItems()[0].querySelectorAll('button')].find((b) => b.className.includes('underline'))!
    fireEvent.click(price)
    const edit = lineItems()[0].querySelector<HTMLInputElement>('input[inputmode=decimal].w-24')!
    expect(edit.value).toBe('14,00')
    typeInto(edit, '9,5')
    fireEvent.keyDown(edit, { key: 'Enter' })
    await waitFor(() => expect(lineItems()[0].textContent).toContain(marker))
    expect(lineItems()[0].textContent).toContain('9,50')
    check('till, below cost')
    emptyTicket()
  })
})
