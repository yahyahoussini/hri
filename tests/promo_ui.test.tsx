// @vitest-environment jsdom
//
// Promotions and loyalty points on the real screens, against the demo shop (-10 % on the tomato paste, "3 pour 2"
// on the bleach, loyalty on, Mme Naïma holding 180 points): the "Promo" tag and the saving on the till's line and
// on the ticket, the points offered at the payment step, a loyalty card given by phone number, the promotions
// form with its warning under the cost, and the loyalty settings.
import { beforeAll, describe, expect, it } from 'vitest'
import {
  api, check, dialogs, enterAs, fireEvent, latestSale, mountApp, open, openTab, org, payButton, screen, settle, tap, topDialog, tx, typeInto, waitFor, watchPage, within,
} from './ui_helpers'

watchPage()

const ticketLines = () => [...document.querySelectorAll<HTMLElement>('main ul.divide-y > li')]
const lineText = () => ticketLines().map((li) => li.textContent ?? '')
const qtyOf = (i: number) => ticketLines()[i].querySelector<HTMLInputElement>('input[data-qty]')!
const lastSale = async () => api('get_sale', { p_org: org(), p_sale_id: (await latestSale()).id })

describe('the till', () => {
  beforeAll(async () => {
    (window as unknown as { print: () => void }).print = () => {}
    mountApp()
    await enterAs('caissier')
    await open('till')
  }, 180_000)

  it('shows the promotion on the tile, the line and the total, with what it saves', async () => {
    await waitFor(() => expect(document.querySelectorAll('[data-promo-tile]').length).toBeGreaterThanOrEqual(2), { timeout: 30_000 })
    tap('Concentré de tomate 400 g')
    expect(lineText()[0]).toContain('8,55')
    expect(ticketLines()[0].querySelector('[data-promo]')?.textContent).toContain(tx('promo.tag'))
    tap('Eau de javel 1 L')
    typeInto(qtyOf(1), '3')
    expect(lineText()[1]).toContain('14,00')
    expect(ticketLines()[1].querySelector('[data-promo]')?.textContent).toContain('3 = 2')
    expect(screen.getByTestId('till-promo-saving').textContent).toContain('7,95')
    check('till › promotions')
  }, 60_000)

  it('offers the card’s points at the payment step, and prints the promotions and the points on the ticket', async () => {
    fireEvent.click(screen.getByText(tx('till.pick_customer')))
    await settle()
    const naima = [...topDialog().querySelectorAll<HTMLElement>('button')].find((b) => b.textContent?.includes('Naïma'))!
    fireEvent.click(naima)
    await settle()
    await waitFor(() => expect(screen.getByTestId('till-card-points').textContent).toContain('180'), { timeout: 30_000 })

    fireEvent.click(payButton())
    const offer = within(topDialog()).getByTestId('pay-points')
    expect(offer.textContent).toContain('180')
    expect(offer.textContent).toContain('18,00')
    fireEvent.click(offer)
    expect(within(topDialog()).getByTestId('pay-points-off').textContent).toContain('22,55')
    check('till › pay with points')
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('pay.confirm') }))
    await screen.findByRole('button', { name: tx('till.next_customer') }, { timeout: 30_000 })
    expect(screen.getByTestId('sold-points').textContent).toContain('180')
    expect(document.querySelectorAll('[data-ticket-promo]').length).toBe(2)

    const sale = await lastSale()
    expect(Number(sale.total)).toBe(4.55)
    expect(sale.points_used).toBe(180)
    expect(Number(sale.promo_saving)).toBe(7.95)
    expect(sale.lines.map((l: any) => l.promo_name)).toEqual(['Tomate -10 %', 'Javel 3 pour 2'])
    fireEvent.click(screen.getByRole('button', { name: tx('till.next_customer') }))
    await settle()
  }, 90_000)

  it('gives a walk-in a loyalty card by phone number in two taps', async () => {
    fireEvent.click(screen.getByTestId('till-card'))
    await settle()
    typeInto(within(topDialog()).getByTestId('card-phone'), '0661 52 30 84')
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('promo.card_save') }))
    await waitFor(() => expect(dialogs()).toHaveLength(0), { timeout: 30_000 })
    await settle()
    expect(screen.getByText('0661523084')).toBeTruthy()
    const found = (await api<any[]>('list_customers', { p_org: org(), p_search: '0661523084' }))
    expect(found.length).toBe(1)
    check('till › loyalty card')
  }, 60_000)
})

describe('the promotions screen', () => {
  beforeAll(async () => {
    await enterAs('gerant')
    await open('stock')
    await openTab(tx('promo.tab'))
  }, 120_000)

  it('lists the running promotions and explains the rule', async () => {
    const rows = [...document.querySelectorAll<HTMLElement>('[data-promo-row]')].map((r) => r.getAttribute('data-promo-row'))
    expect(rows).toEqual(expect.arrayContaining(['Tomate -10 %', 'Javel 3 pour 2']))
    expect(screen.getByTestId('promo-help').textContent).toContain(tx('promo.help_rule'))
    check('stock › promotions')
  }, 30_000)

  it('warns under the cost, keeps it for the owner, and saves a fair promotion', async () => {
    fireEvent.click(screen.getByRole('button', { name: tx('promo.new') }))
    await settle()
    const form = () => within(topDialog())
    typeInto(form().getByPlaceholderText(tx('promo.name_hint')), 'Sucre 30 %')
    typeInto(form().getByLabelText(tx('promo.value_percent')), '30')
    typeInto(form().getByLabelText(tx('promo.find_product')), 'Sucre')
    await waitFor(() => expect(topDialog().querySelector('[data-pick-product="Sucre pain 2 kg"]')).not.toBeNull(), { timeout: 30_000 })
    fireEvent.click(topDialog().querySelector('[data-pick-product="Sucre pain 2 kg"]')!)
    await waitFor(() => expect(form().getByTestId('promo-under').textContent).toContain(tx('promo.under_owner_only')), { timeout: 30_000 })
    expect((form().getByTestId('promo-save') as HTMLButtonElement).disabled).toBe(true)

    typeInto(form().getByLabelText(tx('promo.value_percent')), '3')
    typeInto(form().getByPlaceholderText(tx('promo.name_hint')), 'Sucre -3 %')
    await waitFor(() => expect(form().queryByTestId('promo-under')).toBeNull(), { timeout: 30_000 })
    expect(form().getByTestId('promo-preview').textContent).toContain(tx('promo.preview_count', { n: 1 }))
    check('stock › promotions › form')
    fireEvent.click(form().getByTestId('promo-save'))
    await waitFor(() => expect(dialogs()).toHaveLength(0), { timeout: 30_000 })
    await settle()
    expect([...document.querySelectorAll('[data-promo-row]')].map((r) => r.getAttribute('data-promo-row'))).toContain('Sucre -3 %')
  }, 60_000)
})

describe('the owner’s loyalty settings', () => {
  it('shows the rule and the points out on the cards', async () => {
    await enterAs('owner')
    await open('settings')
    await openTab(tx('promo.loyalty_tab'))
    expect(screen.getByTestId('loyalty-settings').textContent).toContain(tx('promo.loyalty_rule'))
    expect(screen.getByRole('switch', { name: tx('promo.loyalty_on') }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByTestId('loyalty-example').textContent).toContain('10')
    check('settings › loyalty')
  }, 120_000)

  it('counts what the promotions and the points gave in the day’s report', async () => {
    await open('reports')
    await waitFor(() => expect(screen.getByTestId('rep-promos').textContent).toContain('Javel 3 pour 2'), { timeout: 30_000 })
    const text = screen.getByTestId('rep-promos').textContent ?? ''
    expect(text).toContain('Tomate -10 %')
    expect(text).toContain('18,00')                       // the 180 points used
    expect(text).toContain('25,95')                       // 7,95 by the promotions + 18,00 by the points
    check('reports › promotions')
  }, 60_000)
})
