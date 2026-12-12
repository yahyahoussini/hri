// The fast way to print a ticket: plain text in the printer's own font, a few hundred bytes instead of
// tens of thousands for a picture. Only for tickets with no Arabic in them: Arabic letters must be
// joined and written right to left, which printer fonts do badly or not at all, so those tickets are
// drawn as a picture (drawRows in ticketPaper.ts). needsPicture() decides.
import { ARABIC, CODE_PAGE, encodeText, type Encoding } from './codepage'
import { align, bold, codePage, concat, size } from './escpos'
import type { PaperRow } from './ticketPaper'

/** Characters across the roll in the printer's normal font (font A, 12 dots wide). */
export const COLUMNS: Record<80 | 58, number> = { 80: 48, 58: 32 }

/** A ticket goes as a picture when it is in Arabic or any of its lines holds an Arabic letter. */
export function needsPicture(rows: PaperRow[], lang: string): boolean {
  if (lang === 'ar') return true
  return rows.some((r) => (r.kind === 'text' && ARABIC.test(r.text)) || (r.kind === 'pair' && (ARABIC.test(r.left) || ARABIC.test(r.right))))
}

/** Cuts a line of bytes into lines of at most `width`, at spaces where it can. */
function wrapBytes(bytes: number[], width: number): number[][] {
  const lines: number[][] = []
  let rest = bytes
  while (rest.length > width) {
    let at = rest.lastIndexOf(0x20, width)
    if (at <= 0) at = width
    lines.push(rest.slice(0, at))
    rest = rest.slice(rest[at] === 0x20 ? at + 1 : at)
  }
  lines.push(rest)
  return lines
}

const LF = [0x0a]

/** The rows as ESC/POS text: the table chosen first, then each row with its size, weight and alignment. */
export function textRows(rows: PaperRow[], paper: 80 | 58, enc: Encoding): Uint8Array {
  const cols = COLUMNS[paper]
  const parts: Array<Uint8Array | number[]> = [codePage(CODE_PAGE[enc])]
  for (const row of rows) {
    if (row.kind === 'gap') { parts.push(LF); continue }
    if (row.kind === 'rule') { parts.push(align(false), size(false), bold(false), new Array(cols).fill(0x2d), LF); continue }
    const big = row.size === 'l'
    const width = big ? Math.floor(cols / 2) : cols
    parts.push(size(big), bold(!!row.bold))
    if (row.kind === 'text') {
      parts.push(align(row.align === 'center'))
      for (const line of wrapBytes(encodeText(row.text, enc), width)) parts.push(line, LF)
    } else {
      parts.push(align(false))
      const right = encodeText(row.right, enc).slice(0, width)
      const left = wrapBytes(encodeText(row.left, enc), Math.max(width - right.length - 1, Math.floor(width / 2)))
      left.forEach((line, i) => {
        if (i === left.length - 1) {
          const room = width - line.length - right.length
          if (room >= 1) parts.push(line, new Array(room).fill(0x20), right, LF)
          else parts.push(line, LF, new Array(Math.max(width - right.length, 0)).fill(0x20), right, LF)
        } else parts.push(line, LF)
      })
    }
  }
  parts.push(size(false), bold(false), align(false))
  return concat(...parts)
}
