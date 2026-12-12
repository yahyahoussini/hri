// The papers and messages of the credit notebook, without a screen: the receipt's rows for a receipt printer,
// the WhatsApp texts in the customer's language, and a CSV a spreadsheet cannot run as a formula.
import { describe, expect, it } from 'vitest'
import { translate } from '../src/lib/i18n'
import { receiptRows } from '../src/screens/customers/Receipt'
import { periodDays } from '../src/screens/customers/Account'
import { msgLang, receiptText, reminderText, statementCsv, statementText } from '../src/screens/customers/text'

const receipt = {
  receipt_code: 'RC-000042', created_at: '2026-12-12T10:30:00Z', status: 'valid', amount: 1500, method: 'effet',
  cheque: { kind: 'effet', number: 'LCN 77', bank: 'CIH', due_date: '2027-01-31' }, balance_before: 4200, balance_after: 2700,
  customer: { name: 'Épicerie Nour', phone: '0661000000', lang: null }, received_by_name: 'Salma',
  cleared: [{ ticket_code: null, amount: 1000 }, { ticket_code: 'C1-000120', amount: 500 }],
}

describe('the receipt on the receipt printer', () => {
  it('has the shop, the number, the amount, the effet, the balances and the tickets cleared', () => {
    const w = { t: (k: string, v?: Record<string, string | number>) => translate('fr', k, v) ?? k, money: (n: number) => `${n.toFixed(2)} DH`, qty: String, date: (s: string) => s.slice(0, 10), dir: 'ltr' as const, lang: 'fr' }
    const rows = receiptRows(receipt, { name: 'Hri Test', address: 'Derb Omar', city: 'Casablanca', phone: '0522', ice: '0011' }, w)
    const text = rows.map((r) => (r.kind === 'text' ? r.text : r.kind === 'pair' ? `${r.left} | ${r.right}` : '--')).join('\n')
    expect(text).toContain('Hri Test')
    expect(text).toContain('ICE 0011')
    expect(text).toContain('Reçu de règlement')
    expect(text).toContain('RC-000042 | 2026-12-12')
    expect(text).toContain('Effet (LCN) n° LCN 77, CIH, échéance 31/01/2027')
    expect(text).toContain('Solde avant | 4200.00 DH')
    expect(text).toContain('Solde après | 2700.00 DH')
    expect(text).toContain('C1-000120 | 500.00 DH')
  })
})

describe('the messages', () => {
  it('are written in the customer’s language, or the shop’s (French when the shop reads English)', () => {
    expect(msgLang('ar', 'fr')).toBe('ar')
    expect(msgLang(null, 'ar')).toBe('ar')
    expect(msgLang(null, 'en')).toBe('fr')
    const fr = receiptText('fr', 'Hri Test', receipt)
    expect(fr).toContain('Bonjour Épicerie Nour, nous avons bien reçu 1.500,00 DH')
    const ar = receiptText('ar', 'Hri Test', receipt)
    expect(ar).toContain('توصلنا بمبلغ 1.500,00 درهم')
    expect(ar).toContain('كمبيالة رقم LCN 77')
    expect(reminderText('ar', 'gentle', 'Hri Test', { name: 'Nour', balance: 300 }, '2026-11-02')).toContain('بتاريخ 02/11/2026')
    expect(reminderText('fr', 'firm', 'Hri Test', { name: 'Nour', balance: 300 }, '2026-11-02')).toContain('300,00 DH reste impayé depuis le 02/11/2026')
    const st = statementText('fr', 'Hri Test', {
      customer: { name: 'Nour' }, to: '2026-12-12', closing: 300, oldest_due: '2026-11-02',
      rows: [{ created_at: '2026-12-01T10:00:00Z', kind: 'sale', ref: 'C1-000001', amount: 300 }],
    })
    expect(st).toContain('Solde dû au 12/12/2026 : 300,00 DH')
    expect(st).toContain('Vente à crédit C1-000001 · +300,00 DH')
    expect(st).toContain('Plus ancien impayé : 02/11/2026')
  })

  it('keeps a CSV cell that looks like a formula as text', () => {
    const csv = statementCsv('fr', { customer: { name: '=HYPERLINK("x")' }, from: null, to: '2026-12-12', opening: 0, closing: 0, rows: [] })
    expect(csv).toContain(`'=HYPERLINK`)
  })

  it('works out the periods of the statement', () => {
    expect(periodDays('month', { from: '', to: '' }, '2026-12-12')).toEqual({ from: '2026-12-01', to: '2026-12-12' })
    expect(periodDays('last', { from: '', to: '' }, '2026-03-05')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(periodDays('3m', { from: '', to: '' }, '2026-01-20')).toEqual({ from: '2025-11-01', to: '2026-01-20' })
    expect(periodDays('all', { from: '', to: '' }, '2026-01-20')).toEqual({ from: null, to: null })
  })
})
