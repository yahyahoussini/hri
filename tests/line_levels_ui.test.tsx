// @vitest-environment jsdom
//
// One price per line at the counter, the way a hri sells: every article goes in at التقسيط, and the person at
// the till gives any one line نصف الجملة or الجملة with one tap on a key that shows the price, while the other
// lines keep theirs. Used by clicking on the real screens against the demo shop, as the caissier and the owner.
import { beforeAll, describe, expect, it } from 'vitest'
import {
  api, check, enterAs, fireEvent, latestSale, mountApp, open, org, payButton, problems, screen, setTestLang, settle, tap, topDialog, tx, watchPage, within,
} from './ui_helpers'

watchPage()

type Lv = 'detail' | 'demi_gros' | 'gros'
const ticketLines = () => [...document.querySelectorAll<HTMLElement>('main ul.divide-y > li')]
const lineOf = (name: string) => ticketLines().find((li) => li.textContent?.includes(name))!
const take = (name: string) => fireEvent.click(lineOf(name))                         // the line in hand shows its three keys
const keys = (name: string) => within(lineOf(name)).getByRole('radiogroup', { name: tx('till.line_level') })
const keyOf = (name: string, lv: Lv) => within(keys(name)).getByRole('radio', { name: tx(`level.${lv}`) }) as HTMLButtonElement
const lit = (name: string) => within(keys(name)).getAllByRole('radio').filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.getAttribute('data-level'))
const ticketLevel = () => within(screen.getByRole('radiogroup', { name: tx('till.ticket_level') })).getAllByRole('radio')
  .filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.textContent)
const qtyOf = (name: string) => lineOf(name).querySelector<HTMLInputElement>('input[data-qty]')!
const totalShown = () => document.querySelector<HTMLElement>('main .text-\\[32px\\]')!.textContent ?? ''
const pay = async () => {
  fireEvent.click(payButton())
  fireEvent.click(within(topDialog()).getByRole('button', { name: tx('pay.confirm') }))
  await screen.findByRole('button', { name: tx('till.next_customer') }, { timeout: 30_000 })
  fireEvent.click(screen.getByRole('button', { name: tx('till.next_customer') }))
  await settle()
}
const lastSale = async () => api('get_sale', { p_org: org(), p_sale_id: (await latestSale()).id })

describe('one price per line, as the caissier', () => {
  beforeAll(async () => {
    (window as unknown as { print: () => void }).print = () => {}
    mountApp()
    await enterAs('caissier')
  }, 180_000)

  it('puts every article in at the retail price, and shows the three prices of the line in hand', async () => {
    await open('till')
    tap('Sucre pain 2 kg')
    tap('Huile de table 1 L')
    tap('Farine 5 kg')
    expect(ticketLevel()).toEqual([tx('level.detail')])
    // The last article is in hand: its three keys carry the three prices, and the retail one is lit.
    expect(lit('Farine 5 kg')).toEqual(['detail'])
    expect(keyOf('Farine 5 kg', 'detail').textContent).toContain('32,00')
    expect(keyOf('Farine 5 kg', 'demi_gros').textContent).toContain('31,00')
    expect(keyOf('Farine 5 kg', 'gros').textContent).toContain('30,00')
    // The lines that are not in hand stay short: no keys on them.
    expect(within(lineOf('Sucre pain 2 kg')).queryByRole('radiogroup')).toBeNull()
    expect(totalShown()).toContain('65,00')
  }, 90_000)

  it('gives one line الجملة and another نصف الجملة in one tap each, and leaves the third at التقسيط', async () => {
    fireEvent.click(keyOf('Farine 5 kg', 'gros'))
    expect(lit('Farine 5 kg')).toEqual(['gros'])
    expect(totalShown()).toContain('63,00')
    take('Sucre pain 2 kg')
    expect(lit('Sucre pain 2 kg')).toEqual(['detail'])
    fireEvent.click(keyOf('Sucre pain 2 kg', 'demi_gros'))
    expect(lit('Sucre pain 2 kg')).toEqual(['demi_gros'])
    expect(totalShown()).toContain('62,50')
    // The line left alone is still a retail line, and the ticket itself is still a retail ticket.
    take('Huile de table 1 L')
    expect(lit('Huile de table 1 L')).toEqual(['detail'])
    expect(ticketLevel()).toEqual([tx('level.detail')])
    // A line that is not in hand says which price it carries.
    expect(lineOf('Farine 5 kg').textContent).toContain(tx('level.gros'))
    expect(lineOf('Sucre pain 2 kg').textContent).toContain(tx('level.demi_gros'))
    check('till › one price per line')
  }, 60_000)

  it('keeps counting on the same line when the article is added again', async () => {
    tap('Farine 5 kg')
    expect(ticketLines()).toHaveLength(3)
    expect(qtyOf('Farine 5 kg').value).toBe('2')
    expect(lit('Farine 5 kg')).toEqual(['gros'])
    expect(totalShown()).toContain('92,50')
  }, 60_000)

  it('goes back to التقسيط in one tap, and sells each line at its own price', async () => {
    take('Sucre pain 2 kg')
    fireEvent.click(keyOf('Sucre pain 2 kg', 'detail'))
    expect(lit('Sucre pain 2 kg')).toEqual(['detail'])
    expect(totalShown()).toContain('93,00')
    fireEvent.click(keyOf('Sucre pain 2 kg', 'demi_gros'))
    expect(totalShown()).toContain('92,50')
    await pay()
    const sale = await lastSale()
    expect(sale.price_level).toBe('detail')
    const sold = Object.fromEntries(sale.lines.map((l: any) => [l.label ?? l.product_name ?? l.name, [Number(l.qty), Number(l.unit_price)]]))
    expect(sold['Sucre pain 2 kg']).toEqual([1, 13.5])
    expect(sold['Huile de table 1 L']).toEqual([1, 19])
    expect(sold['Farine 5 kg']).toEqual([2, 30])
    expect(Number(sale.total)).toBe(92.5)
    // The next ticket starts again at the retail price.
    tap('Farine 5 kg')
    expect(lit('Farine 5 kg')).toEqual(['detail'])
    expect(totalShown()).toContain('32,00')
    fireEvent.click(screen.getByText(tx('till.empty_ticket')))
    await settle()
  }, 90_000)

  it('reads in Arabic with the shop’s own words', async () => {
    fireEvent.click(within(document.querySelector('aside') as HTMLElement).getByRole('button', { name: 'ع' }))
    setTestLang('ar')
    await settle()
    tap('أتاي 200 غ')
    const names = within(keys('أتاي 200 غ')).getAllByRole('radio').map((b) => b.getAttribute('aria-label'))
    expect(names).toEqual(['التقسيط', 'نصف الجملة', 'الجملة'])
    fireEvent.click(keyOf('أتاي 200 غ', 'gros'))
    expect(lit('أتاي 200 غ')).toEqual(['gros'])
    expect(totalShown()).toContain('14,50')
    fireEvent.click(screen.getByText(tx('till.empty_ticket')))
    await settle()
    setTestLang('fr')
    fireEvent.click(within(document.querySelector('aside') as HTMLElement).getByRole('button', { name: 'FR' }))
    await settle()
  }, 60_000)
})

describe('one price per line, as the owner', () => {
  beforeAll(async () => { await enterAs('owner') }, 120_000)

  it('cannot take a price the product does not have', async () => {
    await open('till')
    const cat = await api('pos_catalog', { p_org: org(), p_register: (await api('my_context')).memberships[0].registers[0].id })
    await api('upsert_product', { p_org: org(), p_product: { name: 'Bougies (paquet)', price_detail: 10, price_demi_gros: 9, family_id: cat.families[0].id, track_stock: false } })
    await open('tickets')
    await open('till')
    tap('Bougies (paquet)')
    expect(keyOf('Bougies (paquet)', 'demi_gros').disabled).toBe(false)
    expect(keyOf('Bougies (paquet)', 'gros').disabled).toBe(true)
    expect(keyOf('Bougies (paquet)', 'gros').textContent).not.toContain('9,00')
    fireEvent.click(keyOf('Bougies (paquet)', 'gros'))
    expect(lit('Bougies (paquet)')).toEqual(['detail'])
    fireEvent.click(keyOf('Bougies (paquet)', 'demi_gros'))
    expect(lit('Bougies (paquet)')).toEqual(['demi_gros'])
    expect(totalShown()).toContain('9,00')
    fireEvent.click(screen.getByText(tx('till.empty_ticket')))
    await settle()
  }, 90_000)

  it('hides the keys from a caissier whose right the owner took away, and the till still sells', async () => {
    await api('set_role_permission', { p_org: org(), p_role: 'caissier', p_permission: 'sales.price_level', p_allowed: false })
    await api('set_role_permission', { p_org: org(), p_role: 'caissier', p_permission: 'sales.price_override', p_allowed: false })
    await enterAs('caissier')
    await open('till')
    tap('Farine 5 kg')
    expect(within(lineOf('Farine 5 kg')).queryByRole('radiogroup')).toBeNull()
    expect(screen.queryByRole('radiogroup', { name: tx('till.ticket_level') })).toBeNull()
    expect(totalShown()).toContain('32,00')
    await pay()
    expect(Number((await lastSale()).total)).toBe(32)
    expect(problems).toEqual([])
  }, 120_000)
})
