// @vitest-environment jsdom
// Stock & products by clicking, the faults found in a real browser: a product low where it is sold said in
// words, the movements and the import & prices tabs gone through, wide tables kept in their own box on a
// phone, and a caissier shown no cost, value or margin anywhere.
import { beforeAll, describe, expect, it } from 'vitest'
import { api, check, closeDialogs, dialogs, enterAs, fireEvent, mountApp, open, openTab, org, screen, settle, topDialog, tx, typeInto, watchPage, within } from './ui_helpers'

watchPage()
beforeAll(async () => { mountApp(); await enterAs('owner') }, 180_000)

const main = () => document.querySelector('main') as HTMLElement
/** The row of the open table that names a product. */
const rowOf = (name: string) => {
  const row = [...main().querySelectorAll<HTMLElement>('tbody tr')].find((r) => r.textContent?.includes(name))
  if (!row) throw new Error(`no row for ${name}`)
  return row
}
const places = async () => {
  const o = await api('stock_overview', { p_org: org() })
  return { shop: o.warehouses.find((w: any) => w.kind === 'shop'), depot: o.warehouses.find((w: any) => w.kind === 'depot'), o }
}
const qtyAt = async (name: string, place: string) => Number((await places()).o.products.find((p: any) => p.name === name).stock[place] ?? 0)

describe('a product low where it is sold', () => {
  it('says so in words and counts it among the low products, as the till sees it', async () => {
    await open('stock')
    const { shop, depot, o } = await places()
    const oil = o.products.find((p: any) => p.name === 'Huile de table 5 L')
    // The till sells from the shop: 1 left there, the alert at 8; the depot holds the rest.
    expect(Number(oil.stock[shop.id])).toBeLessThanOrEqual(Number(oil.min_stock))
    const row = rowOf('Huile de table 5 L')
    expect(row.textContent).toContain(tx('stock.shop_low', { qty: String(Number(oil.stock[depot.id])) }))
    expect(row.textContent).not.toContain(tx('stock.level_ok'))
    // The low count of the screen includes it: the products low overall and those low where they are sold.
    const low = o.products.filter((p: any) => p.level === 'low' || (p.level === 'ok' && p.shop_level)).length
    const stat = [...main().querySelectorAll('.rounded-card')].find((e) => e.textContent?.startsWith(tx('stock.low')))!
    expect(stat.textContent).toContain(`${tx('stock.low')}${low}`)
    expect(low).toBeGreaterThanOrEqual(2)
    // "Only low" lists it.
    fireEvent.change(screen.getByLabelText(tx('stock.state')), { target: { value: 'low' } })
    await settle()
    expect(rowOf('Huile de table 5 L')).toBeTruthy()
    fireEvent.change(screen.getByLabelText(tx('stock.state')), { target: { value: 'all' } })
    await settle()
    check('stock › low where sold')
  }, 60_000)
})

describe('movements, losses and transfers', () => {
  it('records a loss and a transfer by clicking, and finds them with the filters', async () => {
    const { shop, depot } = await places()
    // A loss: two bottles of oil broken in the shop.
    const before = await qtyAt('Huile de table 1 L', shop.id)
    fireEvent.click(within(rowOf('Huile de table 1 L')).getByLabelText(tx('stock.adjust')))
    await settle()
    let d = topDialog()
    fireEvent.change(within(d).getByLabelText(tx('common.reason')), { target: { value: 'breakage' } })
    typeInto(within(d).getByLabelText(tx('stock.lost_qty')), '2')
    typeInto(within(d).getByLabelText(tx('common.note'), { exact: false }), 'Bouteilles cassées au rayon')
    expect(d.textContent).toContain(tx('stock.loss_value', { n: String(before - 2), value: '@' }).split('@')[0])
    fireEvent.click(within(d).getByRole('button', { name: tx('common.save') }))
    await settle()
    expect(dialogs()).toHaveLength(0)
    expect(await qtyAt('Huile de table 1 L', shop.id)).toBe(before - 2)

    // A transfer: 24 bottles of oil 5 L from the depot to the shop.
    const inDepot = await qtyAt('Huile de table 5 L', depot.id)
    const inShop = await qtyAt('Huile de table 5 L', shop.id)
    fireEvent.click(within(rowOf('Huile de table 5 L')).getByLabelText(tx('stock.transfer')))
    await settle()
    d = topDialog()
    expect((within(d).getByLabelText(tx('stock.from')) as HTMLSelectElement).value).toBe(depot.id)
    expect((within(d).getByLabelText(tx('stock.to')) as HTMLSelectElement).value).toBe(shop.id)
    typeInto(within(d).getByLabelText(tx('stock.qty'), { exact: false }), String(inDepot + 1))
    expect(d.textContent).toContain(tx('stock.not_enough'))
    expect(within(d).getByRole('button', { name: tx('stock.transfer_confirm') })).toHaveProperty('disabled', true)
    typeInto(within(d).getByLabelText(tx('stock.qty'), { exact: false }), '24')
    fireEvent.click(within(d).getByRole('button', { name: tx('stock.transfer_confirm') }))
    await settle()
    expect(dialogs()).toHaveLength(0)
    expect([await qtyAt('Huile de table 5 L', depot.id), await qtyAt('Huile de table 5 L', shop.id)]).toEqual([inDepot - 24, inShop + 24])
    // Refilled: the shop is no longer low, the screen says it.
    expect(rowOf('Huile de table 5 L').textContent).toContain(tx('stock.level_ok'))

    // The movements tab: the loss with its reason and note, the two sides of the transfer, the filters.
    await openTab(tx('stock.tab_moves'))
    check('stock › movements')
    expect(main().textContent).toContain('Bouteilles cassées au rayon')
    fireEvent.change(screen.getByLabelText(tx('stock.move_kind')), { target: { value: 'loss' } })
    await settle()
    const kinds = () => [...main().querySelectorAll('tbody tr')].map((r) => r.querySelectorAll('td')[2].textContent ?? '')
    expect(kinds().length).toBeGreaterThanOrEqual(3)
    expect(kinds().every((k) => k.startsWith(tx('move.loss')))).toBe(true)
    expect(kinds()[0]).toContain(tx('reason.breakage'))
    fireEvent.change(screen.getByLabelText(tx('stock.move_kind')), { target: { value: 'transfer_in' } })
    fireEvent.change(screen.getByLabelText(tx('stock.warehouse')), { target: { value: shop.id } })
    await settle()
    expect(rowOf('Huile de table 5 L').textContent).toContain('+24')
    fireEvent.change(screen.getByLabelText(tx('stock.warehouse')), { target: { value: depot.id } })
    await settle()
    expect(main().textContent).toContain(tx('stock.no_moves'))
    fireEvent.change(screen.getByLabelText(tx('stock.move_kind')), { target: { value: 'transfer_out' } })
    await settle()
    expect(rowOf('Huile de table 5 L').textContent).toContain('−24')
    fireEvent.change(screen.getByLabelText(tx('stock.move_kind')), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText(tx('stock.warehouse')), { target: { value: '' } })
    await settle()
    check('stock › movements filtered')
  }, 90_000)
})

describe('import & prices', () => {
  it('imports pasted cells once the bad row is fixed', async () => {
    await openTab(tx('stock.tab_tools'))
    const box = screen.getByLabelText(tx('tools.paste'))
    const head = [tx('tools.col_name'), tx('tools.col_price_detail'), tx('tools.col_family'), tx('tools.col_stock')].join('\t')
    typeInto(box, `${head}\nBiscuits sablés 150 g\t4,50\tÉpicerie\t24\nConfiture d’abricot 450 g\tdix\tÉpicerie\t6`)
    expect(main().textContent).toContain(tx('tools.rows_header', { n: 2 }))
    fireEvent.click(screen.getByRole('button', { name: tx('tools.check') }))
    await settle()
    expect(main().textContent).toContain(tx('tools.bad_rows', { n: 1 }))
    expect(main().textContent).toContain(tx('import.err_bad_price'))
    // The wrong row is named by its row in the spreadsheet: the header is row 1.
    const bad = [...main().querySelectorAll('tbody tr')].find((r) => r.textContent?.includes('Confiture'))!
    expect(bad.querySelector('td')!.textContent).toBe('3')
    expect(screen.getByRole('button', { name: tx('tools.import_go', { n: 1 }) })).toHaveProperty('disabled', true)
    typeInto(box, `${head}\nBiscuits sablés 150 g\t4,50\tÉpicerie\t24\nConfiture d’abricot 450 g\t10\tÉpicerie\t6`)
    fireEvent.click(screen.getByRole('button', { name: tx('tools.check') }))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: tx('tools.import_go', { n: 2 }) }))
    await settle()
    const jam = (await api<any[]>('list_products', { p_org: org(), p_search: 'Confiture' }))
    expect(jam).toHaveLength(1)
    expect(Number(jam[0].price_detail)).toBe(10)
    expect(Number(jam[0].stock_total)).toBe(6)
    check('stock › import')
  }, 60_000)

  it('shows every new price before saving them, and refuses a change that breaks prices', async () => {
    fireEvent.click(screen.getByRole('tab', { name: tx('tools.prices') }))
    await settle()
    const drinks = (await api<any[]>('list_families', { p_org: org() })).find((f) => f.name === 'Boissons')
    const card = main()
    const change = card.querySelector(`input[aria-label="${tx('tools.change')}"]`)!
    fireEvent.change(within(card).getByLabelText(tx('catalog.family')), { target: { value: drinks.id } })
    typeInto(change, '10')
    fireEvent.change(within(card).getByLabelText(tx('tools.round')), { target: { value: '0.5' } })
    fireEvent.click(screen.getByRole('button', { name: tx('tools.see_prices') }))
    await settle()
    // Water 6,00 + 10 % = 6,60 → 6,50; its pack follows.
    const water = rowOf('Eau minérale 1,5 L')
    expect(water.textContent).toContain('6,00')
    expect(water.textContent).toContain('6,50')
    expect(water.textContent).toContain(tx('tools.packs_follow', { n: 1 }))
    expect(Number((await api<any[]>('list_products', { p_org: org(), p_search: 'Eau minérale' }))[0].price_detail)).toBe(6)
    const changing = (await api('bulk_price_change', { p_org: org(), p_change: { family_id: drinks.id, levels: ['detail', 'demi_gros', 'gros'], mode: 'percent', value: 10, round: 0.5 } })).changed
    fireEvent.click(screen.getByRole('button', { name: tx('tools.prices_apply', { n: changing }) }))
    await settle()
    expect(Number((await api<any[]>('list_products', { p_org: org(), p_search: 'Eau minérale' }))[0].price_detail)).toBe(6.5)
    // Only retail down by 50 %: wholesale would be above retail. Shown, and nothing can be saved.
    for (const l of ['demi_gros', 'gros']) fireEvent.click(within(card).getByRole('switch', { name: tx(`level.${l}`) }))
    typeInto(change, '-50')
    fireEvent.click(screen.getByRole('button', { name: tx('tools.see_prices') }))
    await settle()
    expect(main().textContent).toContain(tx('err.price_levels_order'))
    const save = [...main().querySelectorAll('button')].find((b) => b.textContent?.startsWith(tx('tools.prices_apply', { n: 0 }).split(' ')[0]))!
    expect(save).toHaveProperty('disabled', true)
    check('stock › prices')
  }, 60_000)
})

describe('on a phone', () => {
  it('keeps every wide table in its own scrolling box, with the secondary columns stepped aside', async () => {
    for (const tab of ['stock.tab_levels', 'stock.tab_products', 'stock.tab_moves', 'stock.tab_count']) {
      await openTab(tx(tab))
      const tables = [...main().querySelectorAll('table')]
      // The counts tab has a table once a count was applied; the demo has none yet.
      if (tab !== 'stock.tab_count') expect(tables.length, tab).toBeGreaterThan(0)
      for (const table of tables) {
        // Inside a box that scrolls sideways by itself.
        expect(table.closest('.overflow-x-auto, .overflow-auto'), tab).not.toBeNull()
        // No width forced on a phone: only from the small-screen size up.
        expect([...table.classList].filter((c) => c.startsWith('min-w-')), tab).toEqual([])
        // What stays on a phone: four columns at most, beside the action buttons.
        const head = [...table.querySelectorAll('thead th')].filter((th) => !th.classList.contains('hidden') && th.textContent)
        expect(head.length, `${tab}: ${head.map((h) => h.textContent).join(', ')}`).toBeLessThanOrEqual(4)
      }
    }
    // Each place's quantity is still there for the phone, under the name.
    await openTab(tx('stock.tab_levels'))
    const { shop } = await places()
    expect(rowOf('Sucre pain 2 kg').querySelector('td .sm\\:hidden')!.textContent).toContain(shop.name)
  }, 60_000)
})

describe('a caissier', () => {
  it('sees no cost, stock value or margin anywhere on the stock screen', async () => {
    await enterAs('caissier')
    await open('stock')
    const words = [tx('stock.value'), tx('catalog.cost'), tx('count.value'), tx('count.value_gap'), tx('stock.value_sub'), 'Marge']
    const clean = (where: string) => {
      const text = main().textContent ?? ''
      for (const w of words) expect(text, `${where}: ${w}`).not.toContain(w)
      for (const d of dialogs()) for (const w of words) expect(d.textContent, `${where} (dialog): ${w}`).not.toContain(w)
    }
    // The list, and a product's details.
    clean('levels')
    fireEvent.click(rowOf('Huile de table 5 L'))
    await settle()
    expect(dialogs()).toHaveLength(1)
    clean('product details')
    await closeDialogs()
    // The products and their prices, without the cost column.
    await openTab(tx('stock.tab_products'))
    expect([...main().querySelectorAll('thead th')].map((th) => th.textContent)).not.toContain(tx('catalog.cost'))
    // The count: the open count, then an applied one.
    await openTab(tx('stock.tab_count'))
    clean('counts')
    const open1 = screen.queryAllByRole('button', { name: tx('count.continue') })[0]
    if (open1) {
      fireEvent.click(open1)
      await settle()
      clean('count sheet')
      fireEvent.click(screen.getByRole('button', { name: tx('count.keep_draft') }))
      await settle()
    }
    const past = document.querySelector<HTMLElement>('main tr.cursor-pointer')
    if (past) {
      fireEvent.click(past)
      await settle()
      clean('applied count')
      await closeDialogs()
    }
    // Labels; and no import or export tab at all.
    await openTab(tx('stock.tab_labels'))
    clean('labels')
    expect(screen.queryByRole('tab', { name: tx('stock.tab_tools') })).toBeNull()
    check('caissier › stock')
  }, 90_000)
})
