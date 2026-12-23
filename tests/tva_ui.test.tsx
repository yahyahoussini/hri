// @vitest-environment jsdom
//
// A shop outside VAT, on the real screens: the owner turns the switch off in Réglages › Magasin; the ticket, the
// invoice and the product form then speak of no VAT.
import { beforeAll, describe, expect, it } from 'vitest'
import { api, check, enterAs, fireEvent, latestSale, mountApp, open, openTab, org, render, screen, settle, sleep, tx, waitFor, watchPage, within } from './ui_helpers'
import { ticketRows } from '../src/lib/devices/ticketPaper'

watchPage()
const field = () => document.querySelector<HTMLElement>('[data-vat-switch]')!
const words = { t: (k: string) => k, money: String, qty: String, date: () => '', dir: 'ltr', lang: 'fr' } as any
const ctx = async () => (await api('my_context')).memberships.find((m: any) => m.org_id === org()).settings

describe('the VAT switch', () => {
  beforeAll(async () => { mountApp(); await enterAs('owner') }, 180_000)

  it('is on by default, with the usual rate beside it', async () => {
    await open('settings')
    expect(within(field()).getByRole('switch').getAttribute('aria-checked')).toBe('true')
    expect(screen.getByLabelText(tx('shop.vat'), { exact: false })).toBeTruthy()
    check('settings')
  })

  it('turned off, asks for the sentence of the invoices instead of a rate, and keeps both', async () => {
    fireEvent.click(within(field()).getByRole('switch'))
    const mention = screen.getByPlaceholderText(tx('invoice.no_vat')) as HTMLInputElement
    fireEvent.change(mention, { target: { value: 'Phrase de mon comptable' } })
    fireEvent.submit(mention.closest('form')!)
    await waitFor(async () => expect(await ctx()).toMatchObject({ vat_subject: false, vat_mention: 'Phrase de mon comptable' }))
    await settle()
    check('settings, outside VAT')
  })

  it('prints a ticket with no VAT line, and one made before with its VAT', async () => {
    const old = await api('get_sale', { p_org: org(), p_sale_id: (await latestSale()).id })
    expect(old.vat_subject).toBe(true)
    const text = (sale: unknown) => JSON.stringify(ticketRows(sale, words))
    expect(text(old)).toContain('ticket.vat_included')
    expect(text({ ...old, vat_subject: false })).not.toContain('ticket.vat_included')
  })

  it('no longer asks for a VAT rate on a product', async () => {
    await open('stock')
    await openTab(tx('stock.tab_products'))
    fireEvent.click(screen.getAllByRole('button', { name: tx('stock.new_product') })[0])
    await sleep(60)
    const dialog = document.querySelector<HTMLElement>('[role=dialog]')!
    expect(dialog.textContent).not.toContain(tx('catalog.vat'))
    check('product form, outside VAT')
  })
})
