// What the screens call: print this ticket, open the drawer, print a test page.
// Each of these either works or throws a DeviceError whose fault the screen shows as one sentence
// (see device.err.* in the dictionary). A sale is never held up by a printer: the till saves first,
// prints after, and a printing fault is only a message.
import { buildJob } from './escpos'
import type { DevicePrefs } from './prefs'
import { drawRows, testRows, ticketRows, type PaperRow, type PaperWords } from './ticketPaper'
import { DeviceError, deviceSupport, sendSerial, sendUsb } from './transport'

export { DeviceError }

async function send(bytes: Uint8Array, prefs: DevicePrefs): Promise<void> {
  if (prefs.printer === 'usb') return sendUsb(bytes, { vendorId: prefs.usbVendor, productId: prefs.usbProduct })
  if (prefs.printer === 'serial') return sendSerial(bytes, prefs.baud)
  throw new DeviceError('not_chosen')
}

/** The system's own print dialog prints what the page marks with print-area or print-sheet. */
export function systemPrint(): void {
  if (typeof globalThis.print !== 'function') throw new DeviceError('failed')
  globalThis.print()
}

/** Says what is missing before any work is done: a browser without the way to reach the chosen printer. */
function reachable(prefs: DevicePrefs): void {
  const can = deviceSupport()
  if (prefs.printer === 'usb' && !can.usb) throw new DeviceError('no_usb')
  if (prefs.printer === 'serial' && !can.serial) throw new DeviceError('no_serial')
}

async function printRows(rows: PaperRow[], prefs: DevicePrefs, dir: 'ltr' | 'rtl', drawer: boolean, copies = prefs.copies): Promise<void> {
  reachable(prefs)
  const raster = drawRows(rows, prefs.paper, dir)
  await send(buildJob({ raster, copies, cut: true, drawer: drawer && prefs.drawer, drawerPin: prefs.drawerPin }), prefs)
}

/**
 * Prints a sale's ticket the way this computer is set up. With a printer driven directly, `drawer` also
 * opens the cash drawer in the same job. With the system's dialog, the ticket shown on screen is printed.
 */
export async function printTicket(sale: unknown, words: PaperWords, prefs: DevicePrefs, opts: { drawer?: boolean; copies?: number } = {}): Promise<void> {
  if (prefs.printer === 'system') return systemPrint()
  await printRows(ticketRows(sale, words), prefs, words.dir, !!opts.drawer, opts.copies ?? prefs.copies)
}

/** Opens the cash drawer plugged into the receipt printer. Only a printer driven directly can do it. */
export async function kickDrawer(prefs: DevicePrefs): Promise<void> {
  if (prefs.printer === 'system') throw new DeviceError('no_direct')
  if (!prefs.drawer) throw new DeviceError('no_drawer')
  await send(buildJob({ drawer: true, drawerPin: prefs.drawerPin }), prefs)
}

/** A short page in both alphabets, to check the printer, the roll's width and the knife. */
export async function printTestPage(shop: string, words: PaperWords, prefs: DevicePrefs): Promise<void> {
  if (prefs.printer === 'system') return systemPrint()
  await printRows(testRows(shop, prefs.paper, words), prefs, words.dir, false, 1)
}

/** Whether a ticket can leave on its own, with no dialog for the cashier to answer. */
export const printsDirectly = (prefs: DevicePrefs) => prefs.printer !== 'system'
