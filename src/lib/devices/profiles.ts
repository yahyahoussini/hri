// The usual settings of the receipt printers found in Moroccan shops ("réglages habituels"): the roll's
// width, the character table that prints French accents right, the way the printer cuts, and the pin
// that opens the drawer. They are the makers' usual factory settings, not a promise about every unit:
// the test ticket shows whether the accents and the cut come out right, and another line can be tried.
import type { Encoding } from './codepage'
import type { CutMode } from './escpos'
import type { DevicePrefs } from './prefs'

export interface PrinterProfile {
  id: string
  /** The maker's name and model family, as written on the printer (not translated). Null: a generic printer. */
  name: string | null
  paper: 80 | 58
  encoding: Encoding
  cut: CutMode
  pin: 0 | 1
}

export const PROFILES: PrinterProfile[] = [
  { id: 'epson_t20', name: 'Epson TM-T20', paper: 80, encoding: 'cp858', cut: 'partial', pin: 0 },
  { id: 'epson_t88', name: 'Epson TM-T88', paper: 80, encoding: 'cp858', cut: 'partial', pin: 0 },
  { id: 'xprinter_58', name: 'Xprinter 58 mm (XP-58)', paper: 58, encoding: 'cp850', cut: 'none', pin: 0 },
  { id: 'xprinter_80', name: 'Xprinter 80 mm (XP-80)', paper: 80, encoding: 'cp850', cut: 'partial', pin: 0 },
  { id: 'star_escpos', name: 'Star (ESC/POS)', paper: 80, encoding: 'cp850', cut: 'full', pin: 0 },
  { id: 'generic_58', name: null, paper: 58, encoding: 'cp850', cut: 'none', pin: 0 },
  { id: 'generic_80', name: null, paper: 80, encoding: 'cp850', cut: 'partial', pin: 0 },
]

/** The settings one line of the list sets on this computer; null for an unknown line. */
export function profilePrefs(id: string): Partial<DevicePrefs> | null {
  const p = PROFILES.find((x) => x.id === id)
  if (!p) return null
  return { profile: p.id, paper: p.paper, encoding: p.encoding, cutMode: p.cut, drawerPin: p.pin }
}
