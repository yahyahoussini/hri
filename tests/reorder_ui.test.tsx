// @vitest-environment jsdom
//
// The orders to suppliers (Achats › Commandes), used by clicking on the real screens against the demo shop: the
// dashboard's "À commander" opens the orders; the gérant chooses the Grossiste, gets its products under the alert
// level with the program's quantities, changes one, adds others (one by its pack), saves BC-<year>-0003; its paper
// shows the shop, the supplier, the codes and the packs, with prices only when the switch says so; WhatsApp gets
// the order's text for the supplier's number and nothing goes until the link is pressed; the demo's sent order is
// received in two deliveries through the usual delivery form; a short delivery is closed; the paper reads in
// Arabic, right to left; a sent order is cancelled; a caissier never sees the screen. The product form names a
// product’s usual supplier.
import { beforeAll, describe, expect, it } from 'vitest'
import { orderQtyText, orderText } from '../src/screens/purchases/orderText'
import {
  api, check, dialogs, enterAs, fireEvent, mountApp, navLabels, open, openTab, org, screen, setTestLang, settle, sleep, topDialog, tx, typeInto,
  waitFor, watchPage, within,
} from './ui_helpers'

watchPage()

/** "1 234,50 DH" (any thousands mark) → 1234.5 */
const amount = (text: string | null | undefined) => Number(String(text ?? '').replace(/[^\d,-]/g, '').replace(',', '.'))
const editor = () => screen.getByTestId('order-editor')
const edLine = (name: string) => editor().querySelector<HTMLElement>(`[data-order-line="${name}"]`)
const suppliers = () => api<any[]>('list_suppliers', { p_org: org() })
const supplierId = async (name: string) => (await suppliers()).find((x) => x.name === name).id as string
const orders = () => api<any[]>('list_supplier_orders', { p_org: org(), p_filter: {} })
const orderBy = async (number: string) => api('get_supplier_order', { p_org: org(), p_order: (await orders()).find((x) => x.number === number).id })
const orderRow = (number: string) => document.querySelector<HTMLElement>(`main tr[data-order="${number}"]`)!
const sheet = () => topDialog().querySelector<HTMLElement>('[data-sheet="order"]')!
const printCopy = () => document.querySelector<HTMLElement>('.offer-print [data-sheet="order"]')
const sheetLine = (root: HTMLElement, name: string) => root.querySelector<HTMLElement>(`[data-line="${name}"]`)!
const stockOf = async (name: string) => Number((await api<any[]>('list_products', { p_org: org(), p_search: null, p_include_inactive: false }))
  .find((p) => p.name === name).stock_total)
/** Opens an order of the list (its paper), whatever was open before. */
const openOrder = async (number: string) => {
  await waitFor(() => expect(orderRow(number)).toBeTruthy())
  fireEvent.click(orderRow(number))
  await settle()
  await waitFor(() => expect(topDialog().querySelector('[data-number]')?.textContent).toBe(number))
}
/** jsdom cannot open another site: the WhatsApp link's own click still runs, its navigation does not. */
const noNavigation = (e: MouseEvent) => { if ((e.target as HTMLElement).closest?.('a[href^="https://wa.me/"]')) e.preventDefault() }

let year = 0
let made = ''        // the order made here: BC-<year>-0003
beforeAll(async () => {
  (window as unknown as { print: () => void }).print = () => {}
  document.addEventListener('click', noNavigation, true)
  mountApp()
  await enterAs('gerant')
  year = Number(String((await orders())[0].number).slice(3, 7))
}, 180_000)

describe('preparing an order, as the gérant', () => {
  it('opens the orders from the dashboard’s "À commander", with the two suppliers that have something to order', async () => {
    const ov = await api('reorder_overview', { p_org: org() })
    expect(ov.alert_suppliers).toBe(2)
    const quick = await waitFor(() => { const b = document.querySelector<HTMLElement>('[data-quick-tab="orders"]'); expect(b).toBeTruthy(); return b! })
    expect(quick.textContent).toBe(tx('reorder.q_order', { n: 2 }))
    fireEvent.click(quick)
    await settle()
    expect(screen.getByRole('tab', { name: tx('purchases.tab_orders') }).getAttribute('aria-selected')).toBe('true')
    check('Achats › Commandes')
    const chips = [...document.querySelectorAll<HTMLElement>('[data-supplier-chip]')]
    expect(chips.map((c) => c.getAttribute('data-supplier-chip')).sort()).toEqual([await supplierId('Distribution Atlas'), await supplierId('Grossiste Central Derb Omar')].sort())
    // The demo's two orders are in the list: one sent, one draft.
    expect(orderRow(`BC-${year}-0001`).textContent).toContain(tx('reorder.status.sent'))
    expect(orderRow(`BC-${year}-0002`).textContent).toContain(tx('reorder.status.draft'))
  }, 90_000)

  it('proposes the Grossiste’s products under their alert level, with the quantity, the pace and the last price', async () => {
    const central = await supplierId('Grossiste Central Derb Omar')
    fireEvent.change(screen.getByLabelText(tx('reorder.choose_supplier')), { target: { value: central } })
    await settle()
    const sug = await api('reorder_suggest', { p_org: org(), p_supplier: central, p_days: 7 })
    const proposed = (sug.lines as any[]).filter((l) => l.suggested)
    expect(proposed.map((l) => l.name).sort()).toEqual(['Concentré de tomate 400 g', 'Riz 1 kg'])
    const shown = [...editor().querySelectorAll<HTMLElement>('[data-order-line]')].map((e) => e.getAttribute('data-order-line'))
    expect(shown.sort()).toEqual(['Concentré de tomate 400 g', 'Riz 1 kg'])
    for (const l of proposed) {
      const el = edLine(l.name)!
      expect((within(el).getByLabelText(tx('reorder.qty_of', { name: l.name })) as HTMLInputElement).value, l.name).toBe(String(Number(l.qty)))
      expect(amount(el.querySelector('[data-amount]')?.textContent), l.name).toBeCloseTo(Number(l.amount), 2)
      expect(el.textContent, l.name).toContain(tx('reorder.why_alert', { min: String(Number(l.min_stock)) }))
      expect(el.querySelector('[data-line-info]')?.textContent, l.name).toMatch(new RegExp(tx('reorder.per_week', { qty: 'X' }).split('X')[0]))
    }
    // Its other products are one tap away; the ones on the sent order show what is already ordered.
    expect(editor().querySelector('[data-other="Sucre granulé 1 kg"]')).toBeTruthy()
    check('Achats › Commandes › préparer')
  }, 60_000)

  it('takes a changed quantity, a product found by its name and another by its pack, then saves BC-<year>-0003', async () => {
    const central = await supplierId('Grossiste Central Derb Omar')
    const sug = await api('reorder_suggest', { p_org: org(), p_supplier: central, p_days: 7 })
    const rice = (sug.lines as any[]).find((l) => l.name === 'Riz 1 kg')
    typeInto(within(edLine('Riz 1 kg')!).getByLabelText(tx('reorder.qty_of', { name: 'Riz 1 kg' })), '40')
    expect(amount(edLine('Riz 1 kg')!.querySelector('[data-amount]')?.textContent)).toBeCloseTo(40 * Number(rice.unit_cost), 2)
    // By its name: one unit to start with.
    typeInto(within(editor()).getByLabelText(tx('reorder.add_product')), 'semoule')
    fireEvent.click(editor().querySelector<HTMLElement>('[data-add="Semoule fine 1 kg"]')!)
    expect((within(edLine('Semoule fine 1 kg')!).getByLabelText(tx('reorder.qty_of', { name: 'Semoule fine 1 kg' })) as HTMLInputElement).value).toBe('1')
    // From the supplier's other products: it comes in its sack of 10.
    fireEvent.click(editor().querySelector<HTMLElement>('[data-other="Sucre granulé 1 kg"]')!)
    const sack = edLine('Sucre granulé 1 kg')!
    expect(sack.querySelector('[data-units]')?.textContent).toContain('10')
    // A quantity of nothing cannot be saved.
    typeInto(within(sack).getByLabelText(tx('reorder.qty_of', { name: 'Sucre granulé 1 kg' })), '0')
    expect(sack.textContent).toContain(tx('reorder.qty_needed'))
    expect(within(editor()).getByRole('button', { name: tx('reorder.save') }).hasAttribute('disabled')).toBe(true)
    typeInto(within(sack).getByLabelText(tx('reorder.qty_of', { name: 'Sucre granulé 1 kg' })), '2')
    const wanted = new Date(Date.now() + 5 * 86_400_000)
    const wantedDay = `${wanted.getFullYear()}-${String(wanted.getMonth() + 1).padStart(2, '0')}-${String(wanted.getDate()).padStart(2, '0')}`
    typeInto(within(editor()).getByLabelText(tx('reorder.wanted')), wantedDay)
    typeInto(within(editor()).getByLabelText(tx('common.note')), 'Livrer au dépôt le matin')
    fireEvent.click(within(editor()).getByRole('switch', { name: tx('reorder.show_prices') }))
    const shownTotal = amount(editor().querySelector('[data-total]')?.textContent)
    fireEvent.click(within(editor()).getByRole('button', { name: tx('reorder.save') }))
    await settle()
    made = `BC-${year}-0003`
    await waitFor(() => expect(topDialog()?.querySelector('[data-number]')?.textContent).toBe(made))
    const o = await orderBy(made)
    expect(o).toMatchObject({ status: 'draft', note: 'Livrer au dépôt le matin', wanted_date: wantedDay, show_prices: true, days_cover: 7 })
    expect(o.supplier.name).toBe('Grossiste Central Derb Omar')
    const got = Object.fromEntries((o.lines as any[]).map((l) => [l.name, [Number(l.packs ?? 0), Number(l.qty)]]))
    expect(got).toMatchObject({ 'Riz 1 kg': [0, 40], 'Semoule fine 1 kg': [0, 1], 'Sucre granulé 1 kg': [2, 20] })
    expect(Number(o.total)).toBeCloseTo(shownTotal, 2)
    // Nothing went to the supplier by itself.
    expect(o.sent_at).toBeNull()
    expect(orderRow(made).textContent).toContain(tx('reorder.status.draft'))
  }, 90_000)

  it('shows the paper with the shop, the supplier, the codes and the packs; the prices only when the switch says so', async () => {
    const o = await orderBy(made)
    for (const root of [sheet(), printCopy()!]) {
      expect(root.querySelector('[data-shop]')?.textContent).toBe(o.shop.name)
      expect(root.querySelector('[data-number]')?.textContent).toBe(made)
      expect(root.querySelector('[data-supplier]')?.textContent).toBe('Grossiste Central Derb Omar')
      expect(!!root.querySelector('[data-ice]')).toBe(!!o.shop.ice)
      for (const l of o.lines as any[]) {
        expect(sheetLine(root, l.name).querySelector('[data-qty]')?.textContent, l.name).toBe(orderQtyText(l, 'fr'))
        expect(sheetLine(root, l.name).querySelector('[data-code]')?.textContent, l.name).toBe(l.supplier_ref || l.barcode || '—')
      }
      expect(root.querySelector('[data-total]')).toBeTruthy()
      expect(root.querySelector('[data-note]')?.textContent).toBe('Livrer au dépôt le matin')
      expect(root.querySelector('[data-wanted]')).toBeTruthy()
    }
    // The sack's own barcode, and "2 × Sac ×10 (20)".
    const sugar = (o.lines as any[]).find((l) => l.name === 'Sucre granulé 1 kg')
    expect(sugar.barcode).toMatch(/^6112/)
    expect(orderQtyText(sugar, 'fr')).toMatch(/^2 × .+ \(20\)$/)
    // Prices off: no price, no total, on the screen and on the paper.
    fireEvent.click(within(topDialog()).getByRole('switch', { name: tx('reorder.show_prices') }))
    for (const root of [sheet(), printCopy()!]) {
      expect(root.querySelector('[data-total]')).toBeNull()
      expect(root.querySelectorAll('thead th')).toHaveLength(3)
    }
    check(`Commande ${made}`)
  }, 60_000)

  it('hands WhatsApp the order’s text for the supplier’s number, and marks it sent only when the link is pressed', async () => {
    const o = await orderBy(made)
    const link = screen.getByTestId('order-wa') as HTMLAnchorElement
    expect(link.href.startsWith('https://wa.me/212522445566?text=')).toBe(true)
    const text = decodeURIComponent(link.href.slice(link.href.indexOf('?text=') + 6))
    expect(text).toBe(orderText(o, 'fr', false))
    expect(text.split('\n')[0]).toBe(`*${tx('reorder.paper_title')} ${made}*`)
    expect(text).toContain(`• Sucre granulé 1 kg : ${orderQtyText((o.lines as any[]).find((l) => l.name === 'Sucre granulé 1 kg'), 'fr')}`)
    expect(text).not.toContain('DH')
    expect((await orderBy(made)).status).toBe('draft')
    fireEvent.click(link)
    await settle()
    await waitFor(async () => expect(await orderBy(made)).toMatchObject({ status: 'sent', sent_via: 'whatsapp' }))
    await waitFor(() => expect(topDialog().textContent).toContain(tx('reorder.sent_wa_on', { date: '' }).trim().split(' ')[0]))
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await settle()
  }, 60_000)

  it('marks a draft sent when it is printed', async () => {
    const number = `BC-${year}-0002`
    await openOrder(number)
    expect((await orderBy(number)).status).toBe('draft')
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('reorder.print') }))
    await waitFor(async () => expect(await orderBy(number)).toMatchObject({ status: 'sent', sent_via: 'print' }))
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await settle()
  }, 60_000)
})

describe('receiving an order', () => {
  it('fills the usual delivery form with what was ordered; a short delivery leaves the order received in part', async () => {
    const number = `BC-${year}-0001`
    const before = await orderBy(number)
    const flourBefore = await stockOf('Farine 5 kg')
    await openOrder(number)
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('reorder.receive') }))
    await settle()
    let d = topDialog()
    expect(d.textContent).toContain(tx('reorder.receive_title', { number }))
    const lines = [...d.querySelectorAll<HTMLElement>('[data-line]')]
    expect(lines).toHaveLength(before.lines.length)
    for (const l of before.lines as any[]) {
      const el = d.querySelector<HTMLElement>(`[data-line="${l.product_id}"]`)!
      const want = l.packaging_id ? Number(l.packs) : Number(l.qty)
      expect((within(el).getByLabelText(tx('purchases.qty')) as HTMLInputElement).value, l.name).toBe(String(want))
      expect((within(el).getByLabelText(tx('purchases.unit_or_pack')) as HTMLSelectElement).value, l.name).toBe(l.packaging_id ?? '')
    }
    // The flour came short: 6 of 10.
    const flour = (before.lines as any[]).find((l) => l.name === 'Farine 5 kg')
    typeInto(within(d.querySelector<HTMLElement>(`[data-line="${flour.product_id}"]`)!).getByLabelText(tx('purchases.qty')), '6')
    fireEvent.click(within(d).getByRole('button', { name: tx('purchases.receive_confirm') }))
    await settle()
    await waitFor(async () => expect((await orderBy(number)).status).toBe('partial'))
    expect(await stockOf('Farine 5 kg')).toBe(flourBefore + 6)
    // The order shows what came and what is missing.
    await waitFor(() => expect(topDialog()?.querySelector('[data-testid="order-progress"]')).toBeTruthy())
    d = topDialog()
    expect(d.querySelector('[data-progress="Farine 5 kg"]')?.textContent).toContain('4')
    check(`Commande ${number} reçue en partie`)
  }, 90_000)

  it('receives the rest the same way: the form holds only what is missing', async () => {
    const number = `BC-${year}-0001`
    const flourBefore = await stockOf('Farine 5 kg')
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('reorder.receive') }))
    await settle()
    const d = topDialog()
    const lines = [...d.querySelectorAll<HTMLElement>('[data-line]')]
    expect(lines).toHaveLength(1)
    expect((within(lines[0]).getByLabelText(tx('purchases.qty')) as HTMLInputElement).value).toBe('4')
    fireEvent.click(within(d).getByRole('button', { name: tx('purchases.receive_confirm') }))
    await settle()
    await waitFor(async () => expect(await orderBy(number)).toMatchObject({ status: 'received', missing_lines: 0, closed_short: false }))
    const o = await orderBy(number)
    expect(o.deliveries).toHaveLength(2)
    expect(await stockOf('Farine 5 kg')).toBe(flourBefore + 4)
    await waitFor(() => expect(topDialog()?.querySelector('[data-testid="order-progress"]')).toBeTruthy())
    expect(within(topDialog()).queryByRole('button', { name: tx('reorder.receive') })).toBeNull()
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await settle()
    expect(orderRow(number)).toBeFalsy()     // no longer open; it is under "Toutes"
  }, 90_000)

  it('closes an order whose rest will not come', async () => {
    await openOrder(made)
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('reorder.receive') }))
    await settle()
    const d = topDialog()
    const o = await orderBy(made)
    const rice = (o.lines as any[]).find((l) => l.name === 'Riz 1 kg')
    typeInto(within(d.querySelector<HTMLElement>(`[data-line="${rice.product_id}"]`)!).getByLabelText(tx('purchases.qty')), '30')
    fireEvent.click(within(d).getByRole('button', { name: tx('purchases.receive_confirm') }))
    await settle()
    await waitFor(async () => expect((await orderBy(made)).status).toBe('partial'))
    await waitFor(() => expect(within(topDialog()).getByRole('button', { name: tx('reorder.close') })).toBeTruthy())
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('reorder.close') }))
    await settle()
    await waitFor(async () => expect(await orderBy(made)).toMatchObject({ status: 'received', closed_short: true, missing_lines: 1 }))
    await waitFor(() => expect(topDialog().textContent).toContain(tx('reorder.closed_short')))
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await settle()
    fireEvent.click(screen.getByRole('tab', { name: tx('reorder.filter_all') }))
    await settle()
    expect(orderRow(made).textContent).toContain(tx('reorder.closed_short'))
    check('Achats › Commandes › toutes')
  }, 90_000)
})

describe('in Arabic', () => {
  it('writes the paper and the WhatsApp text in Arabic, right to left', async () => {
    fireEvent.click(within(document.querySelector('aside') as HTMLElement).getByRole('button', { name: 'ع' }))
    setTestLang('ar')
    await settle()
    const number = `BC-${year}-0002`
    await openOrder(number)
    const o = await orderBy(number)
    for (const root of [sheet(), printCopy()!]) {
      expect(root.getAttribute('dir')).toBe('rtl')
      expect(root.textContent).toContain('سند الطلب')
    }
    const first = (o.lines as any[])[0]
    expect(sheetLine(sheet(), first.name).querySelector('[data-name]')?.textContent).toBe(first.name_ar)
    const link = screen.getByTestId('order-wa') as HTMLAnchorElement
    const text = decodeURIComponent(link.href.slice(link.href.indexOf('?text=') + 6))
    expect(text).toBe(orderText(o, 'ar', false))
    expect(text.split('\n')[0]).toBe(`*سند الطلب ${number}*`)
    check(`الطلبية ${number}`)
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await settle()
    setTestLang('fr')
    fireEvent.click(within(document.querySelector('aside') as HTMLElement).getByRole('button', { name: 'FR' }))
    await settle()
  }, 60_000)
})

describe('cancelling an order', () => {
  it('asks once, keeps the order in the list as cancelled, and offers no WhatsApp for it', async () => {
    const number = `BC-${year}-0002`
    await openOrder(number)
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('reorder.cancel_order') }))
    expect(topDialog().textContent).toContain(tx('reorder.cancel_confirm', { number }))
    expect((await orderBy(number)).status).toBe('sent')
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('reorder.cancel_yes') }))
    await settle()
    await waitFor(async () => expect((await orderBy(number)).status).toBe('cancelled'))
    await waitFor(() => expect(screen.queryByTestId('order-wa')).toBeNull())
    expect(within(topDialog()).queryByRole('button', { name: tx('reorder.receive') })).toBeNull()
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await settle()
    expect(orderRow(number).textContent).toContain(tx('reorder.status.cancelled'))
  }, 60_000)
})

describe('the usual supplier on the product form', () => {
  it('lets the gérant name it, and the product then shows in that supplier’s order', async () => {
    await open('stock')
    await openTab(tx('stock.tab_products'))
    const row = [...document.querySelectorAll<HTMLElement>('main tbody tr')].find((r) => r.textContent?.includes('Eau de javel 1 L'))!
    fireEvent.click(row)
    await settle()
    const d = topDialog()
    const field = within(d).getByTestId('usual-supplier')
    const central = await supplierId('Grossiste Central Derb Omar')
    fireEvent.change(within(field).getByLabelText(tx('reorder.usual_supplier')), { target: { value: central } })
    typeInto(within(field).getByLabelText(tx('reorder.supplier_ref')), 'GC-JV1')
    fireEvent.click(within(d).getByRole('button', { name: tx('common.save') }))
    await settle()
    await waitFor(() => expect(dialogs()).toHaveLength(0))
    const p = (await api<any[]>('list_products', { p_org: org(), p_search: null, p_include_inactive: false })).find((x) => x.name === 'Eau de javel 1 L')
    expect(await api('product_supplier', { p_org: org(), p_product: p.id })).toMatchObject({ supplier_id: central, supplier_ref: 'GC-JV1' })
    const sug = await api('reorder_suggest', { p_org: org(), p_supplier: central, p_days: 7 })
    expect((sug.lines as any[]).find((l) => l.product_id === p.id)).toMatchObject({ source: 'usual', supplier_ref: 'GC-JV1' })
    check('Stock › produit')
  }, 60_000)
})

describe('as a caissier', () => {
  it('sees no buying screen and no "À commander"', async () => {
    await enterAs('caissier')
    expect(navLabels()).not.toContain(tx('nav.purchases'))
    expect(document.querySelector('[data-quick-tab="orders"]')).toBeNull()
    await sleep(10)
  }, 120_000)
})
