// @vitest-environment jsdom
//
// A shop of 3 000 products: the till draws a page of tiles, not thousands; the search finds any of them;
// a sale reads again only the products it sold, never the whole catalogue.
import { beforeAll, describe, expect, it } from 'vitest'
import { getDriver } from '../src/lib/api'
import { TILE_PAGE } from '../src/screens/Till'
import { api, check, enterAs, fireEvent, mountApp, open, org, payButton, problems, screen, settle, tap, topDialog, tx, typeInto, watchPage, within } from './ui_helpers'

watchPage()

const tiles = () => document.querySelectorAll('main [data-tile]').length
const calls: Array<{ fn: string; args: any }> = []

describe('the till with 3 000 products', () => {
  beforeAll(async () => {
    (window as unknown as { print: () => void }).print = () => {}
    mountApp()
    await enterAs('owner')
    const rows = Array.from({ length: 3000 }, (_, i) => ({
      name: `Article test ${String(i + 1).padStart(4, '0')}`, family: 'Épicerie', price_detail: 5 + (i % 40), stock: 100,
    }))
    const r = await api('import_products', { p_org: org(), p_rows: rows, p_dry_run: false })
    expect(r.created).toBe(3000)
    const d = getDriver() as any
    const real = d.rpc.bind(d)
    d.rpc = (fn: string, args: any) => { calls.push({ fn, args }); return real(fn, args) }
  }, 600_000)

  it('draws one page of tiles, more on demand, and the search reaches every product', async () => {
    await open('till')
    check('till, 3 000 products')
    const all = (await api('pos_catalog', { p_org: org(), p_register: (await api('my_context')).memberships[0].registers[0].id })).products.length
    expect(all).toBeGreaterThan(3000)
    expect(tiles()).toBe(TILE_PAGE)
    expect(document.body.textContent).toContain(tx('till.tiles_shown', { n: TILE_PAGE, total: all }))
    fireEvent.click(screen.getByRole('button', { name: tx('till.tiles_more') }))
    expect(tiles()).toBe(2 * TILE_PAGE)
    typeInto(screen.getByPlaceholderText(tx('till.search')), 'Article test 2999')
    expect(tiles()).toBe(1)
    typeInto(screen.getByPlaceholderText(tx('till.search')), '')
    expect(tiles()).toBe(TILE_PAGE)                                          // a new search starts at one page
  })

  it('reads again only the products sold, not the whole catalogue', async () => {
    typeInto(screen.getByPlaceholderText(tx('till.search')), 'Article test 0007')
    tap('Article test 0007')
    typeInto(screen.getByPlaceholderText(tx('till.search')), '')
    calls.length = 0
    fireEvent.click(payButton())
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('pay.confirm') }))
    await screen.findByRole('button', { name: tx('till.next_customer') }, { timeout: 30_000 })
    fireEvent.click(screen.getByRole('button', { name: tx('till.next_customer') }))
    await settle()
    expect(calls.map((c) => c.fn)).toContain('create_sale')
    expect(calls.map((c) => c.fn)).not.toContain('pos_catalog')
    const item = calls.find((c) => c.fn === 'pos_catalog_items')!
    expect(item.args.p_ids).toHaveLength(1)
    // The tile shows the stock the sale left.
    typeInto(screen.getByPlaceholderText(tx('till.search')), 'Article test 0007')
    expect(document.querySelector('main')!.textContent).toContain('99')
    expect(problems).toEqual([])
  })
})
