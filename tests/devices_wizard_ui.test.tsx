// @vitest-environment jsdom
//
// "Brancher mes appareils": the guided set-up, done by clicking as the owner, with a fake USB printer
// (what HRI sends is read byte for byte), a fake canvas, and keys sent the way a scanner sends them.
// No real printer, drawer or scanner is tried here.
import { beforeAll, describe, expect, it } from 'vitest'
import { loadPrefs, loadSetup } from '../src/lib/devices/prefs'
import { ARABIC_SAMPLE, TEST_BARCODE } from '../src/lib/devices/print'
import { FakeUsb, FakeUsbPrinter, drawnTexts, fakeCanvas, holds, plug } from './devices_fakes'
import { check, enterAs, fireEvent, mountApp, open, openTab, screen, sleep, tx, waitFor, watchPage, within } from './ui_helpers'

watchPage()
const usb = new FakeUsb()
const printer = new FakeUsbPrinter()
let printed: string | null = null

const wizard = () => screen.getByTestId('devices-wizard')
const inWizard = (name: string) => within(wizard()).getByRole('button', { name })
const step = (id: string) => wizard().querySelector<HTMLElement>(`[data-step="${id}"]`)!
const summary = () => screen.getByTestId('devices-summary').textContent ?? ''
/** Keys as a scanner types them: a burst, then Enter (or not). */
const scan = (code: string, enter = true) => {
  for (const k of code) fireEvent.keyDown(document.body, { key: k })
  if (enter) fireEvent.keyDown(document.body, { key: 'Enter' })
}

describe('the guided set-up of the devices', () => {
  beforeAll(async () => {
    localStorage.setItem('hri.devices.preset', JSON.stringify({ printer: { width: 58, link: 'usb' }, drawer: true, scanner: true, card: false, junk: 1 }))
    ;(window as unknown as { print: () => void }).print = () => { printed = document.querySelector('[data-hri-paper]')?.textContent ?? null }
    fakeCanvas()
    plug({ usb, serial: null })
    mountApp()
    await enterAs('owner')
    await open('settings')
    await openTab(tx('settings.tab_devices'))
  }, 180_000)

  it('starts from the seller’s plan: 58 mm, no card terminal', async () => {
    expect(wizard().textContent).toContain(tx('devx.title'))
    expect(wizard().textContent).toContain(tx('devx.preset_used'))
    await waitFor(() => expect(loadPrefs().paper).toBe(58))
    expect(within(wizard()).getByRole('button', { name: '58 mm' }).getAttribute('aria-pressed')).toBe('true')
    expect(summary()).toContain(tx('devx.sum_card_none'))
    check('devices › set-up')
  })

  it('connects the USB printer and prints the test ticket: drawn Arabic, French accents as text, barcode, cut', async () => {
    usb.pick = null
    fireEvent.click(inWizard(tx('devx.connect')))
    await sleep(30)
    expect(loadPrefs().printer).not.toBe('usb')                           // the chooser was closed: nothing changes
    usb.pick = printer
    fireEvent.click(inWizard(tx('devx.connect')))
    await waitFor(() => expect(screen.getByTestId('printer-way').textContent).toContain('EPSON TM-T20II'))
    expect(loadPrefs()).toMatchObject({ printer: 'usb', usbVendor: 0x04b8, usbProduct: 0x0e15 })
    fireEvent.click(inWizard(tx('devx.print_test')))
    await within(wizard()).findByText(tx('devx.test_came_out'))
    const b = printer.bytes()
    expect(holds(b, [0x1d, 0x76, 0x30, 0x00, 384 / 8, 0])).toBe(true)  // a picture 58 mm wide (384 dots)
    expect(drawnTexts).toContain(ARABIC_SAMPLE)                           // Arabic drawn, never sent as text
    expect(holds(b, [0x1b, 0x74, 2])).toBe(true)                          // the French table (PC850)…
    expect(holds(b, [0x43, 0x72, 0x8a, 0x6d, 0x65])).toBe(true)           // …and "Crème" in it
    expect(holds(b, [0x1d, 0x6b, 67, 13, ...[...TEST_BARCODE].map((c) => c.charCodeAt(0))])).toBe(true)
    expect(holds(b, [0x1d, 0x56, 0x42])).toBe(true)                       // the cut
    fireEvent.click(inWizard(tx('devx.yes_good')))
    await waitFor(() => expect(loadSetup().printer).toBe('done'))
    expect(step('printer').textContent).toContain(tx('devx.ready'))
    check('devices › printer ready')
  })

  it('opens the drawer, and tries the other pin when the first does not open it', async () => {
    await waitFor(() => expect(step('drawer').querySelector('[aria-expanded=true]')).not.toBeNull())
    printer.sent = []
    fireEvent.click(inWizard(tx('devices.open_drawer')))
    await within(wizard()).findByText(tx('devx.drawer_opened_q'))
    expect(holds(printer.bytes(), [0x1b, 0x70, 0])).toBe(true)
    fireEvent.click(inWizard(tx('devx.no')))
    await within(wizard()).findByText(tx('devx.drawer_try_pin'))
    printer.sent = []
    fireEvent.click(inWizard(tx('devx.other_pin', { pin: 5 })))
    await within(wizard()).findByText(tx('devx.drawer_opened_q'))
    expect(holds(printer.bytes(), [0x1b, 0x70, 1])).toBe(true)
    fireEvent.click(inWizard(tx('devx.yes_opened')))
    await waitFor(() => expect(loadSetup().drawer).toBe('done'))
    expect(loadPrefs()).toMatchObject({ drawer: true, drawerPin: 1 })
  })

  it('reads a scan, and says what to change when the scanner sends no Enter', async () => {
    await waitFor(() => expect(step('scanner').querySelector('[aria-expanded=true]')).not.toBeNull())
    scan('6111000000021', false)
    await waitFor(() => expect(screen.getByTestId('scan-result').textContent).toContain(tx('devx.enter_no')), { timeout: 3000 })
    expect(screen.getByTestId('scan-result').textContent).toContain('6111000000021')
    expect(wizard().textContent).toContain(tx('devx.enter_fix'))
    expect(loadSetup().scanner).toBeUndefined()
    scan('6111000000014')
    await waitFor(() => expect(loadSetup().scanner).toBe('done'))
    expect(step('scanner').textContent).toContain(tx('devx.enter_yes'))   // the result stays in view
    fireEvent.click(inWizard(tx('devx.next')))
    await waitFor(() => expect(step('scanner').querySelector('[aria-expanded=true]')).toBeNull())
    // Every step answered: the summary says the computer is ready.
    await waitFor(() => expect(summary()).toContain(tx('devx.sum_finished')))
    expect(summary()).toContain(tx('devx.ready_count', { n: 3 }))
    expect(summary()).toContain(tx('devx.sum_printer_ok', { width: 58 }))
    check('devices › all done')
  })

  it('prints the test through the Windows print window, with the barcode drawn', async () => {
    fireEvent.click(within(step('printer')).getByRole('button', { expanded: false }))
    fireEvent.click(inWizard(tx('devx.use_windows')))
    await waitFor(() => expect(loadPrefs().printer).toBe('system'))
    expect(screen.getByTestId('printer-way').textContent).toBe(tx('devx.way_windows'))
    fireEvent.click(inWizard(tx('devx.print_test')))
    await within(wizard()).findByText(tx('devx.test_came_out'))
    expect(printed).toContain(ARABIC_SAMPLE)
    expect(printed).toContain(TEST_BARCODE)
    expect(document.querySelector('[data-hri-paper]')).toBeNull()        // the paper block is gone after printing
    check('devices › windows')
  })

  it('sets width, accents, cut and drawer pin at once from the usual settings of a common printer', async () => {
    const usual = within(wizard()).getByRole('combobox', { name: tx('devx.usual') }) as HTMLSelectElement
    expect([...usual.options].map((o) => o.textContent)).toContain(tx('devx.usual_generic', { width: 58 }))
    fireEvent.change(usual, { target: { value: 'xprinter_58' } })
    await waitFor(() => expect(loadPrefs()).toMatchObject({ profile: 'xprinter_58', paper: 58, encoding: 'cp850', cutMode: 'none', drawerPin: 0 }))
    usb.pick = printer
    fireEvent.click(inWizard(tx('devx.connect')))
    await waitFor(() => expect(loadPrefs().printer).toBe('usb'))
    printer.sent = []
    fireEvent.click(inWizard(tx('devx.print_test')))
    await within(wizard()).findByText(tx('devx.test_came_out'))
    expect(holds(printer.bytes(), [0x1b, 0x74, 2])).toBe(true)
    expect(holds(printer.bytes(), [0x1d, 0x56])).toBe(false)               // no knife on this one: no cut sent
    fireEvent.change(usual, { target: { value: 'epson_t88' } })
    await waitFor(() => expect(loadPrefs()).toMatchObject({ paper: 80, encoding: 'cp858', cutMode: 'partial' }))
    printer.sent = []
    fireEvent.click(inWizard(tx('devx.print_test')))
    await waitFor(() => expect(holds(printer.bytes(), [0x1b, 0x74, 19])).toBe(true))
    expect(holds(printer.bytes(), [0x1d, 0x76, 0x30, 0x00, 576 / 8, 0])).toBe(true)
    expect(holds(printer.bytes(), [0x1d, 0x56, 0x42])).toBe(true)
    check('devices › usual settings')
  })

  it('reads a scanner set to the wrong keyboard, says what to change, and the till’s listener reads it too', async () => {
    fireEvent.click(within(step('scanner')).getByRole('button', { expanded: false }))
    await waitFor(() => expect(step('scanner').querySelector('[aria-expanded=true]')).not.toBeNull())
    const azerty = [...'6111000000014'].map((d) => '&é"\'(-è_çà'['1234567890'.indexOf(d)]).join('')
    scan(azerty)
    fireEvent.keyDown(document.body, { key: 'Enter' })                    // the line feed after the carriage return
    await waitFor(() => expect(wizard().textContent).toContain(tx('devx.layout_azerty')))
    expect(screen.getByTestId('scan-result').textContent).toContain('6111000000014')
    // The older test card below listens the way the till does (useScanner): it finds the product.
    await waitFor(() => expect(document.querySelector('main')!.textContent).toContain('Sucre pain 2 kg'), { timeout: 10_000 })
    check('devices › keyboard mix-up')
  })
})
