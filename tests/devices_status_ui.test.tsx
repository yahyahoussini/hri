// @vitest-environment jsdom
//
// The printer's state in the till's header: ready, not connected, through Windows; one tap opens
// Settings › Devices; it also brings the window for a ticket that did not come out. Fake WebUSB only.
import { beforeAll, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { DEFAULT_PREFS, savePrefs } from '../src/lib/devices/prefs'
import { printTicket } from '../src/lib/devices/print'
import { DeviceStatus, DevicesWatcher } from '../src/lib/devices/status'
import { I18nProvider, translate } from '../src/lib/i18n'
import { SessionContext, type Session } from '../src/lib/session'
import { settingsTab } from '../src/screens/Settings'
import { ToastProvider } from '../src/ui/kit'
import { FakeUsb, FakeUsbPrinter, fakeCanvas, plug } from './devices_fakes'

const tx = (k: string) => translate('fr', k)!
const usb = new FakeUsb()
const printer = new FakeUsbPrinter()
const went: string[] = []
const session = (manager: boolean) => ({ can: (p: string) => manager && p === 'org.manage', go: (x: string) => { went.push(x) } }) as unknown as Session
const pill = () => document.querySelector<HTMLButtonElement>('[data-printer-state]')!
const mount = (manager = true) => render(
  <I18nProvider><ToastProvider><SessionContext.Provider value={session(manager)}><DeviceStatus /></SessionContext.Provider></ToastProvider></I18nProvider>)

beforeAll(() => { localStorage.setItem('hri.lang', 'fr'); fakeCanvas(); plug({ usb, serial: null }) })

describe('the printer’s state in the till’s header', () => {
  it('says Windows, ready, then not connected when the printer is pulled out', async () => {
    savePrefs({ printer: 'system' })
    mount()
    await waitFor(() => expect(pill().dataset.printerState).toBe('windows'))
    expect(pill().textContent).toBe(tx('devx.status_windows'))
    usb.allowed = [printer]
    act(() => { savePrefs({ printer: 'usb', usbVendor: printer.vendorId, usbProduct: printer.productId }) })
    await waitFor(() => expect(pill().textContent).toBe(tx('devx.status_ready')))
    printer.off = true
    act(() => usb.fire('disconnect'))
    await waitFor(() => expect(pill().textContent).toBe(tx('devx.status_off')))
  })

  it('opens Settings › Devices in one tap', () => {
    fireEvent.click(pill())
    expect(went).toEqual(['settings'])
    expect(settingsTab.next).toBe('devices')
    settingsTab.next = null
  })

  it('brings the window to try a ticket again', async () => {
    const sale = { org: { name: 'Épicerie' }, ticket_code: 'T-7', created_at: '2026-12-12T10:00:00Z', lines: [], payments: [], total: 0, vat_total: 0 }
    const words = { t: (k: string) => translate('fr', k) ?? k, money: (n: number) => String(n), qty: String, date: (s: string) => s, dir: 'ltr' as const, lang: 'fr' }
    await act(async () => { await printTicket(sale, words, { ...DEFAULT_PREFS, printer: 'usb', usbVendor: printer.vendorId, usbProduct: printer.productId }).catch(() => undefined) })
    await screen.findByText(tx('devx.trouble_title'))
    fireEvent.click(screen.getByLabelText('×'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    cleanup()
  })

  it('tells a cashier to call the manager instead of opening the settings', async () => {
    mount(false)
    fireEvent.click(pill())
    await waitFor(() => expect(document.querySelector('[aria-live=polite]')?.textContent).toContain(tx('devx.status_no_right')))
    expect(went).toEqual(['settings'])
  })

  it('watches from the program’s frame: one window, even with the header piece mounted too', async () => {
    cleanup()
    printer.off = true
    render(<I18nProvider><ToastProvider><SessionContext.Provider value={session(true)}><DevicesWatcher /><DeviceStatus /></SessionContext.Provider></ToastProvider></I18nProvider>)
    const sale = { org: { name: 'Épicerie' }, ticket_code: 'T-8', created_at: '2026-12-12T10:00:00Z', lines: [], payments: [], total: 0, vat_total: 0 }
    const words = { t: (k: string) => translate('fr', k) ?? k, money: (n: number) => String(n), qty: String, date: (s: string) => s, dir: 'ltr' as const, lang: 'fr' }
    await act(async () => { await printTicket(sale, words, { ...DEFAULT_PREFS, printer: 'usb', usbVendor: printer.vendorId, usbProduct: printer.productId }).catch(() => undefined) })
    await screen.findByText(tx('devx.trouble_title'))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    cleanup()
  })
})
