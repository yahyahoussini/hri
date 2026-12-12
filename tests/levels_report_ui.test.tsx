// @vitest-environment jsdom
//
// The sales by price level in the report: the rows the screens draw from the figures, the line in the text
// sent by WhatsApp, the rows of the spreadsheet file, and the table on the real report screen of the demo
// shop, with the margin for the owner and without it for the gérant.
import { beforeAll, describe, expect, it } from 'vitest'
import { levelRows, pct, reportCsv, reportText, type Figures } from '../src/screens/reports/text'
import { api, check, enterAs, mountApp, open, openTab, org, tx, waitFor, watchPage } from './ui_helpers'

watchPage()

const head = { sales_total: 384, tickets: 5, avg_ticket: 76.8, discounts: 0, returns_total: 0, net_sales: 384, credit_given: 0, credit_collected: 0, purchases: 0, charges: 0 }
const fig = (levels: NonNullable<Figures['sales']['by_level']> | undefined, profit = true): Figures => ({
  from: '2026-12-07', to: '2026-12-07', days: 1, running: false,
  headline: { ...head, ...(profit ? { cost: 313, margin: 71, margin_pct: 18.5, result: 71 } : {}) },
  previous: { ...head, from: '2026-12-06', to: '2026-12-06' },
  sales: { by_method: { cash: 384 }, by_family: [], top_amount: [], top_qty: [], by_cashier: [], by_hour: [], by_day: [], by_month: [], ...(levels ? { by_level: levels } : {}) },
  control: { returns: { count: 0, total: 0, cash_refunded: 0, debt_reduced: 0 }, voided: { count: 0, total: 0 }, discounts: { tickets: 0, total: 0 } },
  credit: { given: 0, collected: 0, owed_end: 0, customers: 0, over_limit: 0, top: [] },
  purchases: { count: 0, received: 0, paid: 0, owed_suppliers: 0 },
  charges: { total: 0, other: 0, by_category: [] },
  till: { closed: 0, difference: 0, short: 0, over: 0, sessions: [] },
  stock: {},
})
const three = [
  { level: 'detail' as const, total: 34, lines: 3, tickets: 2, cost: 27 },
  { level: 'demi_gros' as const, total: 84, lines: 1, tickets: 1, cost: 66 },
  { level: 'gros' as const, total: 266, lines: 4, tickets: 3, cost: 220 },
]

describe('the rows of the sales by price level', () => {
  it('gives each level its share and its margin', () => {
    expect(levelRows(fig(three))).toEqual([
      { level: 'detail', total: 34, tickets: 2, share: 8.9, margin: 7, margin_pct: 20.6 },
      { level: 'demi_gros', total: 84, tickets: 1, share: 21.9, margin: 18, margin_pct: 21.4 },
      { level: 'gros', total: 266, tickets: 3, share: 69.3, margin: 46, margin_pct: 17.3 },
    ])
    expect(pct('fr', 69.3)).toBe('69,3 %')
    expect(pct('en', 69.3)).toBe('69.3 %')
  })

  it('has no margin for a reader who may not see the profit', () => {
    const rows = levelRows(fig(three.map(({ cost: _c, ...x }) => x), false))
    expect(rows.map((r) => [r.level, r.share, r.margin, r.margin_pct])).toEqual([['detail', 8.9, undefined, undefined], ['demi_gros', 21.9, undefined, undefined], ['gros', 69.3, undefined, undefined]])
  })

  it('says nothing when everything was sold at the détail price, or when the report is an old one', () => {
    expect(levelRows(fig([{ level: 'detail', total: 384, lines: 9, tickets: 5, cost: 313 }, { level: 'demi_gros', total: 0, lines: 0, tickets: 0, cost: 0 }, { level: 'gros', total: 0, lines: 0, tickets: 0, cost: 0 }]))).toEqual([])
    expect(levelRows(fig(undefined))).toEqual([])
    expect(reportText(fig(undefined), { lang: 'fr', shop: 'Épicerie Atlas', kind: 'day' })).not.toContain('Par prix')
  })

  it('writes one line in the text and its rows in the file, in the three languages', () => {
    expect(reportText(fig(three), { lang: 'fr', shop: 'Épicerie Atlas', kind: 'day' })).toContain('Par prix : Détail 34,00 · Demi-gros 84,00 · Gros 266,00')
    expect(reportText(fig(three), { lang: 'ar', shop: 'Épicerie Atlas', kind: 'day' })).toContain('حسب الثمن: التقسيط 34,00 · نصف الجملة 84,00 · الجملة 266,00')
    expect(reportText(fig(three), { lang: 'en', shop: 'Épicerie Atlas', kind: 'day' })).toContain('By price: Retail 34.00 · Semi-wholesale 84.00 · Wholesale 266.00')
    const csv = reportCsv(fig(three), { lang: 'fr', shop: 'Épicerie Atlas', kind: 'day' })
    expect(csv).toContain('Ventes par niveau de prix;Gros;266,00;3')
    expect(csv).toContain('Marge par niveau de prix;Gros;46,00;17,3 %')
    const noProfit = reportCsv(fig(three.map(({ cost: _c, ...x }) => x), false), { lang: 'fr', shop: 'Épicerie Atlas', kind: 'day' })
    expect(noProfit).toContain('Ventes par niveau de prix;Demi-gros;84,00;1')
    expect(noProfit).not.toContain('Marge par niveau de prix')
  })
})

describe('the report screen of the demo shop', () => {
  beforeAll(async () => { mountApp(); await enterAs('owner') }, 180_000)
  const main = () => document.querySelector('main') as HTMLElement
  const table = () => main().querySelector<HTMLTableElement>('table[data-levels]')
  const cells = () => [...table()!.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent ?? ''))

  it('shows the owner each level with its share and its margin, as the database counts them', async () => {
    await open('reports')
    await openTab(tx('rep.kind.month'))
    await waitFor(() => expect(table()).toBeTruthy(), { timeout: 30_000 })
    const r = await api<any>('period_report', { p_org: org(), p_kind: 'month' })
    const rows = levelRows(r)
    expect(rows.map((x) => x.level)).toEqual(['detail', 'demi_gros', 'gros'])
    expect(rows.some((x) => x.level !== 'detail' && x.total > 0)).toBe(true)
    expect(main().textContent).toContain(tx('rep.sec.levels'))
    expect(main().textContent).toContain(tx('rep.levels_hint'))
    expect([...table()!.querySelectorAll('th')].map((h) => h.textContent)).toEqual(
      [tx('rep.col.level'), tx('rep.line.tickets'), tx('common.amount'), tx('rep.col.share'), tx('rep.line.margin'), tx('rep.col.margin_pct')])
    const shown = cells()
    expect(shown.map((c) => c[0])).toEqual([tx('level.detail'), tx('level.demi_gros'), tx('level.gros')])
    rows.forEach((x, i) => {
      expect(shown[i][1]).toBe(String(x.tickets))
      expect(shown[i][3]).toBe(pct('fr', x.share))
      expect(shown[i][5]).toBe(pct('fr', x.margin_pct!))
    })
    check('reports › sales by price level')
  }, 90_000)

  it('shows the gérant the same sales, with no margin', async () => {
    await enterAs('gerant')
    await open('reports')
    await openTab(tx('rep.kind.month'))
    await waitFor(() => expect(table()).toBeTruthy(), { timeout: 30_000 })
    expect([...table()!.querySelectorAll('th')].map((h) => h.textContent)).toEqual([tx('rep.col.level'), tx('rep.line.tickets'), tx('common.amount'), tx('rep.col.share')])
    expect(cells().every((c) => c.length === 4)).toBe(true)
    const r = await api<any>('period_report', { p_org: org(), p_kind: 'month' })
    expect(JSON.stringify(r.sales.by_level)).not.toContain('cost')
    check('reports › sales by price level › gérant')
  }, 90_000)
})
