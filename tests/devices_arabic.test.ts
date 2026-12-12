// @vitest-environment jsdom
//
// Arabic on paper: a ticket in Arabic, or with an Arabic word in it, is drawn as a picture at the roll's
// width, right to left; a French ticket takes the fast way, the printer's own text. Fake USB printer and canvas.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_PREFS, type DevicePrefs } from '../src/lib/devices/prefs'
import { printTicket } from '../src/lib/devices/print'
import type { PaperWords } from '../src/lib/devices/ticketPaper'
import { translate } from '../src/lib/i18n'
import type { Lang } from '../src/lib/types'
import { FakeUsb, FakeUsbPrinter, canvasLog, drawnTexts, fakeCanvas, holds, plug } from './devices_fakes'

const usb = new FakeUsb()
const printer = new FakeUsbPrinter()
const prefs = (p: Partial<DevicePrefs> = {}): DevicePrefs => ({ ...DEFAULT_PREFS, printer: 'usb', usbVendor: printer.vendorId, usbProduct: printer.productId, ...p })
const words = (lang: Lang): PaperWords => ({
  t: (k, v) => translate(lang, k, v) ?? k, money: (n) => `${n.toFixed(2)} DH`, qty: String, date: (s) => s.slice(0, 10),
  dir: lang === 'ar' ? 'rtl' : 'ltr', lang,
})
const sale = (customer?: string) => ({
  org: { name: 'Épicerie Atlas', city: 'Fès' }, ticket_code: 'T-0042', created_at: '2026-12-12T10:00:00Z', cashier_name: 'Karim',
  price_level: 'detail', customer: customer ? { name: customer, balance: 0 } : null,
  lines: [{ label: 'Thé vert 250 g', qty: 2, unit_price: 18, line_total: 36 }], subtotal: 36, discount_total: 0,
  total: 36, vat_total: 6, payments: [{ method: 'cash', amount: 36 }], change_given: 0, credit_amount: 0,
})
const PICTURE = [0x1d, 0x76, 0x30, 0x00]

beforeAll(() => { fakeCanvas(); plug({ usb, serial: null }); usb.allowed = [printer] })
beforeEach(() => { printer.sent = []; drawnTexts.length = 0; canvasLog.direction = '' })

describe('which way a ticket goes to paper', () => {
  it('sends a French ticket as the printer’s own text, accents in its table', async () => {
    await printTicket(sale(), words('fr'), prefs({ encoding: 'cp858' }))
    const b = printer.bytes()
    expect(holds(b, PICTURE)).toBe(false)
    expect(drawnTexts).toEqual([])
    expect(holds(b, [0x1b, 0x74, 19])).toBe(true)
    expect(holds(b, [...'Th'].map((c) => c.charCodeAt(0)).concat(0x82))).toBe(true)   // "Thé"
    expect(b.length).toBeLessThan(3000)                                                // a few hundred bytes, not a picture
  })

  it('draws an Arabic ticket as a picture as wide as the roll, right to left', async () => {
    await printTicket(sale(), words('ar'), prefs({ paper: 80 }))
    const b = printer.bytes()
    expect(holds(b, [...PICTURE, 576 / 8, 0])).toBe(true)
    expect(holds(b, [0x1b, 0x74])).toBe(false)                                         // no Arabic code page is trusted
    expect(canvasLog.direction).toBe('rtl')
    expect(canvasLog.width).toBe(576)
    expect(drawnTexts.some((s) => /[؀-ۿ]/.test(s))).toBe(true)
    await printTicket(sale(), words('ar'), prefs({ paper: 58 }))
    expect(canvasLog.width).toBe(384)
  })

  it('draws a French ticket that holds an Arabic name, left to right', async () => {
    await printTicket(sale('محمد العلوي'), words('fr'), prefs())
    expect(holds(printer.bytes(), PICTURE)).toBe(true)
    expect(canvasLog.direction).toBe('ltr')
    expect(drawnTexts.some((s) => s.includes('محمد العلوي'))).toBe(true)
  })
})
