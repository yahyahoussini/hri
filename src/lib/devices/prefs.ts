// What is plugged into THIS computer: the receipt printer, the drawer, the card terminal.
// These choices belong to the machine, not to the shop (the back office and the till on the
// counter do not share a printer), so they live in the browser's own storage, one key each,
// under hri.device.*.
import { useEffect, useState } from 'react'
import type { Encoding } from './codepage'
import type { CutMode } from './escpos'

export type PrinterKind = 'system' | 'usb' | 'serial' | 'spool'

export interface DevicePrefs {
  /**
   * How tickets reach paper: the system's print dialog, or straight to an ESC/POS printer over USB or a serial port,
   * or ('spool', in the desktop program only) through a printer installed in Windows, with its usual driver.
   */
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
  /** The name, in Windows, of the printer that takes the tickets ('spool'). */
  spoolName: string | null
  /** A card payment cannot be saved without the authorisation number printed on the terminal's slip. */
  cardRefRequired: boolean
  /** The printer's usual settings chosen from the list (profiles.ts), or null. */
  profile: string | null
  /** The printer's character table for French accents, when the ticket goes as text. */
  encoding: Encoding
  /** How the printer ends a ticket. */
  cutMode: CutMode
  /** The till's sounds: a beep on a scanned article, a low tone on an unknown code. */
  sound: boolean
  /** A number pad on screen in the payment window, for a touch till without a keyboard. */
  payPad: boolean
  /** The side menu folded to its icons, to leave the screen to the work. */
  navRail: boolean
  /** The till opens on the products sold most often. */
  tillFrequent: boolean
  /** The till's tiles show the products' pictures, when the shop has put some. */
  tillPictures: boolean
  /** Closing the till counts the drawer note by note (a grid of notes and coins), or as one typed total. */
  countGrid: boolean
  /** The "Aide" / "Vidéo" help buttons on the screens (lib/help): hidden on a computer where nobody needs them. */
  helpVideos: boolean
  /** The camera button on the screens that take a scan (shown only where there is a camera). */
  cameraScan: boolean
}

export const DEFAULT_PREFS: DevicePrefs = {
  printer: 'system', paper: 80, copies: 1, autoPrint: false, drawer: false, drawerPin: 0, baud: 9600,
  usbVendor: null, usbProduct: null, spoolName: null, cardRefRequired: false, profile: null, encoding: 'cp850', cutMode: 'partial',
  sound: true, payPad: false, navRail: false, tillFrequent: false, tillPictures: true, countGrid: true, helpVideos: true, cameraScan: true,
}

const KEYS: Record<keyof DevicePrefs, string> = {
  printer: 'hri.device.printer', paper: 'hri.device.paper', copies: 'hri.device.copies', autoPrint: 'hri.device.auto_print',
  drawer: 'hri.device.drawer', drawerPin: 'hri.device.drawer_pin', baud: 'hri.device.baud',
  usbVendor: 'hri.device.usb_vendor', usbProduct: 'hri.device.usb_product', spoolName: 'hri.device.spool', cardRefRequired: 'hri.device.card_ref',
  profile: 'hri.device.profile', encoding: 'hri.device.encoding', cutMode: 'hri.device.cut',
  sound: 'hri.device.sound', payPad: 'hri.device.pay_pad', navRail: 'hri.device.nav_rail', tillFrequent: 'hri.device.till_frequent',
  tillPictures: 'hri.device.till_pictures', countGrid: 'hri.device.count_grid', helpVideos: 'hri.device.help_videos',
  cameraScan: 'hri.device.camera_scan',
}
const CHANGED = 'hri-device-prefs'

/** A screen that is touched rather than clicked: the payment window shows its number pad there unless told otherwise. */
function touchScreen(): boolean {
  try { return typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(pointer: coarse)').matches } catch { return false }
}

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
    printer: printer === 'usb' || printer === 'serial' || printer === 'spool' ? printer : 'system',
    paper: int('paper', (n) => n === 58 || n === 80, 80) as 80 | 58,
    copies: int('copies', (n) => n >= 1 && n <= 3, 1) as number,
    autoPrint: flag('autoPrint', DEFAULT_PREFS.autoPrint),
    drawer: flag('drawer', DEFAULT_PREFS.drawer),
    drawerPin: int('drawerPin', (n) => n === 0 || n === 1, 0) as 0 | 1,
    baud: int('baud', (n) => [9600, 19200, 38400, 57600, 115200].includes(n), 9600) as number,
    usbVendor: int('usbVendor', (n) => n >= 0 && n <= 0xffff, null),
    usbProduct: int('usbProduct', (n) => n >= 0 && n <= 0xffff, null),
    spoolName: raw('spoolName') || null,
    cardRefRequired: flag('cardRefRequired', DEFAULT_PREFS.cardRefRequired),
    profile: /^[a-z0-9_]{1,24}$/.test(raw('profile') ?? '') ? raw('profile') : null,
    encoding: (['cp850', 'cp858', 'cp1252'] as const).find((e) => e === raw('encoding')) ?? 'cp850',
    cutMode: (['partial', 'full', 'none'] as const).find((e) => e === raw('cutMode')) ?? 'partial',
    sound: flag('sound', DEFAULT_PREFS.sound),
    payPad: flag('payPad', touchScreen()),
    navRail: flag('navRail', DEFAULT_PREFS.navRail),
    tillFrequent: flag('tillFrequent', DEFAULT_PREFS.tillFrequent),
    tillPictures: flag('tillPictures', DEFAULT_PREFS.tillPictures),
    countGrid: flag('countGrid', DEFAULT_PREFS.countGrid),
    helpVideos: flag('helpVideos', DEFAULT_PREFS.helpVideos),
    cameraScan: flag('cameraScan', DEFAULT_PREFS.cameraScan),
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

// ───────── The guided set-up ─────────
/** What the seller planned for this shop, carried by the invitation link (see the rules of the two programs). */
export interface DevicePreset {
  printer?: { width?: 58 | 80; link?: 'usb' | 'serial' | 'browser' }
  drawer?: boolean; scanner?: boolean; card?: boolean
}
const PRESET = 'hri.devices.preset'
const SETUP = 'hri.devices.setup'

/** The preset kept from an invitation, cleaned of anything unexpected; null when there is none. */
export function loadPreset(): DevicePreset | null {
  let raw: unknown
  try { raw = JSON.parse(store()?.getItem(PRESET) ?? 'null') } catch { return null }
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, any>
  const out: DevicePreset = {}
  if (r.printer && typeof r.printer === 'object') {
    out.printer = {}
    if (r.printer.width === 58 || r.printer.width === 80) out.printer.width = r.printer.width
    if (['usb', 'serial', 'browser'].includes(r.printer.link)) out.printer.link = r.printer.link
  }
  for (const k of ['drawer', 'scanner', 'card'] as const) if (typeof r[k] === 'boolean') out[k] = r[k]
  return out
}

export type SetupStep = 'printer' | 'drawer' | 'scanner' | 'card'
/** Each step's outcome on this computer: done (its test passed) or skipped (nothing of the kind here). */
export type SetupState = Partial<Record<SetupStep, 'done' | 'skipped'>>

export function loadSetup(): SetupState {
  try {
    const r = JSON.parse(store()?.getItem(SETUP) ?? '{}') as Record<string, unknown>
    const out: SetupState = {}
    for (const k of ['printer', 'drawer', 'scanner', 'card'] as const) if (r[k] === 'done' || r[k] === 'skipped') out[k] = r[k] as 'done' | 'skipped'
    return out
  } catch { return {} }
}
export function saveSetup(state: SetupState): void {
  try { store()?.setItem(SETUP, JSON.stringify(state)) } catch { /* private browsing: the ticks last as long as the page */ }
}
