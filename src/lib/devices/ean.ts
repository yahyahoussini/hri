// The bars of an EAN-13 code, to draw one on a page printed through the browser's window.
// (A printer driven directly draws its own: barcodeEan13 in escpos.ts.)
import { validEan } from '../scanner'

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111']
const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100']
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']

/** 95 modules, "1" for a black bar, or null when the code is not a right EAN-13. */
export function ean13Modules(code: string): string | null {
  if (!/^\d{13}$/.test(code) || !validEan(code)) return null
  const d = [...code].map(Number)
  const parity = PARITY[d[0]]
  let out = '101'
  for (let i = 1; i <= 6; i++) out += (parity[i - 1] === 'L' ? L : G)[d[i]]
  out += '01010'
  for (let i = 7; i <= 12; i++) out += R[d[i]]
  return out + '101'
}
