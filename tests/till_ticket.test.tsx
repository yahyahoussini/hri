// @vitest-environment jsdom
//
// The customer's ticket, on screen, through the print dialog and on a receipt printer (ESC/POS rows):
// the cash received shows above the change, and the name of whoever approved a discount stays on the
// screen (and in the journal) but never reaches the customer's paper.
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ticketRows, type PaperWords } from '../src/lib/devices/ticketPaper'
import { I18nProvider, translate } from '../src/lib/i18n'
import { TicketView } from '../src/ui/Ticket'
import { TILLX } from '../src/lib/dict/tillx'

const sale = {
  id: 's1', ticket_code: 'C1-000042', created_at: '2026-12-12T10:00:00Z', status: 'completed', price_level: 'detail',
  cashier_name: 'Youssef Amrani', org: { name: 'Hri Al Baraka', ticket_footer: null },
  lines: [{ id: 'l1', label: 'Sucre pain 2 kg', qty: 4, unit_price: 14, line_total: 56, returned_qty: 0 }],
  subtotal: 56, discount_total: 8, total: 48, vat_total: 0,
  payments: [{ method: 'cash', amount: 48 }], change_given: 52, credit_amount: 0,
  approved_by_name: 'Salma Bennani',
}

const words: PaperWords = {
  t: (k, v) => translate('fr', k, v) ?? k,
  money: (n, unit = true) => `${n.toFixed(2).replace('.', ',')}${unit ? ' DH' : ''}`,
  qty: (n) => String(n),
  date: (iso) => iso.slice(0, 10),
  dir: 'ltr',
  lang: 'fr',
}

describe('the customer’s ticket', () => {
  it('prints the cash received, then the change, on the printer’s rows', () => {
    const rows = ticketRows(sale, words)
    const pairs = rows.filter((r) => r.kind === 'pair') as Array<{ left: string; right: string }>
    const at = (label: string) => pairs.findIndex((p) => p.left === label)
    expect(pairs[at('Espèces')].right).toBe('48,00 DH')
    expect(pairs[at('Reçu')].right).toBe('100,00 DH')
    expect(pairs[at('Monnaie rendue')].right).toBe('52,00 DH')
    expect(at('Espèces')).toBeLessThan(at('Reçu'))
    expect(at('Reçu')).toBeLessThan(at('Monnaie rendue'))
    expect(JSON.stringify(rows)).not.toContain('Salma Bennani')
  })

  it('shows who approved on screen only: the print dialog leaves it out', () => {
    const { container, unmount } = render(<I18nProvider><TicketView sale={sale} /></I18nProvider>)
    const text = container.textContent ?? ''
    expect(text).toContain('Reçu100,00')
    expect(text.indexOf('Reçu')).toBeLessThan(text.indexOf('Monnaie rendue'))
    const approval = container.querySelector('[data-approval]')!
    expect(approval.textContent).toContain('Salma Bennani')
    expect(approval.className.split(' ')).toContain('no-print')       // index.css hides .no-print on paper
    unmount()
  })

  it('shows no received line when no change was given', () => {
    const exact = { ...sale, change_given: 0, approved_by_name: null }
    expect(JSON.stringify(ticketRows(exact, words))).not.toContain('Reçu')
    const { container, unmount } = render(<I18nProvider><TicketView sale={exact} /></I18nProvider>)
    expect(container.textContent).not.toContain('Reçu')
    unmount()
  })
})

describe('the till’s texts', () => {
  it('have no “(s)” forms and count 1 as one', () => {
    expect(Object.entries(TILLX).filter(([, row]) => row.some((x) => /\(s\)/.test(x))).map(([k]) => k)).toEqual([])
    expect(translate('fr', 'held.lines', { n: 1 })).toBe('1 ligne')
    expect(translate('fr', 'held.lines', { n: 4 })).toBe('4 lignes')
    expect(translate('ar', 'held.lines', { n: 1 })).toBe('سطر واحد')
    expect(translate('ar', 'held.lines', { n: 2 })).toBe('سطران')
    expect(translate('ar', 'held.lines', { n: 5 })).toBe('5 أسطر')
    expect(translate('fr', 'held.missing', { n: 1 })).toMatch(/^1 article du ticket n’est plus/)
    expect(translate('fr', 'till.items', { n: 1 })).toBe('1 article')
    expect(translate('fr', 'till.bar_lines', { n: 1 })).toBe('1 ligne')
  })

  it('are written in standard Arabic, not in Darija', () => {
    const darija = /غادي|ديال|خدم اللي|بزاف|دابا|واش/
    expect(Object.entries(TILLX).filter(([, row]) => darija.test(row[1])).map(([k]) => k)).toEqual([])
  })
})
