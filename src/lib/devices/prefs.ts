// What is plugged into THIS computer: the receipt printer, the drawer, the card terminal.
// These choices belong to the machine, not to the shop (the back office and the till on the
// counter do not share a printer), so they live in the browser's own storage, one key each,
// under hri.device.*.
import { useEffect, useState } from 'react'

export type PrinterKind = 'system' | 'usb' | 'serial'

export interface DevicePrefs {
  /** How tickets reach paper: the system's print dialog, or straight to an ESC/POS printer over USB or a serial port. */
  printer: PrinterKind
  /** Width of the roll, in mm. */
  paper: 80 | 58
  /** Tickets printed per sale. */
  copies: number
  /** Print as soon as a sale is saved, without asking. */
  autoPrint: boolean
  /** A cash drawer is plugged into the receipt printer. */
  drawer: boolean
  /** Which pin of the printer's drawer connector carries the pulse (0 = pin 2, 1 = pin 5). */
  drawerPin: 0 | 1
  /** Speed of the serial port, in bauds. */
  baud: number
  /** The USB printer chosen last time, to find it again without asking. */
  usbVendor: number | null
  usbProduct: number | null
  /** A card payment cannot be saved without the authorisation number printed on the terminal's slip. */
  cardRefRequired: boolean
}

export const DEFAULT_PREFS: DevicePrefs = {
  printer: 'system', paper: 80, copies: 1, autoPrint: false, drawer: false, drawerPin: 0, baud: 9600,
  usbVendor: null, usbProduct: null, cardRefRequired: false,
}

const KEYS: Record<keyof DevicePrefs, string> = {
  printer: 'hri.device.printer', paper: 'hri.device.paper', copies: 'hri.device.copies', autoPrint: 'hri.device.auto_print',
  drawer: 'hri.device.drawer', drawerPin: 'hri.device.drawer_pin', baud: 'hri.device.baud',
  usbVendor: 'hri.device.usb_vendor', usbProduct: 'hri.device.usb_product', cardRefRequired: 'hri.device.card_ref',
}
const CHANGED = 'hri-device-prefs'

function store(): Storage | null {
  try { return globalThis.localStorage ?? null } catch { return null }   // storage can be switched off in the browser
}

/** Reads the choices, falling back to a safe default for anything missing or damaged. */
export function loadPrefs(): DevicePrefs {
  const s = store()
  const raw = (k: keyof DevicePrefs): string | null => { try { return s?.getItem(KEYS[k]) ?? null } catch { return null } }
  const int = (k: keyof DevicePrefs, ok: (n: number) => boolean, fallback: number | null) => {
    const v = raw(k)
    const n = v === null || v === '' ? NaN : Number(v)
    return Number.isInteger(n) && ok(n) ? n : fallback
  }
  const flag = (k: keyof DevicePrefs, fallback: boolean) => { const v = raw(k); return v === '1' ? true : v === '0' ? false : fallback }
  const printer = raw('printer')
  return {
    printer: printer === 'usb' || printer === 'serial' ? printer : 'system',
    paper: int('paper', (n) => n === 58 || n === 80, 80) as 80 | 58,
    copies: int('copies', (n) => n >= 1 && n <= 3, 1) as number,
    autoPrint: flag('autoPrint', DEFAULT_PREFS.autoPrint),
    drawer: flag('drawer', DEFAULT_PREFS.drawer),
    drawerPin: int('drawerPin', (n) => n === 0 || n === 1, 0) as 0 | 1,
    baud: int('baud', (n) => [9600, 19200, 38400, 57600, 115200].includes(n), 9600) as number,
    usbVendor: int('usbVendor', (n) => n >= 0 && n <= 0xffff, null),
    usbProduct: int('usbProduct', (n) => n >= 0 && n <= 0xffff, null),
    cardRefRequired: flag('cardRefRequired', DEFAULT_PREFS.cardRefRequired),
  }
}

/** Saves some of the choices and tells every open screen. Returns false when the browser refuses to store. */
export function savePrefs(patch: Partial<DevicePrefs>): boolean {
  const s = store()
  if (!s) return false
  try {
    for (const [k, v] of Object.entries(patch) as Array<[keyof DevicePrefs, DevicePrefs[keyof DevicePrefs]]>) {
      if (v === null || v === undefined) s.removeItem(KEYS[k])
      else s.setItem(KEYS[k], typeof v === 'boolean' ? (v ? '1' : '0') : String(v))
    }
  } catch { return false }
  globalThis.dispatchEvent?.(new Event(CHANGED))
  return true
}

/** The choices, kept fresh when another screen (or another tab) changes them. */
export function useDevicePrefs(): [DevicePrefs, (patch: Partial<DevicePrefs>) => boolean] {
  const [prefs, setPrefs] = useState(loadPrefs)
  useEffect(() => {
    const refresh = () => setPrefs(loadPrefs())
    window.addEventListener(CHANGED, refresh)
    window.addEventListener('storage', refresh)
    return () => { window.removeEventListener(CHANGED, refresh); window.removeEventListener('storage', refresh) }
  }, [])
  return [prefs, savePrefs]
}
