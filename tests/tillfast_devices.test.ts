// A debt payment taken at the till and its devices: the receipt on paper (old balance, amount, new balance, the
// cashier, the date), the drawer for cash, nothing for a cheque when tickets do not print by themselves; and the
// ticket of a sale that also paid old credit says so on the same paper.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PREFS, type DevicePrefs } from '../src/lib/devices/prefs'
import { ticketRows, type PaperRow, type PaperWords } from '../src/lib/devices/ticketPaper'
import { translate } from '../src/lib/i18n'
import { receiptRows } from '../src/screens/customers/Receipt'

vi.mock('../src/lib/devices/print', async (real) => ({
  ...(await real<typeof import('../src/lib/devices/print')>()),
  printPaper: vi.fn(() => Promise.resolve()),
  kickDrawer: vi.fn(() => Promise.resolve()),
}))
const print = await import('../src/lib/devices/print')
const { versementDevices } = await import('../src/screens/till/Versement')

const fmt = new Intl.NumberFormat('fr-MA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const words: PaperWords = {
  t: (k, v) => translate('fr', k, v) ?? k,
  money: (n, unit = true) => `${fmt.format(n)}${unit ? ' DH' : ''}`,
  qty: (n) => String(n),
  date: (iso) => new Date(iso).toISOString().slice(0, 10),
  dir: 'ltr', lang: 'fr',
}
const shop = { name: 'Hri Al Baraka', address: null, city: 'Casablanca', phone: '0522 00 00 00', ice: null }
const receipt = {
  receipt_code: 'RC-000042', created_at: '2026-12-13T10:15:00Z', amount: 500, method: 'cash', balance_before: 6400, balance_after: 5900,
  received_by_name: 'Youssef Idrissi', customer: { name: 'Supérette Anfa', phone: '0522361022' }, cleared: [{ ticket_code: null, amount: 500 }],
}
const flat = (rows: PaperRow[]) => rows.map((r) => (r.kind === 'text' ? r.text : r.kind === 'pair' ? `${r.left} | ${r.right}` : `[${r.kind}]`))
const prefs = (p: Partial<DevicePrefs>): DevicePrefs => ({ ...DEFAULT_PREFS, ...p })

beforeEach(() => { vi.mocked(print.printPaper).mockClear(); vi.mocked(print.kickDrawer).mockClear() })

describe('the receipt of a payment taken at the till', () => {
  it('says the old balance, the amount, the new balance, the cashier and the date', () => {
    const lines = flat(receiptRows(receipt, shop, words))
    expect(lines).toContain('Reçu de règlement')
    expect(lines).toContain('RC-000042 | 2026-12-13')
    expect(lines).toContain(`Reçu | ${fmt.format(500)} DH`)
    expect(lines).toContain(`Solde avant | ${fmt.format(6400)} DH`)
    expect(lines).toContain(`Solde après | ${fmt.format(5900)} DH`)
    expect(lines).toContain('Reçu par : Youssef Idrissi')
  })

  it('prints it with the drawer opening in the same job, for cash, when tickets print by themselves', () => {
    versementDevices(receipt, shop, words, prefs({ printer: 'usb', autoPrint: true, drawer: true }), () => {})
    expect(print.printPaper).toHaveBeenCalledTimes(1)
    expect(vi.mocked(print.printPaper).mock.calls[0][3]).toEqual({ drawer: true })
    expect(flat(vi.mocked(print.printPaper).mock.calls[0][0])).toContain(`Solde après | ${fmt.format(5900)} DH`)
    expect(print.kickDrawer).not.toHaveBeenCalled()
  })

  it('opens the drawer alone for cash when nothing prints by itself, and never for a cheque', () => {
    versementDevices(receipt, shop, words, prefs({ printer: 'serial', autoPrint: false, drawer: true }), () => {})
    expect(print.kickDrawer).toHaveBeenCalledTimes(1)
    expect(print.printPaper).not.toHaveBeenCalled()
    versementDevices({ ...receipt, method: 'cheque' }, shop, words, prefs({ printer: 'serial', autoPrint: false, drawer: true }), () => {})
    expect(print.kickDrawer).toHaveBeenCalledTimes(1)
    versementDevices({ ...receipt, method: 'cheque' }, shop, words, prefs({ printer: 'usb', autoPrint: true, drawer: true }), () => {})
    expect(vi.mocked(print.printPaper).mock.calls[0][3]).toEqual({ drawer: false })
    // No drawer set up on this computer: nothing to open.
    vi.mocked(print.kickDrawer).mockClear()
    versementDevices(receipt, shop, words, prefs({ printer: 'usb', autoPrint: false, drawer: false }), () => {})
    expect(print.kickDrawer).not.toHaveBeenCalled()
  })

  it('tells a printer fault without losing anything', async () => {
    vi.mocked(print.printPaper).mockImplementationOnce(() => Promise.reject(new Error('paper out')))
    const faults: unknown[] = []
    versementDevices(receipt, shop, words, prefs({ printer: 'usb', autoPrint: true }), (e) => faults.push(e))
    await Promise.resolve(); await Promise.resolve()
    expect(faults).toHaveLength(1)
  })
})

describe('the ticket of a visit that also paid old credit', () => {
  it('shows the payment, both balances, the receipt number, and what was handed over', () => {
    const sale = {
      org: { name: 'Hri Al Baraka' }, ticket_code: 'C1-000120', created_at: '2026-12-13T10:20:00Z', cashier_name: 'Youssef Idrissi', price_level: 'demi_gros',
      customer: { name: 'Épicerie Al Amal' }, lines: [{ label: 'Farine 5 kg', qty: 1, unit_price: 31, line_total: 31 }],
      subtotal: 31, discount_total: 0, total: 31, vat_total: 2.82, payments: [{ method: 'cash', amount: 31 }], change_given: 19, credit_amount: 0,
      versement: { amount: 50, balance_before: 800, balance_after: 750, receipt_code: 'RC-000043' },
    }
    const lines = flat(ticketRows(sale, words))
    expect(lines).toContain(`Versement sur crédit | ${fmt.format(50)} DH`)
    expect(lines).toContain(`Solde avant | ${fmt.format(800)} DH`)
    expect(lines).toContain(`Solde après | ${fmt.format(750)} DH`)
    expect(lines).toContain('Reçu de règlement RC-000043')
    expect(lines).toContain(`Reçu | ${fmt.format(100)} DH`)            // 31 + 19 change + 50 on the credit
    expect(lines).toContain(`Monnaie rendue | ${fmt.format(19)} DH`)
    // A plain sale's paper is unchanged.
    const plain = flat(ticketRows({ ...sale, versement: undefined }, words))
    expect(plain.join('\n')).not.toContain('Versement')
    expect(plain).toContain(`Reçu | ${fmt.format(50)} DH`)
  })
})
