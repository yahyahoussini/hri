// The words of buying, charges, staff, customer credit and till days: counts read right in the three
// languages (no "(s)", no "1 factures", Arabic agreeing with its number or not needing to), and every
// wide table of these screens scrolls inside its own box on a phone instead of moving the whole page.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { translate } from '../src/lib/i18n'
import { BUY } from '../src/lib/dict/buy'
import { MONEY } from '../src/lib/dict/money'

const all = (key: string, n: number) => (['fr', 'ar', 'en'] as const).map((l) => translate(l, key, { n, of: 3, rate: '130,00 DH' }) as string)

describe('counts in the texts of buying and money', () => {
  it('have no "(s)" or "(ies)" form left', () => {
    for (const [key, row] of Object.entries({ ...BUY, ...MONEY })) {
      for (const text of row) expect(text, key).not.toMatch(/\((s|ies|es)\)/)
    }
  })

  it('read in the singular for one and in the plural for more', () => {
    expect(all('purchases.n_invoices', 1)).toEqual(['1 facture', 'فاتورة واحدة', '1 invoice'])
    expect(all('purchases.n_invoices', 4)).toEqual(['4 factures', 'عدد الفواتير: 4', '4 invoices'])
    expect(all('purchases.n_deliveries', 1)).toEqual(['1 réception', 'استلام واحد', '1 delivery'])
    expect(all('purchases.n_deliveries', 4)[1]).toBe('عدد الاستلامات: 4')
    expect(all('purchases.n_cheques', 1)[0]).toBe('1 chèque ou effet')
    expect(all('purchases.n_suppliers', 1)[0]).toBe('1 fournisseur à payer')
    expect(all('charges.bills_count', 1)).toEqual(['1 facture', 'فاتورة واحدة', '1 bill'])
    expect(all('charges.bills_count', 3)[0]).toBe('3 factures')
    expect(all('staff.settled_count', 0)).toEqual(['Payés : 0 sur 3', 'المؤدى لهم: 0 من أصل 3', 'Paid: 0 of 3'])
    expect(all('staff.line_days', 1)[0]).toBe('1 jour × 130,00 DH')
    expect(all('staff.line_part', 1)[2]).toBe('1 day out of 3 (arrival or departure)')
  })

  it('give Arabic days their number forms', () => {
    expect(all('purchases.late_days', 1)[1]).toBe('متأخرة بيوم واحد')
    expect(all('purchases.late_days', 2)[1]).toBe('متأخرة بيومين')
    expect(all('purchases.late_days', 5)[1]).toBe('متأخرة بـ 5 أيام')
    expect(all('purchases.late_days', 15)[1]).toBe('متأخرة بـ 15 يوماً')
    expect(all('charges.days_late', 4)[1]).toBe('تأخير 4 أيام')
    expect(all('charges.days_left', 1)[2]).toBe('In 1 day')
    expect(all('staff.n_days', 2)[1]).toBe('يومان')
  })

  it('give the till days’ and customers’ counts their singular', () => {
    expect(all('cheques.in_drawer_sub', 1)).toEqual(['1 chèque ou effet à remettre', 'ورقة واحدة للإيداع', '1 cheque or bill to deposit'])
    expect(all('customers.of_n', 1)[0]).toBe('sur 1 client')
  })

  it('title a bill’s history without a count', () => {
    expect(translate('fr', 'charges.history')).toBe('Derniers paiements')
  })
})

describe('wide tables on a phone', () => {
  const files = [
    'src/screens/purchases/Cheques.tsx', 'src/screens/purchases/Deliveries.tsx', 'src/screens/purchases/Dues.tsx',
    'src/screens/purchases/Return.tsx', 'src/screens/purchases/Suppliers.tsx', 'src/screens/charges/Bills.tsx',
    'src/screens/charges/Expenses.tsx', 'src/screens/Staff.tsx', 'src/screens/staff/Employee.tsx',
    'src/screens/Customers.tsx', 'src/screens/CashDays.tsx',
  ]
  it('scroll inside their own box', () => {
    for (const f of files) {
      const lines = readFileSync(f, 'utf8').split('\n')
      lines.forEach((line, i) => {
        // A table with a minimum width sits right inside a box that scrolls sideways.
        if (/<table className="[^"]*min-w-/.test(line)) expect(lines[i - 1], `${f}:${i + 1}`).toMatch(/className="[^"]*overflow-x-auto/)
      })
    }
  })
})
