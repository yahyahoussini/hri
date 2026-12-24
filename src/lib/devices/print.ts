// What the screens call: print this ticket, open the drawer, print a test page.
// Each of these either works or throws a DeviceError whose fault the screen shows as one sentence
// (see device.err.* in the dictionary). A sale is never held up by a printer: the till saves first,
// prints after, and a printing fault is only a message.
import { barcodeEan13, buildJob, concat } from './escpos'
import { needsPicture, textRows } from './textTicket'
import { printRowsWithWindow } from './windowPrint'
import type { DevicePrefs } from './prefs'
import { drawRows, testRows, ticketRows, type PaperRow, type PaperWords } from './ticketPaper'
import { reportTrouble, setPrinterState } from './live'
import { DeviceError, deviceSupport, sendSerial, sendSpool, sendUsb } from './transport'

export { DeviceError }

/** Longest wait for a printer before giving up: a printer that hangs must never hold the till. */
const PRINT_WAIT = 12_000
const DRAWER_WAIT = 4_000

async function send(bytes: Uint8Array, prefs: DevicePrefs, wait = PRINT_WAIT): Promise<void> {
  const go = prefs.printer === 'usb' ? sendUsb(bytes, { vendorId: prefs.usbVendor, productId: prefs.usbProduct })
    : prefs.printer === 'serial' ? sendSerial(bytes, prefs.baud)
      : prefs.printer === 'spool' ? sendSpool(bytes, prefs.spoolName)
      : Promise.reject(new DeviceError('not_chosen'))
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new DeviceError('failed', 'no answer')), wait) })
  try {
    await Promise.race([go, late])
    setPrinterState(prefs.printer === 'spool' ? 'spool' : 'ready')
  } catch (e) {
    if (e instanceof DeviceError && ['not_found', 'failed', 'busy'].includes(e.fault)) setPrinterState('off')
    throw e
  } finally { clearTimeout(timer) }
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
  if (prefs.printer === 'spool' && !can.spool) throw new DeviceError('no_spool')
}

/**
 * Sends rows to a printer driven directly, the fast way when it can: a ticket in French or English goes
 * as the printer's own text (a few hundred bytes, accents in its table); a ticket in Arabic, or with any
 * Arabic letter in it (a customer's name, a product's Arabic label), is drawn as a picture at the roll's
 * width, right to left when the ticket is in Arabic, because printer fonts cannot join Arabic letters.
 */
async function printRows(rows: PaperRow[], prefs: DevicePrefs, words: Pick<PaperWords, 'dir' | 'lang'>, drawer: boolean, copies = prefs.copies): Promise<void> {
  reachable(prefs)
  const common = { copies, cut: true, cutMode: prefs.cutMode, drawer: drawer && prefs.drawer, drawerPin: prefs.drawerPin }
  if (needsPicture(rows, words.lang)) {
    const raster = drawRows(rows, prefs.paper, words.lang === 'ar' ? 'rtl' : words.dir)
    await send(buildJob({ ...common, raster }), prefs)
  } else {
    await send(buildJob({ ...common, tail: textRows(rows, prefs.paper, prefs.encoding) }), prefs)
  }
}

/**
 * Prints a sale's ticket the way this computer is set up. With a printer driven directly, `drawer` also
 * opens the cash drawer in the same job. With the system's dialog, the ticket shown on screen is printed.
 */
export async function printTicket(sale: unknown, words: PaperWords, prefs: DevicePrefs, opts: { drawer?: boolean; copies?: number } = {}): Promise<void> {
  if (prefs.printer === 'system') return systemPrint()
  const rows = ticketRows(sale, words)
  try {
    await printRows(rows, prefs, words, !!opts.drawer, opts.copies ?? prefs.copies)
    reportTrouble(null)
  } catch (e) {
    // The sale is saved already: offer to try again or to print with Windows (see PrintTroubleDialog).
    const fault = e instanceof DeviceError ? e.fault : 'failed'
    reportTrouble({ fault, rows, paper: prefs.paper, dir: words.dir, retry: () => printTicket(sale, words, prefs, { copies: opts.copies }) })
    throw e
  }
}

/**
 * Prints another paper than a sale's ticket (a payment receipt) the way this computer is set up. With a printer
 * driven directly, `drawer` also opens the cash drawer in the same job. With the system's dialog, what the page
 * marks for printing is printed.
 */
export async function printPaper(rows: PaperRow[], words: PaperWords, prefs: DevicePrefs, opts: { drawer?: boolean } = {}): Promise<void> {
  if (prefs.printer === 'system') return systemPrint()
  await printRows(rows, prefs, words, !!opts.drawer, 1)
}

/** Opens the cash drawer plugged into the receipt printer. Only a printer driven directly can do it. */
export async function kickDrawer(prefs: DevicePrefs): Promise<void> {
  if (prefs.printer === 'system') throw new DeviceError('no_direct')
  if (!prefs.drawer) throw new DeviceError('no_drawer')
  await send(buildJob({ drawer: true, drawerPin: prefs.drawerPin }), prefs, DRAWER_WAIT)
}

/** A short page in both alphabets, to check the printer, the roll's width and the knife. */
export async function printTestPage(shop: string, words: PaperWords, prefs: DevicePrefs): Promise<void> {
  if (prefs.printer === 'system') return systemPrint()
  await printRows(testRows(shop, prefs.paper, words), prefs, words, false, 1)
}

/** Whether a ticket can leave on its own, with no dialog for the cashier to answer. */
export const printsDirectly = (prefs: DevicePrefs) => prefs.printer !== 'system'

// ───────── The guided set-up's test ticket ─────────
/** A right EAN-13 code for the test ticket's barcode (the demo shop's sugar). */
export const TEST_BARCODE = '6111000000014'
/** French accents as the printer's own font must show them: the line to look at on paper. */
export const ACCENTS_SAMPLE = 'Crème, thé, pâtes, œufs : déjà payé à côté. ÉÈÊÀÇ'
/** One line of Arabic: drawn, joined and right to left, whatever the printer's fonts. */
export const ARABIC_SAMPLE = 'تجربة الطباعة: سكر، زيت، شاي'

/** What the test ticket says, in two parts: drawn (any language) and sent as the printer's own text (accents). */
export function testTicketRows(shop: string, paper: 80 | 58, w: PaperWords): { drawn: PaperRow[]; text: PaperRow[] } {
  return {
    drawn: [
      { kind: 'text', text: shop || 'HRI', align: 'center', size: 'l', bold: true },
      { kind: 'text', text: w.t('devx.test_title'), align: 'center', size: 'm', bold: true },
      { kind: 'text', text: ARABIC_SAMPLE, align: 'center', size: 'm' },
      { kind: 'text', text: w.t('devx.test_look'), align: 'center', size: 's' },
      { kind: 'rule' },
    ],
    text: [
      { kind: 'text', text: ACCENTS_SAMPLE, align: 'start', size: 'm' },
      { kind: 'pair', left: 'HRI', right: `${paper} mm`, size: 'm', bold: true },
      { kind: 'gap' },
    ],
  }
}

/**
 * The guided set-up's test: shop name, a line in Arabic (drawn), French accents in the printer's own font,
 * a barcode drawn by the printer, then the cut. Through the browser's window when that is the choice.
 */
export async function printTestTicket(shop: string, words: PaperWords, prefs: DevicePrefs): Promise<void> {
  const { drawn, text } = testTicketRows(shop, prefs.paper, words)
  if (prefs.printer === 'system') return printRowsWithWindow([...drawn, ...text], prefs.paper, words.dir, TEST_BARCODE)
  reachable(prefs)
  const raster = drawRows(drawn, prefs.paper, words.dir)
  const tail = concat(textRows(text, prefs.paper, prefs.encoding), barcodeEan13(TEST_BARCODE))
  await send(buildJob({ raster, tail, copies: 1, cut: true, cutMode: prefs.cutMode }), prefs)
}
