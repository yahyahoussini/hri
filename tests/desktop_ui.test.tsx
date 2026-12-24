// @vitest-environment jsdom
//
// The shop program's screens inside the desktop program, with a stand-in for its doors: the card of Réglages ›
// Appareils, and a ticket printed through a printer installed in Windows with no window to answer.
import { beforeAll, describe, expect, it } from 'vitest'
import type { DesktopInfo } from '../src/lib/desktop'
import { printerState, reconnect } from '../src/lib/devices/live'
import { loadPrefs, loadSetup } from '../src/lib/devices/prefs'
import { fakeCanvas, holds } from './devices_fakes'
import { check, enterAs, fireEvent, mountApp, open, openTab, screen, tx, waitFor, watchPage, within } from './ui_helpers'

watchPage()
let printers: Array<{ name: string; label: string }> = []
const sent: Array<[string, Uint8Array]> = []
let info: DesktopInfo = { version: '0.1.0', platform: 'win32', canAutoStart: true, autoStart: false, fullScreen: false, dataFolder: 'C:\\Users\\Hassan\\AppData\\Roaming\\HRI' }

describe('inside the desktop program', () => {
  beforeAll(async () => {
    (window as any).hriDesktop = {
      info: async () => info, printers: async () => printers,
      printRaw: async (n: string, b: Uint8Array) => { sent.push([n, b]); return null },
      set: async (p: Partial<DesktopInfo>) => (info = { ...info, ...p }),
    }
    fakeCanvas()
    mountApp()
    await enterAs('owner')
    await open('settings')
    await openTab(tx('settings.tab_devices'))
  }, 180_000)

  it('shows its card, and starts with Windows on demand', async () => {
    const card = await waitFor(() => { const c = document.querySelector<HTMLElement>('[data-desktop]'); if (!c) throw new Error('no card'); return c })
    expect(card.textContent).toContain('0.1.0')
    expect(card.textContent).toContain(info.dataFolder)
    fireEvent.click(within(card).getByRole('switch', { name: tx('desk.auto_start') }))
    await waitFor(() => expect(info.autoStart).toBe(true))
    await waitFor(() => expect(within(card).getByRole('switch', { name: tx('desk.auto_start') }).getAttribute('aria-checked')).toBe('true'))
    check('devices › desktop')
  })

  it('finds the printers of Windows and prints the test ticket straight to the one picked', async () => {
    const wizard = screen.getByTestId('devices-wizard')
    // Before a printer is picked, the drawer's card points at the list of Windows, not at a cable.
    expect(document.body.textContent).toContain(tx('desk.drawer_needs'))
    expect(document.body.textContent).not.toContain(tx('devices.drawer_needs_direct'))
    await within(wizard).findByText(tx('desk.spool_none'))
    printers = [{ name: 'Microsoft Print to PDF', label: 'Microsoft Print to PDF' }, { name: 'POS-80', label: 'POS-80 Caisse' }]
    fireEvent.click(within(wizard).getByRole('button', { name: tx('desk.spool_again') }))
    fireEvent.click(await within(wizard).findByRole('button', { name: 'POS-80 Caisse' }))
    await waitFor(() => expect(loadPrefs()).toMatchObject({ printer: 'spool', spoolName: 'POS-80' }))
    expect(screen.getByTestId('printer-way').textContent).toContain('POS-80')
    fireEvent.click(within(wizard).getByRole('button', { name: tx('devx.print_test') }))
    await within(wizard).findByText(tx('devx.test_came_out'))
    expect(sent.at(-1)![0]).toBe('POS-80')
    expect(holds(sent.at(-1)![1], [0x1d, 0x56, 0x42])).toBe(true)      // the cut
    // Nothing came out: Windows says nothing of a printer switched off, so the advice does.
    fireEvent.click(within(wizard).getByRole('button', { name: tx('devx.no') }))
    await within(wizard).findByText(tx('desk.hint_queue'))
    fireEvent.click(within(wizard).getByRole('button', { name: tx('devx.print_test') }))
    fireEvent.click(await within(wizard).findByRole('button', { name: tx('devx.yes_good') }))
    await waitFor(() => expect(loadSetup().printer).toBe('done'))
    // The drawer opens through the same printer.
    fireEvent.click(await within(wizard).findByRole('button', { name: tx('devices.open_drawer') }))
    await within(wizard).findByText(tx('devx.drawer_opened_q'))
    expect(holds(sent.at(-1)![1], [0x1b, 0x70, 0])).toBe(true)
    // The till never calls it "ready": it cannot know.
    expect(printerState()).toBe('spool')
    expect(await reconnect()).toBe('spool')
    printers = []
    expect(await reconnect()).toBe('off')
    check('devices › a printer of Windows')
  })
})
