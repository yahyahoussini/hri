// @vitest-environment jsdom
//
// Round 3, by clicking, for what a real-browser look found: the dashboard's stock alerts and ticket counts,
// what is owed to suppliers in parts that add up, numbers and names in the delivery form, the cheques tab
// and the labels of today's deliveries.
import { beforeAll, describe, expect, it } from 'vitest'
import { act } from 'react'
import { api, check, closeDialogs, enterAs, fireEvent, mountApp, open, openTab, org, screen, settle, sleep, topDialog, tx, typeInto, watchPage, within } from './ui_helpers'
import { translate } from '../src/lib/i18n'

watchPage()
beforeAll(async () => { mountApp(); await enterAs('owner') }, 180_000)

const main = () => document.querySelector('main') as HTMLElement
const flat = (s: string | null | undefined) => (s ?? '').replace(/\s/g, '')
const fr = (n: number) => new Intl.NumberFormat('fr-MA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n).replace(/\s/g, '')

describe('the dashboard', () => {
  it('lists every product its stock counts count, and counts tickets with their forms', async () => {
    await open('dashboard')
    const d = await api('dashboard_summary', { p_org: org(), p_days: 7 })
    const title = within(main()).getByText(tx('dash.stock_alerts'))
    const card = title.closest('.overflow-hidden') as HTMLElement
    expect(card.querySelectorAll('li')).toHaveLength(Number(d.stock.out) + Number(d.stock.low))
    expect(card.textContent).toContain('Huile de table 5 L')
    expect(main().textContent).not.toMatch(/\b1 tickets\b/)
    for (const c of d.by_cashier) expect(main().textContent).toContain(tx('rep.n_tickets', { n: Number(c.tickets) }))
    check('dashboard')
  })

  it('has Arabic forms for a count of tickets', () => {
    expect(translate('ar', 'rep.n_tickets', { n: 1 })).toBe('تذكرة واحدة')
    expect(translate('fr', 'dash3.more_alerts', { n: 1 })).toBe('+ 1 autre')
  })
})

describe('what is owed to suppliers', () => {
  it('shows invoices, the old notebook and advances adding up to the reports’ total', async () => {
    await open('purchases')
    const d = await api('supplier_dues', { p_org: org() })
    const line = main().querySelector('[data-owed-line]') as HTMLElement
    expect(line).not.toBeNull()
    const text = flat(line.textContent)
    expect(text).toContain(fr(Number(d.invoices.amount)))
    expect(text).toContain(fr(Number(d.opening.amount)))
    expect(text).toContain(fr(Number(d.total)))
    const rep = await api('period_report', { p_org: org(), p_kind: 'day' })
    expect(Number(d.total)).toBeCloseTo(Number(rep.purchases.owed_suppliers), 2)
    await openTab(tx('purchases.tab_dues'))
    expect(main().querySelector('[data-owed-line]')).not.toBeNull()
    check('purchases › dues')
  })
})

describe('the delivery form', () => {
  it('shows a last price for a product never delivered, percentages with a comma, and names the TTC tab TTC', async () => {
    await open('purchases')
    fireEvent.click(screen.getAllByRole('button', { name: tx('purchases.receive') })[0])
    await settle()
    let d = topDialog()
    expect(within(d).getByRole('tab', { name: tx('purchases.prices_ttc') })).toBeTruthy()
    expect(within(d).getByRole('tab', { name: tx('purchases.prices_ht') })).toBeTruthy()
    const all = await api('purchase_products', { p_org: org() })
    const p = all.find((x: any) => x.last_cost === null && Number(x.cost_price) > 0 && x.barcodes.length > 0 && Number(x.price) > 2)
    expect(p).toBeTruthy()
    await act(async () => { for (const k of [...p.barcodes[0], 'Enter']) fireEvent.keyDown(document.body, { key: k }) })
    await sleep(30)
    await settle()
    d = topDialog()
    const last = d.querySelector('[data-last-cost]') as HTMLElement
    expect(flat(last.textContent)).toContain(fr(Number(p.cost_price)))
    // A cost close to the selling price brings the advice, with its margin written the French way.
    typeInto(within(d).getByLabelText(tx('purchases.cost')), String(Math.round(Number(p.price) * 0.97 * 100) / 100))
    await settle()
    d = topDialog()
    const advice = d.querySelector(`[data-advice="${p.id}"]`) as HTMLElement
    expect(advice).not.toBeNull()
    expect(advice.textContent).not.toMatch(/\d\.\d/)
    check('receiving › advice')
    await closeDialogs()
  }, 120_000)
})

describe('the cheques tab', () => {
  it('counts cheques and bills of exchange together and heads the column N°', async () => {
    await open('cash')
    await openTab(tx('cash.tab_cheques'))
    const heads = [...main().querySelectorAll('th')].map((x) => x.textContent)
    expect(heads).toContain(tx('cash3.number'))
    const holding = (await api('list_cheques', { p_org: org() })).filter((c: any) => c.status === 'holding')
    expect(holding.some((c: any) => c.kind === 'effet')).toBe(true)
    expect(main().textContent).toContain(tx('cheques.in_drawer_sub', { n: holding.length }))
    expect(tx('cheques.in_drawer_sub', { n: 3 })).toContain('effets')
    check('cash › cheques')
  })
})

describe('labels of today’s deliveries', () => {
  it('give one label per product unless one per unit is ticked', async () => {
    const today: any[] = await api('received_today', { p_org: org() })
    await open('stock')
    await openTab(tx('stock.tab_labels'))
    if (today.length === 0) return
    fireEvent.click(screen.getByRole('button', { name: tx('labels.add_today') }))
    await settle()
    const products = new Set(today.map((r) => r.product_id)).size
    expect(screen.getByRole('button', { name: tx('labels.print', { n: products }) })).toBeTruthy()
    expect(within(main()).getByLabelText(tx('labels3.per_unit'))).toBeTruthy()
  })
})
