// @vitest-environment jsdom
//
// The printer found again without clicks, and a ticket that did not come out: "Réessayer" and
// "Imprimer avec Windows". Fakes of WebUSB and Web Serial stand for the devices; nothing real is tried.
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { currentTrouble, printerState, reconnect, reportTrouble } from '../src/lib/devices/live'
import { DEFAULT_PREFS, loadPrefs, savePrefs, type DevicePrefs } from '../src/lib/devices/prefs'
import { DeviceError, kickDrawer, printTicket } from '../src/lib/devices/print'
import type { PaperWords } from '../src/lib/devices/ticketPaper'
import { PrintTroubleDialog } from '../src/lib/devices/trouble'
import { I18nProvider, translate } from '../src/lib/i18n'
import { ToastProvider } from '../src/ui/kit'
import { FakeSerial, FakeSerialPort, FakeUsb, FakeUsbPrinter, fakeCanvas, plug } from './devices_fakes'

const tx = (k: string, v?: Record<string, string | number>) => translate('fr', k, v)!
const words: PaperWords = {
  t: (k, v) => translate('fr', k, v) ?? k, money: (n) => `${n.toFixed(2).replace('.', ',')} DH`, qty: (n) => String(n),
  date: (iso) => iso.slice(0, 10), dir: 'ltr', lang: 'fr',
}
const sale = {
  org: { name: 'Épicerie Atlas', city: 'Fès' }, ticket_code: 'T-0042', created_at: '2026-12-12T10:00:00Z', cashier_name: 'Karim',
  price_level: 'detail', lines: [{ label: 'Sucre pain 2 kg', qty: 2, unit_price: 21, line_total: 42 }], subtotal: 42, discount_total: 0,
  total: 42, vat_total: 7, payments: [{ method: 'cash', amount: 42 }], change_given: 0, credit_amount: 0,
}

const usb = new FakeUsb()
const serial = new FakeSerial()
const printer = new FakeUsbPrinter()
const prefs = (p: Partial<DevicePrefs> = {}): DevicePrefs => ({ ...DEFAULT_PREFS, printer: 'usb', usbVendor: printer.vendorId, usbProduct: printer.productId, ...p })

beforeAll(() => { fakeCanvas(); plug({ usb, serial }) })
afterEach(() => { cleanup(); reportTrouble(null) })

describe('the printer found again without clicks', () => {
  it('knows a USB printer the browser already allows, and follows it being pulled out and plugged back', async () => {
    usb.allowed = [printer]
    savePrefs(prefs())
    expect(await reconnect()).toBe('ready')
    printer.off = true
    usb.fire('disconnect')
    expect(await reconnect()).toBe('off')
    printer.off = false
    expect(await reconnect()).toBe('ready')
  })

  it('notes the printer of an older set-up that chose USB without naming it', async () => {
    savePrefs({ printer: 'usb', usbVendor: null, usbProduct: null })
    usb.allowed = [printer]
    expect(await reconnect()).toBe('ready')
    expect(loadPrefs()).toMatchObject({ usbVendor: printer.vendorId, usbProduct: printer.productId })
  })

  it('finds a serial port already allowed; says Windows when that is the choice', async () => {
    savePrefs({ printer: 'serial' })
    serial.allowed = []
    expect(await reconnect()).toBe('off')
    serial.allowed = [new FakeSerialPort()]
    expect(await reconnect()).toBe('ready')
    savePrefs({ printer: 'system' })
    expect(await reconnect()).toBe('windows')
  })
})

describe('a ticket that did not come out', () => {
  const mount = () => render(<I18nProvider><ToastProvider><PrintTroubleDialog /><PrintTroubleDialog /></ToastProvider></I18nProvider>)

  it('offers to try again, and prints when the printer is back', async () => {
    localStorage.setItem('hri.lang', 'fr')
    usb.allowed = [printer]
    printer.off = true
    mount()
    await expect(printTicket(sale, words, prefs())).rejects.toBeInstanceOf(DeviceError)
    expect(printerState()).toBe('off')
    await screen.findByText(tx('devx.trouble_title'))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)                    // mounted twice, shown once
    expect(document.body.textContent).toContain(tx('devx.trouble_saved'))
    fireEvent.click(screen.getByRole('button', { name: tx('devx.trouble_retry') }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeNull())   // still off: it stays
    printer.off = false
    printer.sent = []
    fireEvent.click(screen.getByRole('button', { name: tx('devx.trouble_retry') }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(printer.sent.length).toBeGreaterThan(0)
    expect(printerState()).toBe('ready')
  })

  it('prints the same ticket through the Windows print window', async () => {
    printer.off = true
    let printed = ''
    ;(window as unknown as { print: () => void }).print = () => { printed = document.querySelector('[data-hri-paper]')?.textContent ?? '' }
    mount()
    await printTicket(sale, words, prefs()).catch(() => undefined)
    await screen.findByText(tx('devx.trouble_title'))
    fireEvent.click(screen.getByRole('button', { name: tx('devx.trouble_windows') }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(printed).toContain('T-0042')
    expect(printed).toContain('Sucre pain 2 kg')
    expect(currentTrouble()).toBeNull()
    printer.off = false
  })

  it('never lets a drawer that does not answer hold the till', async () => {
    const stuck = new FakeUsbPrinter(0x0416, 0x5011, 'POS-80')
    stuck.transferOut = () => new Promise(() => {})                       // never answers
    usb.allowed = [stuck]
    const t0 = Date.now()
    await expect(kickDrawer(prefs({ usbVendor: 0x0416, usbProduct: 0x5011, drawer: true }))).rejects.toMatchObject({ fault: 'failed' })
    expect(Date.now() - t0).toBeLessThan(6000)
  }, 10_000)
})
