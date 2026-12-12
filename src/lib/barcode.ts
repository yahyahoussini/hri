// Barcodes, with no outside library: the check digit of the codes printed on products
// (EAN-13, EAN-8, UPC-A), the shop's own codes for goods that carry none, and the bars
// themselves as an SVG path, so a label prints sharp at any size.

/** The check digit that follows the given digits (7 for EAN-8, 11 for UPC-A, 12 for EAN-13). */
export function eanCheckDigit(body: string): number {
  if (!/^\d+$/.test(body)) throw new Error('digits only')
  let sum = 0
  // Counted from the right, the digits weigh 3, 1, 3, 1…
  for (let i = 0; i < body.length; i++) sum += Number(body[body.length - 1 - i]) * (i % 2 === 0 ? 3 : 1)
  return (10 - (sum % 10)) % 10
}

/** The digits with their check digit added. */
export const withCheckDigit = (body: string): string => body + eanCheckDigit(body)

const validOfLength = (code: string, length: number) =>
  new RegExp(`^\\d{${length}}$`).test(code) && eanCheckDigit(code.slice(0, -1)) === Number(code[length - 1])

export const validEan13 = (code: string) => validOfLength(code, 13)
export const validEan8 = (code: string) => validOfLength(code, 8)
export const validUpcA = (code: string) => validOfLength(code, 12)

/**
 * What a typed or scanned code is. 'wrong_check' = it has the length of a product code but its last
 * digit does not fit the others: almost always a typing mistake (a scanner never reads such a code).
 */
export function codeKind(code: string): 'ean13' | 'ean8' | 'upca' | 'wrong_check' | 'other' {
  if (/^\d{13}$/.test(code)) return validEan13(code) ? 'ean13' : 'wrong_check'
  if (/^\d{12}$/.test(code)) return validUpcA(code) ? 'upca' : 'wrong_check'
  if (/^\d{8}$/.test(code)) return validEan8(code) ? 'ean8' : 'wrong_check'
  return 'other'
}

/**
 * A code of the shop's own, for goods with nothing printed on them: an EAN-13 that starts with
 * 20…29, the range no manufacturer is ever given. n is the running number (1, 2, 3…).
 */
export function internalEan13(n: number, prefix = 20): string {
  if (!Number.isInteger(n) || n < 0 || n > 9_999_999_999) throw new Error('number out of range')
  if (!Number.isInteger(prefix) || prefix < 20 || prefix > 29) throw new Error('prefix must be 20…29')
  return withCheckDigit(String(prefix) + String(n).padStart(10, '0'))
}

/** True for a code of the shop's own (see internalEan13). */
export const isInternalEan = (code: string) => validEan13(code) && code[0] === '2'

// ───────────────────────── Shop scale labels ─────────────────────────

/** The two usual layouts of a label printed by a shop scale: the 5 digits after the item code are a weight or a price. */
export type ScaleFormat = 'weight' | 'price'
export interface ScaleLabel {
  /** 20…29 */
  prefix: string
  /** The 5-digit item code the scale was set up with (as printed, leading zeros kept). */
  item: string
  /** weight: the weight in grams. */
  grams?: number
  /** price: the price in dirhams (the label carries centimes). */
  price?: number
}

/**
 * Reads an EAN-13 printed by a shop scale: prefix 20…29, a 5-digit item code, a 5-digit weight in grams
 * ('weight') or price in centimes ('price'), then the check digit. Null for anything else.
 * 2 0 | 1 2 3 4 5 | 0 0 7 5 0 | c  → item 12345, 750 g (or 7,50 DH).
 */
export function readScaleLabel(code: string, format: ScaleFormat): ScaleLabel | null {
  if (!validEan13(code) || code[0] !== '2') return null
  const prefix = code.slice(0, 2), item = code.slice(2, 7), value = Number(code.slice(7, 12))
  if (!(value > 0)) return null
  return format === 'weight' ? { prefix, item, grams: value } : { prefix, item, price: value / 100 }
}

// ───────────────────────── EAN bars ─────────────────────────

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
const R = L.map((p) => [...p].map((b) => (b === '0' ? '1' : '0')).join(''))
const G = R.map((p) => [...p].reverse().join(''))
/** Which of the two left-hand sets (L or G) each of the six left digits uses, by the first digit of the code. */
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']

/** The 95 modules of an EAN-13, '1' for a bar and '0' for a space. */
export function ean13Modules(code: string): string {
  if (!validEan13(code)) throw new Error('not an EAN-13')
  const parity = PARITY[Number(code[0])]
  let out = '101'
  for (let i = 1; i <= 6; i++) out += (parity[i - 1] === 'L' ? L : G)[Number(code[i])]
  out += '01010'
  for (let i = 7; i <= 12; i++) out += R[Number(code[i])]
  return out + '101'
}

/** The 67 modules of an EAN-8. */
export function ean8Modules(code: string): string {
  if (!validEan8(code)) throw new Error('not an EAN-8')
  let out = '101'
  for (let i = 0; i < 4; i++) out += L[Number(code[i])]
  out += '01010'
  for (let i = 4; i < 8; i++) out += R[Number(code[i])]
  return out + '101'
}

// ───────────────────────── Code 128 (set B) ─────────────────────────

// Bar and space widths of the 107 symbols (bar first). Each is 11 modules wide, the stop sign 13.
const C128 = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
]
export const CODE128_PATTERNS: readonly string[] = C128
const START_B = 104
const STOP = 106

/** The symbol values of a text in Code 128 set B: start, one per character, check value, stop. */
export function code128Values(text: string): number[] {
  if (!text || !/^[\x20-\x7e]+$/.test(text)) throw new Error('Code 128 B holds plain ASCII only')
  const data = [...text].map((ch) => ch.charCodeAt(0) - 32)
  const check = data.reduce((sum, v, i) => sum + v * (i + 1), START_B) % 103
  return [START_B, ...data, check, STOP]
}

/** The modules of a text in Code 128 set B. */
export function code128Modules(text: string): string {
  return code128Values(text).map((v) => [...C128[v]].map((w, i) => (i % 2 === 0 ? '1' : '0').repeat(Number(w))).join('')).join('')
}

// ───────────────────────── Drawing ─────────────────────────

/** One closed rectangle per run of bars, as an SVG path. tall(i) makes module i reach lower (the guard bars of an EAN). */
export function modulesToPath(modules: string, o: { x?: number; y?: number; unit?: number; height: number; tall?: (i: number) => boolean; extra?: number }): string {
  const { x = 0, y = 0, unit = 1, height, tall, extra = 0 } = o
  const n = (v: number) => String(Math.round(v * 1000) / 1000)
  let d = ''
  let i = 0
  while (i < modules.length) {
    if (modules[i] !== '1') { i++; continue }
    const isTall = tall?.(i) ?? false
    let j = i
    while (j < modules.length && modules[j] === '1' && (tall?.(j) ?? false) === isTall) j++
    const h = height + (isTall ? extra : 0)
    d += `M${n(x + i * unit)} ${n(y)}h${n((j - i) * unit)}v${n(h)}h${n(-(j - i) * unit)}z`
    i = j
  }
  return d
}

export interface BarcodeShape {
  kind: 'ean13' | 'ean8' | 'code128'
  /** Size of the drawing, quiet zones and digits included, in modules (1 module = the thinnest bar). */
  width: number
  height: number
  /** The bars. */
  path: string
  /** The digits a person reads under the bars. */
  texts: Array<{ x: number; y: number; text: string; anchor: 'start' | 'middle' | 'end' }>
  fontSize: number
}

/**
 * The drawing of a code: EAN-13 for 13 digits (and UPC-A, which is an EAN-13 with a zero in front),
 * EAN-8 for 8 digits, Code 128 for anything else a scanner can type. Null when the text cannot be drawn.
 */
export function barcodeShape(code: string, barHeight = 50): BarcodeShape | null {
  const kind = codeKind(code)
  const fontSize = 9
  if (kind === 'ean13' || kind === 'upca') {
    const full = kind === 'upca' ? `0${code}` : code
    const quietLeft = 11
    const quietRight = 7
    const guard = (i: number) => i < 3 || (i >= 45 && i < 50) || i >= 92
    const path = modulesToPath(ean13Modules(full), { x: quietLeft, height: barHeight, tall: guard, extra: 5 })
    const y = barHeight + fontSize
    return {
      kind: 'ean13', width: quietLeft + 95 + quietRight, height: barHeight + fontSize + 2, path, fontSize,
      texts: [
        { x: quietLeft - 3, y, text: full[0], anchor: 'end' },
        { x: quietLeft + 3 + 21, y, text: full.slice(1, 7), anchor: 'middle' },
        { x: quietLeft + 50 + 21, y, text: full.slice(7), anchor: 'middle' },
      ],
    }
  }
  if (kind === 'ean8') {
    const quiet = 7
    const guard = (i: number) => i < 3 || (i >= 31 && i < 36) || i >= 64
    const path = modulesToPath(ean8Modules(code), { x: quiet, height: barHeight, tall: guard, extra: 5 })
    const y = barHeight + fontSize
    return {
      kind: 'ean8', width: quiet + 67 + quiet, height: barHeight + fontSize + 2, path, fontSize,
      texts: [
        { x: quiet + 3 + 14, y, text: code.slice(0, 4), anchor: 'middle' },
        { x: quiet + 36 + 14, y, text: code.slice(4), anchor: 'middle' },
      ],
    }
  }
  if (!code || !/^[\x20-\x7e]{1,40}$/.test(code)) return null
  const modules = code128Modules(code)
  const quiet = 10
  return {
    kind: 'code128', width: modules.length + quiet * 2, height: barHeight + fontSize + 3, fontSize,
    path: modulesToPath(modules, { x: quiet, height: barHeight }),
    texts: [{ x: quiet + modules.length / 2, y: barHeight + fontSize + 1, text: code, anchor: 'middle' }],
  }
}

// ───────────────────────── Spreadsheet text ─────────────────────────

/** Splits pasted spreadsheet cells or a CSV file into rows of cells. Tabs, semicolons or commas; quotes are honoured. */
export function parseTable(text: string): string[][] {
  const clean = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  const firstLine = clean.split('\n', 1)[0] ?? ''
  const sep = firstLine.includes('\t') ? '\t' : (firstLine.split(';').length >= firstLine.split(',').length && firstLine.includes(';')) ? ';' : ','
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"' && cell === '') quoted = true
    else if (ch === sep) { row.push(cell.trim()); cell = '' }
    else if (ch === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = '' }
    else cell += ch
  }
  if (cell !== '' || row.length) { row.push(cell.trim()); rows.push(row) }
  return rows.filter((r) => r.some((c) => c !== ''))
}

/** One line of a CSV file: every cell quoted when it needs to be. Semicolons, as spreadsheets set to French expect. */
export function csvLine(cells: Array<string | number | null | undefined>): string {
  return cells.map((c) => {
    let s = c === null || c === undefined ? '' : String(c)
    // A text that a spreadsheet would run as a formula (=, +, -, @ first) is kept as text by a leading apostrophe.
    if (typeof c !== 'number' && /^[=+\-@\t\r]/.test(s) && !/^[-+]?\d[\d\s.,]*%?$/.test(s)) s = `'${s}`
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }).join(';')
}

/** A whole CSV file as text, starting with the byte-order mark that makes Excel read accents and Arabic right. */
export function csvFile(rows: Array<Array<string | number | null | undefined>>): string {
  return '﻿' + rows.map(csvLine).join('\r\n') + '\r\n'
}
