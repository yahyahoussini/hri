// @vitest-environment jsdom
// Stock & products by clicking: a product created from a scan, a product sent over by the till,
// a small stock count applied, labels for a sheet, and a catalogue imported from pasted cells.
import { beforeAll, describe, expect, it } from 'vitest'
import { createEvent } from '@testing-library/react'
import { withCheckDigit } from '../src/lib/barcode'
import { api, check, dialogs, enterAs, fireEvent, mountApp, open, openTab, org, screen, settle, topDialog, tx, typeInto, waitFor, watchPage, within } from './ui_helpers'

watchPage()
beforeAll(async () => { mountApp(); await enterAs('owner') }, 180_000)

/** A USB scanner: the digits typed very fast, then Enter, wherever the cursor is. */
async function scan(code: string) {
  // Each key carries a scanner's own time (8 ms apart), not the time this test happens to reach it.
  let at = createEvent.keyDown(document.body, { key: 'Shift' }).timeStamp
  for (const key of [...code, 'Enter']) {
    const e = createEvent.keyDown(document.body, { key })
    Object.defineProperty(e, 'timeStamp', { value: (at += 8) })
    fireEvent(document.body, e)
  }
  await settle()
}
const WATER = '6111000000106'       // Eau minérale 1,5 L
const WATER_PACK = '6112000000103'  // its pack of 6
const product = async (code: string) => api('find_barcode', { p_org: org(), p_code: code })

describe('products enter by their barcode', () => {
  it('opens the new-product form with the scanned code, and saves the product', async () => {
    await open('stock')
    const code = withCheckDigit('611987654321')
    await scan(code)
    expect(dialogs()).toHaveLength(1)
    const d = topDialog()
    expect(d.textContent).toContain(code)
    typeInto(within(d).getByLabelText(tx('catalog.name')), 'Biscuits fourrés 200 g')
    typeInto(within(d).getByLabelText(tx('level.detail')), '6,50')
    fireEvent.click(within(d).getByRole('button', { name: tx('common.save') }))
    await settle()
    expect(dialogs()).toHaveLength(0)
    const hit = await product(code)
    expect(hit).toMatchObject({ found: true, name: 'Biscuits fourrés 200 g' })
    // Scanning it again opens the product itself, not a new one.
    await scan(code)
    expect(within(topDialog()).getByLabelText(tx('catalog.name'))).toHaveProperty('value', 'Biscuits fourrés 200 g')
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await settle()
    check('stock › product from a scan')
  }, 60_000)

  it('refuses a code another product holds, naming that product', async () => {
    fireEvent.click(screen.getAllByRole('button', { name: tx('stock.new_product') })[0])
    await settle()
    const d = topDialog()
    const field = within(d).getByPlaceholderText(tx('catalog.barcode_ph'))
    typeInto(field, WATER)
    fireEvent.keyDown(field, { key: 'Enter' })
    await settle()
    expect(d.textContent).toContain(tx('catalog.code_taken', { code: WATER, product: 'Eau minérale 1,5 L' }))
    fireEvent.click(within(d).getByLabelText('×'))
    await settle()
  }, 60_000)

  it('takes over a code the till did not know', async () => {
    const code = withCheckDigit('611987654322')
    await open('dashboard')
    sessionStorage.setItem('hri.scan.new', code)
    await open('stock')
    expect(sessionStorage.getItem('hri.scan.new')).toBeNull()
    expect(dialogs()).toHaveLength(1)
    expect(topDialog().textContent).toContain(code)
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await settle()
  }, 60_000)
})

describe('a stock count', () => {
  it('offers the open count instead of a second one, counts by scanning and typing, keeps the draft, then applies it', async () => {
    await openTab(tx('stock.tab_count'))
    check('stock › count')
    const drinks = (await api<any[]>('list_families', { p_org: org() })).find((f) => f.name === 'Boissons')
    const before = (await api('list_inventory_counts', { p_org: org() })).drafts.length
    // The demo already counts the drinks of the shop: starting again offers that count, and starts none.
    fireEvent.change(screen.getByLabelText(tx('catalog.family')), { target: { value: drinks.id } })
    fireEvent.click(screen.getByRole('button', { name: tx('count.start') }))
    await settle()
    expect(topDialog().textContent).toContain(tx('count.already_open'))
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('count.continue_open') }))
    await settle()
    expect((await api('list_inventory_counts', { p_org: org() })).drafts.length).toBe(before)
    // The sheet shows each product's own code, never its pack's.
    fireEvent.click(screen.getByRole('tab', { name: tx('count.view_all') }))
    const codes = [...document.querySelectorAll('main [data-code]')].map((e) => e.textContent)
    expect(codes).toContain(WATER)
    expect(codes).not.toContain(WATER_PACK)
    expect(codes.every((c) => c!.startsWith('61110000'))).toBe(true)
    // Start over on the water: emptied, then two bottles and a pack of 6 scanned.
    const water = screen.getByLabelText(tx('count.qty_of', { product: 'Eau minérale 1,5 L' }))
    typeInto(water, '')
    fireEvent.blur(water)
    await settle()
    await scan(WATER)
    await scan(WATER)
    await scan(WATER_PACK)
    const milk = screen.getByLabelText(tx('count.qty_of', { product: 'Lait UHT 1 L' }))
    typeInto(milk, '50')
    fireEvent.blur(milk)
    await settle()
    check('stock › count sheet')

    const { drafts } = await api('list_inventory_counts', { p_org: org() })
    const mine = drafts.find((d: any) => d.family_id === drinks.id)
    const sheet = await api('get_count_draft', { p_org: org(), p_draft: mine.id })
    const line = (name: string) => sheet.products.find((p: any) => p.name === name)
    expect(Number(line('Eau minérale 1,5 L').counted_qty)).toBe(8)
    expect(Number(line('Lait UHT 1 L').counted_qty)).toBe(50)

    // The draft survives leaving the screen.
    fireEvent.click(screen.getByRole('button', { name: tx('count.keep_draft') }))
    await settle()
    // Every product of the shop overlaps the drinks: offered the open count again. Another family may start.
    fireEvent.change(screen.getByLabelText(tx('catalog.family')), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: tx('count.start') }))
    await settle()
    expect(topDialog().textContent).toContain(tx('count.already_open'))
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('common.cancel') }))
    await settle()
    const grocery = (await api<any[]>('list_families', { p_org: org() })).find((f) => f.name === 'Épicerie')
    fireEvent.change(screen.getByLabelText(tx('catalog.family')), { target: { value: grocery.id } })
    fireEvent.click(screen.getByRole('button', { name: tx('count.start') }))
    await settle()
    expect(dialogs()).toHaveLength(0)
    expect(document.querySelector('main')!.textContent).toContain('Épicerie')
    fireEvent.click(screen.getByRole('button', { name: tx('count.keep_draft') }))
    await settle()
    expect((await api('list_inventory_counts', { p_org: org() })).drafts.length).toBe(before + 1)

    const again = screen.getAllByRole('button', { name: tx('count.continue') })
    expect(again.length).toBeGreaterThanOrEqual(2)
    const row = [...document.querySelectorAll<HTMLElement>('main .rounded-btn.border')].find((e) => e.textContent?.includes('Boissons'))!
    fireEvent.click(within(row).getByRole('button', { name: tx('count.continue') }))
    await settle()
    fireEvent.click(screen.getByRole('tab', { name: tx('count.view_done') }))
    expect(screen.getByLabelText(tx('count.qty_of', { product: 'Lait UHT 1 L' }))).toHaveProperty('value', '50')

    fireEvent.click(screen.getByRole('button', { name: tx('count.apply') }))
    await settle()
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('count.apply_confirm') }))
    await settle()
    const shop = (await api('stock_overview', { p_org: org() }))
    const place = shop.warehouses.find((w: any) => w.kind === 'shop').id
    const waterNow = shop.products.find((p: any) => p.name === 'Eau minérale 1,5 L')
    expect(Number(waterNow.stock[place])).toBe(8)
    const { history } = await api('list_inventory_counts', { p_org: org() })
    expect(history.length).toBeGreaterThanOrEqual(1)
    // The applied count is in the history, and opens line by line.
    fireEvent.click(document.querySelector<HTMLElement>('main tr.cursor-pointer')!)
    await settle()
    expect(topDialog().textContent).toContain('Lait UHT 1 L')
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await settle()
    check('stock › count applied')
    // The grocery count is thrown away again, so the other tests start from the demo as it was.
    const left = (await api('list_inventory_counts', { p_org: org() })).drafts.find((d: any) => d.family_id === grocery.id)
    await api('discard_count_draft', { p_org: org(), p_draft: left.id })
  }, 120_000)
})

describe('labels', () => {
  it('puts scanned products on an A4 sheet with name, price and bars', async () => {
    await openTab(tx('stock.tab_labels'))
    await scan(WATER)
    await scan(WATER)
    const sheet = document.querySelector('.print-sheet')!
    expect(sheet).toBeTruthy()
    expect(sheet.querySelectorAll('.label')).toHaveLength(2)
    expect(sheet.textContent).toContain('Eau minérale 1,5 L')
    expect(sheet.textContent).toContain('6,00')
    expect(sheet.querySelector(`svg[aria-label="${WATER}"] path`)).toBeTruthy()
    fireEvent.change(screen.getByLabelText(tx('labels.size')), { target: { value: 'shelf' } })
    await settle()
    expect(document.querySelectorAll('.print-sheet .label')).toHaveLength(2)
    check('stock › labels')
  }, 60_000)
})

describe('catalogue tools', () => {
  it('shows what is wrong with a pasted row, then imports the fixed cells', async () => {
    await openTab(tx('stock.tab_tools'))
    const box = screen.getByLabelText(tx('tools.paste'))
    const head = [tx('tools.col_barcode'), tx('tools.col_name'), tx('tools.col_price_detail'), tx('tools.col_family')].join('\t')
    const code = withCheckDigit('611987654323')
    typeInto(box, `${head}\n${code}\tCafé moulu 250 g\tdouze\tÉpicerie\n\tPâtes 500 g\t5,50\tÉpicerie`)
    fireEvent.click(screen.getByRole('button', { name: tx('tools.check') }))
    await settle()
    expect(document.body.textContent).toContain(tx('import.err_bad_price'))
    expect(screen.getByRole('button', { name: tx('tools.import_go', { n: 1 }) })).toHaveProperty('disabled', true)
    typeInto(box, `${head}\n${code}\tCafé moulu 250 g\t24\tÉpicerie\n\tPâtes 500 g\t5,50\tÉpicerie`)
    fireEvent.click(screen.getByRole('button', { name: tx('tools.check') }))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: tx('tools.import_go', { n: 2 }) }))
    await settle()
    expect(await product(code)).toMatchObject({ found: true, name: 'Café moulu 250 g' })
    await waitFor(async () => expect((await api<any[]>('list_products', { p_org: org(), p_search: 'Pâtes 500 g' })).length).toBe(1))
    check('stock › import')
  }, 60_000)
})
