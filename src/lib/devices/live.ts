// Where the receipt printer stands right now, for the till's header and the print trouble dialog.
//   - At the program's start, a printer the browser was already allowed to use is found again without
//     any click (WebUSB getDevices, Web Serial getPorts): nothing to choose again after a restart.
//   - Plugging a printer in or pulling it out updates the state by itself.
//   - A ticket that could not be printed is kept here with the way to try again or to print it with
//     Windows; the sale itself is already saved, so the ticket is never lost (Tickets prints it again).
import { useEffect, useSyncExternalStore } from 'react'
import { loadPrefs, savePrefs } from './prefs'
import type { PaperRow } from './ticketPaper'
import { allowedDevices, onPlug, windowsPrinters, type DeviceFault } from './transport'

/**
 * ready: a printer driven directly is there; windows: tickets go through the print window; off: chosen but not there;
 * spool: Windows knows the printer chosen. Not "ready": Windows also takes a ticket for a printer that is switched off.
 */
export type PrinterState = 'checking' | 'ready' | 'spool' | 'off' | 'windows'

let state: PrinterState = 'checking'
const subs = new Set<() => void>()
const tell = () => { for (const f of subs) f() }
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }

export function printerState(): PrinterState { return state }
export function setPrinterState(next: PrinterState): void { if (next !== state) { state = next; tell() } }

/** Looks for the chosen printer among the devices the browser already allows, and says where it stands. */
export async function reconnect(): Promise<PrinterState> {
  const p = loadPrefs()
  if (p.printer === 'system') { setPrinterState('windows'); return state }
  if (p.printer === 'spool') {
    setPrinterState((await windowsPrinters()).some((x) => x.name === p.spoolName) ? 'spool' : 'off')
    return state
  }
  const allowed = await allowedDevices()
  if (p.printer === 'usb') {
    const list = allowed.usb ?? []
    let found = list.some((d) => d.vendorId === p.usbVendor && d.productId === p.usbProduct)
    // Chosen as USB but the exact printer was never noted (an older set-up): one allowed device is it.
    if (!found && (p.usbVendor === null || p.usbProduct === null) && list.length === 1) {
      savePrefs({ usbVendor: list[0].vendorId, usbProduct: list[0].productId })
      found = true
    }
    setPrinterState(found ? 'ready' : 'off')
  } else {
    setPrinterState((allowed.serial ?? 0) > 0 ? 'ready' : 'off')
  }
  return state
}

let started = false
/** Once per page: the silent reconnection at start, and again whenever a device or a choice changes. */
export function startDevices(): void {
  if (started || typeof window === 'undefined') return
  started = true
  const again = () => { void reconnect() }
  again()
  onPlug(again)
  window.addEventListener('hri-device-prefs', again)
  window.addEventListener('storage', again)
}

/** The printer's state, kept fresh. */
export function usePrinterState(): PrinterState {
  useEffect(startDevices, [])
  return useSyncExternalStore(subscribe, printerState, printerState)
}

// ───────── A ticket that did not come out ─────────
export interface PrintTrouble {
  fault: DeviceFault
  /** The ticket, ready to print through the window instead. */
  rows: PaperRow[]; paper: 80 | 58; dir: 'ltr' | 'rtl'
  /** Sends the same ticket to the printer again. */
  retry: () => Promise<void>
}
let trouble: PrintTrouble | null = null
const troubleSubs = new Set<() => void>()
export function reportTrouble(t: PrintTrouble | null): void { trouble = t; for (const f of troubleSubs) f() }
export function currentTrouble(): PrintTrouble | null { return trouble }
export function useTrouble(): PrintTrouble | null {
  return useSyncExternalStore((f) => { troubleSubs.add(f); return () => { troubleSubs.delete(f) } }, currentTrouble, currentTrouble)
}
