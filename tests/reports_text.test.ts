// The report as plain text, as a spreadsheet file, and the links that send it.
import { describe, expect, it } from 'vitest'
import { change, csvName, headlineLines, kindOf, mailLink, periodTitle, reportCsv, reportText, waDigits, waLink, type Figures } from '../src/screens/reports/text'

const head = { sales_total: 130, tickets: 3, avg_ticket: 43.33, discounts: 6, returns_total: 16, net_sales: 114, credit_given: 20, credit_collected: 5, purchases: 60, charges: 125, salaries: 100 }
const fig = (profit: boolean): Figures => ({
  from: '2026-12-07', to: '2026-12-07', days: 1, running: false,
  headline: { ...head, ...(profit ? { cost: 92, margin: 22, margin_pct: 19.3, result: -103 } : {}) },
  previous: { ...head, sales_total: 100, tickets: 4, avg_ticket: 25, charges: 0, from: '2026-12-06', to: '2026-12-06', ...(profit ? { margin: 20, result: 20 } : {}) },
  sales: {
    by_method: { cash: 110, credit: 20 },
    by_family: [{ name: 'Épicerie', name_ar: 'بقالة', total: 130, lines: 3 }],
    top_amount: [{ name: 'Thé vert 200 g', name_ar: 'أتاي أخضر', unit: 'piece', qty: 4, total: 54 }, { name: 'Sucre; 1 kg', name_ar: null, unit: 'piece', qty: 5, total: 40 }],
    top_qty: [],
    by_cashier: [{ name: 'Youssef', tickets: 2, total: 76 }],
    by_hour: [{ hour: 9, tickets: 2, total: 76 }],
    by_day: [{ date: '2026-12-07', total: 130, tickets: 3 }],
    by_month: [],
  },
  control: { returns: { count: 1, total: 16, cash_refunded: 16, debt_reduced: 0 }, voided: { count: 1, total: 8 }, discounts: { tickets: 1, total: 6 } },
  credit: { given: 20, collected: 5, owed_end: 15, customers: 1, over_limit: 0, top: [] },
  purchases: { count: 1, received: 60, paid: 20, owed_suppliers: 40 },
  charges: { total: 125, salaries: 100, other: 25, by_category: [{ category: 'salary', amount: 100, count: 1 }, { category: 'transport', amount: 25, count: 1 }] },
  till: { closed: 1, difference: -3, short: -3, over: 0, sessions: [{ z_no: 1, register: 'Caisse 1', closed_at: '2026-12-07T18:00:00Z', expected: 100, counted: 97, difference: -3 }] },
  stock: { value: 1583 },
})

describe('the report as text', () => {
  it('names the period in each language', () => {
    expect(periodTitle('fr', 'day', '2026-12-07', '2026-12-07')).toBe('Rapport du 07/12/2026')
    expect(periodTitle('fr', 'week', '2026-12-07', '2026-12-13')).toBe('Semaine du 07/12/2026 au 13/12/2026')
    expect(periodTitle('fr', 'month', '2026-12-01', '2026-12-31')).toMatch(/décembre 2026/)
    expect(periodTitle('en', 'year', '2026-01-01', '2026-12-31')).toBe('Year 2026')
    expect(periodTitle('ar', 'range', '2026-12-01', '2026-12-05')).toBe('من 01/12/2026 إلى 05/12/2026')
    expect(kindOf({ kind: 'week' })).toBe('week')
    expect(kindOf({ kind: 'range' })).toBe('range')
  })

  it('lines the figures up in one column, with the change against the period before', () => {
    const txt = reportText(fig(true), { lang: 'fr', shop: 'Épicerie Atlas', kind: 'day' })
    const lines = txt.split('\n')
    expect(lines[0]).toBe('Épicerie Atlas · Rapport du 07/12/2026')
    const sales = lines.find((l) => l.startsWith('Ventes '))!
    const tickets = lines.find((l) => l.startsWith('Tickets '))!
    expect(sales).toMatch(/130,00 DH {2}\+30 %$/)
    expect(tickets).toMatch(/3 {2}−25 %$/)
    // The values end in the same column.
    const end = (l: string) => l.indexOf('DH') + 2
    expect(end(sales)).toBe(end(lines.find((l) => l.startsWith('Résultat'))!))
    expect(sales.indexOf('130')).toBeGreaterThan('Les clients doivent'.length)
    expect(txt).toContain('Marge')
    expect(txt).toContain('-103,00 DH')
    expect(txt).toContain('Espèces 110,00 · Crédit 20,00')
    expect(txt).toContain('Meilleures ventes : Thé vert 200 g, Sucre; 1 kg')
    // Charges went from nothing to something: no percentage.
    expect(lines.find((l) => l.startsWith('Charges'))).toMatch(/125,00 DH$/)
  })

  it('leaves the margin out when the figures do not hold it', () => {
    const txt = reportText(fig(false), { lang: 'fr', shop: 'X', kind: 'day' })
    expect(txt).not.toContain('Marge')
    expect(txt).not.toContain('Résultat')
    expect(headlineLines('fr', fig(false)).map((l) => l[0])).not.toContain('Marge')
  })

  it('writes Arabic and English, and fences the figures for WhatsApp', () => {
    const ar = reportText(fig(true), { lang: 'ar', shop: 'بقالة الأطلس', kind: 'day', mono: true })
    expect(ar).toContain('المبيعات')
    expect(ar).toContain('درهم')
    expect(ar).toContain('أتاي أخضر')
    expect(ar.split('\n').filter((l) => l === '```')).toHaveLength(2)
    expect(reportText(fig(true), { lang: 'en', shop: 'X', kind: 'day' })).toMatch(/Sales\s+130\.00 DH/)
  })

  it('makes a spreadsheet file that opens with its accents', () => {
    const csv = reportCsv(fig(true), { lang: 'fr', shop: 'Épicerie Atlas', kind: 'day' })
    expect(csv.startsWith('﻿')).toBe(true)
    const rows = csv.slice(1).trim().split('\r\n')
    expect(rows[1]).toBe('Rubrique;Libellé;Valeur;Avant / nombre')
    expect(rows).toContain('Résumé;Ventes;130,00;100,00')
    expect(rows).toContain('Résumé;Tickets;3;4')
    expect(rows).toContain('Meilleurs produits;"Sucre; 1 kg";40,00;5')
    expect(rows).toContain('Charges par catégorie;Transport;25,00;1')
    expect(rows).toContain('Journées de caisse;Z 1 · Caisse 1;-3,00;97,00')
    expect(reportCsv(fig(false), { lang: 'en', shop: 'X', kind: 'day' })).not.toContain('Margin')
    expect(csvName({ from: '2026-12-01', to: '2026-12-31' })).toBe('hri-rapport-2026-12-01_2026-12-31.csv')
  })

  it('sends by WhatsApp and by e-mail', () => {
    expect(waDigits('06 00-00 00 00')).toBe('212600000000')
    expect(waDigits('+212 600-000000')).toBe('212600000000')
    expect(waDigits('00212600000000')).toBe('212600000000')
    expect(waLink('0600000000', 'Ventes 1 & 2')).toBe('https://wa.me/212600000000?text=Ventes%201%20%26%202')
    expect(mailLink('patron@hri.example', 'Rapport', 'a b')).toBe('mailto:patron@hri.example?subject=Rapport&body=a%20b')
    expect(change(130, 100)).toBe(30)
    expect(change(5, 0)).toBeNull()
    expect(change(-10, -20)).toBe(50)
  })
})
