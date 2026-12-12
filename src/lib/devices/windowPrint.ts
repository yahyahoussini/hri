// Printing through the browser's own print window ("the printer of Windows"): for a printer the browser
// cannot reach directly, and as the way out when a printer driven directly does not answer.
// The rows of a ticket are laid out as a small 80 or 58 mm block marked print-area, the other printable
// blocks of the page are set aside for that moment, and window.print() prints it. print() waits for the
// window to close in Chrome and Edge, so the block is removed right after.
import { ean13Modules } from './ean'
import type { PaperRow } from './ticketPaper'
import { DeviceError } from './transport'

const PX = { s: 11, m: 12.5, l: 16 }

function line(doc: Document, text: string, style: Partial<CSSStyleDeclaration>): HTMLElement {
  const el = doc.createElement('div')
  el.textContent = text
  Object.assign(el.style, style)
  return el
}

/** The block that goes on paper, built from the rows (exported for the tests). */
export function paperBlock(rows: PaperRow[], paper: 80 | 58, dir: 'ltr' | 'rtl', barcode?: string): HTMLElement {
  const doc = globalThis.document
  const box = doc.createElement('div')
  box.className = paper === 58 ? 'print-area paper-58' : 'print-area'
  box.dir = dir
  box.dataset.hriPaper = '1'
  Object.assign(box.style, { fontFamily: '"Noto Sans Arabic", "Segoe UI", Tahoma, Arial, sans-serif', color: '#000', background: '#fff' })
  for (const r of rows) {
    if (r.kind === 'gap') { box.appendChild(line(doc, ' ', { fontSize: '6px' })); continue }
    if (r.kind === 'rule') { box.appendChild(line(doc, '', { borderTop: '1px dashed #000', margin: '3px 0' })); continue }
    const weight = r.bold ? '700' : '400'
    if (r.kind === 'text') {
      box.appendChild(line(doc, r.text, { fontSize: `${PX[r.size]}px`, fontWeight: weight, textAlign: r.align === 'center' ? 'center' : 'start' }))
      continue
    }
    const row = doc.createElement('div')
    Object.assign(row.style, { display: 'flex', justifyContent: 'space-between', gap: '6px', fontSize: `${PX[r.size]}px`, fontWeight: weight })
    row.appendChild(line(doc, r.left, {}))
    const right = line(doc, r.right, { whiteSpace: 'nowrap' })
    right.dir = 'ltr'
    row.appendChild(right)
    box.appendChild(row)
  }
  const modules = barcode ? ean13Modules(barcode) : null
  if (modules) {
    const ns = 'http://www.w3.org/2000/svg'
    const svg = doc.createElementNS(ns, 'svg')
    svg.setAttribute('viewBox', `0 0 ${modules.length + 18} 50`)
    svg.setAttribute('width', '60%')
    svg.setAttribute('data-barcode', barcode!)
    ;[...modules].forEach((m, i) => {
      if (m !== '1') return
      const bar = doc.createElementNS(ns, 'rect')
      bar.setAttribute('x', String(i + 9)); bar.setAttribute('y', '0'); bar.setAttribute('width', '1'); bar.setAttribute('height', '50')
      svg.appendChild(bar)
    })
    const wrap = doc.createElement('div')
    Object.assign(wrap.style, { textAlign: 'center', marginTop: '6px' })
    wrap.appendChild(svg)
    wrap.appendChild(line(doc, barcode!, { fontSize: '11px', letterSpacing: '2px' }))
    box.appendChild(wrap)
  }
  return box
}

/** Prints the rows in the browser's print window, whatever else the page would print. */
export function printRowsWithWindow(rows: PaperRow[], paper: 80 | 58, dir: 'ltr' | 'rtl', barcode?: string): void {
  const doc = globalThis.document
  if (!doc || typeof globalThis.print !== 'function') throw new DeviceError('failed')
  const box = paperBlock(rows, paper, dir, barcode)
  const others = [...doc.querySelectorAll<HTMLElement>('.print-area, .print-sheet')]
  const kept = others.map((el) => el.style.display)
  others.forEach((el) => { el.style.display = 'none' })
  doc.body.appendChild(box)
  try { globalThis.print() } finally {
    box.remove()
    others.forEach((el, i) => { el.style.display = kept[i] })
  }
}
