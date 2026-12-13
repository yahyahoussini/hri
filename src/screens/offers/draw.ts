// The price list drawn as pictures of A4 pages, then wrapped in a PDF, for the "share" button of a phone
// or of a browser that can hand a file to WhatsApp. The browser draws the letters, so Arabic joins and
// reads right to left. Nothing is sent: the system's own share window opens and the person chooses.
import { activeBook } from '../../lib/pictures'
import { pdfFromJpegs, type Sheet } from './model'

const PW = 1240, PH = 1754                // A4 at 150 dots per inch
const M = 64                               // the page's margin
const FONT = 'system-ui, "Segoe UI", Tahoma, Arial, sans-serif'
const INK = '#0B0B12', BODY = '#4A4A57', BRAND = '#1A1BBF', LINE = '#E2E2E2'

type Ctx = CanvasRenderingContext2D
const arabic = /[؀-ۿ]/

/** Writes one line, cut with "…" to the width; right to left for Arabic text or an Arabic page. */
function line(c: Ctx, text: string, x: number, y: number, width: number, font: string, color: string, rtl: boolean, align: 'start' | 'end' = 'start') {
  c.font = `${font} ${FONT}`
  c.fillStyle = color
  let s = text
  if (c.measureText(s).width > width) {
    while (s.length > 1 && c.measureText(`${s}…`).width > width) s = s.slice(0, -1)
    s = `${s}…`
  }
  const dir = rtl || arabic.test(text) ? 'rtl' : 'ltr'
  c.direction = dir
  const right = (align === 'start') === rtl
  c.textAlign = right ? 'right' : 'left'
  c.fillText(s, right ? x + width : x, y)
}

/** Splits a text into lines that fit the width (two at most, the second cut with "…"). */
function wrap(c: Ctx, text: string, width: number, font: string, max = 2): string[] {
  c.font = `${font} ${FONT}`
  const words = text.split(/\s+/)
  const out: string[] = []
  let cur = ''
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w
    if (c.measureText(next).width <= width || !cur) cur = next
    else { out.push(cur); cur = w }
  }
  if (cur) out.push(cur)
  if (out.length > max) out.splice(max - 1, out.length - max + 1, out.slice(max - 1).join(' '))
  return out
}

async function bitmapOf(id: string): Promise<ImageBitmap | null> {
  try {
    const p = await activeBook().get(id)
    if (!p || typeof createImageBitmap !== 'function') return null
    return await createImageBitmap(new Blob([p.bytes], { type: p.type }))
  } catch { return null }
}

const toJpeg = (canvas: HTMLCanvasElement) => new Promise<Blob | null>((resolve) => { try { canvas.toBlob(resolve, 'image/jpeg', 0.86) } catch { resolve(null) } })

/** The pages of the list as JPEG pictures. Throws when this browser cannot draw (the screen then offers print). */
export async function drawPages(sheet: Sheet, o: { pictures: boolean; cols: 2 | 3; pageWord: (n: number, total: number) => string }): Promise<Array<{ bytes: Uint8Array; w: number; h: number }>> {
  const rtl = sheet.dir === 'rtl'
  const cols = o.cols
  const gap = 22
  const cw = (PW - 2 * M - gap * (cols - 1)) / cols
  const pic = o.pictures ? Math.round(cw * (cols === 3 ? 0.62 : 0.5)) : 0
  const pics = new Map<string, ImageBitmap | null>()
  if (o.pictures) for (const card of sheet.cards) pics.set(card.id, await bitmapOf(card.id))

  // Each card's height: picture, name (two lines), Arabic name, price, steps and packs.
  const probe = document.createElement('canvas').getContext('2d')
  if (!probe) throw new Error('no_canvas')
  const nameFont = 'bold 26px', smallFont = '22px', priceFont = 'bold 38px'
  const heights = sheet.cards.map((card) => {
    const names = wrap(probe, card.name, cw - 32, nameFont).length
    return 24 + (pic ? pic + 14 : 0) + names * 32 + (card.name2 ? 32 : 0) + 50 + (card.from ? 28 : 0) + (card.steps.length + card.packs.length) * 28 + 18
  })

  // Rows of cards, then pages of rows.
  const rows: Array<{ start: number; h: number }> = []
  for (let i = 0; i < sheet.cards.length; i += cols) rows.push({ start: i, h: Math.max(...heights.slice(i, i + cols)) })
  const headFirst = 250, headNext = 90, foot = 60
  const pages: Array<typeof rows> = [[]]
  let y = M + headFirst
  for (const r of rows) {
    if (y + r.h > PH - M - foot && pages[pages.length - 1].length > 0) { pages.push([]); y = M + headNext }
    pages[pages.length - 1].push(r)
    y += r.h + gap
  }

  const out: Array<{ bytes: Uint8Array; w: number; h: number }> = []
  for (const [n, page] of pages.entries()) {
    const canvas = document.createElement('canvas')
    canvas.width = PW; canvas.height = PH
    const c = canvas.getContext('2d')
    if (!c) throw new Error('no_canvas')
    c.fillStyle = '#ffffff'
    c.fillRect(0, 0, PW, PH)
    c.textBaseline = 'alphabetic'
    const inner = PW - 2 * M
    let top = M
    if (n === 0) {
      line(c, sheet.shop, M, top + 44, inner * 0.6, 'bold 46px', INK, rtl)
      line(c, sheet.title, M, top + 44, inner * 0.4, 'bold 34px', BRAND, rtl, 'end')
      if (sheet.contact) line(c, sheet.contact, M, top + 90, inner * 0.6, '24px', BODY, rtl)
      line(c, sheet.level, M, top + 90, inner * 0.4, 'bold 26px', INK, rtl, 'end')
      line(c, sheet.dateLine, M, top + 130, inner * 0.6, '24px', BODY, rtl)
      line(c, sheet.validLine, M, top + 130, inner * 0.4, 'bold 24px', BRAND, rtl, 'end')
      if (sheet.customer) line(c, sheet.customer, M, top + 176, inner, 'bold 30px', INK, rtl)
      top += headFirst - 30
    } else {
      line(c, `${sheet.shop} · ${sheet.title}`, M, top + 34, inner, 'bold 28px', INK, rtl)
      top += headNext - 30
    }
    c.fillStyle = BRAND
    c.fillRect(M, top, inner, 4)
    top += 30
    for (const r of page) {
      for (let k = 0; k < cols && r.start + k < sheet.cards.length; k++) {
        const card = sheet.cards[r.start + k]
        const col = rtl ? cols - 1 - k : k
        const x = M + col * (cw + gap)
        c.strokeStyle = LINE
        c.lineWidth = 2
        c.strokeRect(x, top, cw, r.h)
        let cy = top + 24
        if (pic) {
          const bmp = pics.get(card.id)
          if (bmp) {
            const k2 = Math.min(pic / bmp.width, pic / bmp.height)
            const w = bmp.width * k2, h = bmp.height * k2
            c.drawImage(bmp, x + (cw - w) / 2, cy + (pic - h) / 2, w, h)
          }
          cy += pic + 14
        }
        for (const s of wrap(c, card.name, cw - 32, nameFont)) { line(c, s, x + 16, cy + 24, cw - 32, nameFont, INK, rtl); cy += 32 }
        if (card.name2) { line(c, card.name2, x + 16, cy + 24, cw - 32, smallFont, BODY, true); cy += 32 }
        line(c, `${card.price} ${card.per}`, x + 16, cy + 40, cw - 32, priceFont, BRAND, rtl)
        cy += 50
        if (card.from) { line(c, card.from, x + 16, cy + 20, cw - 32, 'bold 22px', INK, rtl); cy += 28 }
        for (const s of [...card.steps, ...card.packs]) { line(c, s, x + 16, cy + 20, cw - 32, smallFont, BODY, rtl); cy += 28 }
      }
      top += r.h + gap
    }
    line(c, o.pageWord(n + 1, pages.length), M, PH - M + 10, inner, '20px', BODY, rtl, 'end')
    const blob = await toJpeg(canvas)
    if (!blob) throw new Error('no_canvas')
    out.push({ bytes: new Uint8Array(await blob.arrayBuffer()), w: PW, h: PH })
  }
  for (const b of pics.values()) b?.close()
  return out
}

/** Can this browser hand a file to another app (WhatsApp…)? */
export function canShareFiles(): boolean {
  try {
    const nav = globalThis.navigator as Navigator & { canShare?: (d: ShareData) => boolean }
    if (typeof nav?.share !== 'function' || typeof nav.canShare !== 'function' || typeof File === 'undefined') return false
    return nav.canShare({ files: [new File([new Uint8Array([37])], 'x.pdf', { type: 'application/pdf' })] })
  } catch { return false }
}

/** The list drawn and wrapped in a PDF file. */
export async function makePdf(sheet: Sheet, o: { pictures: boolean; cols: 2 | 3; pageWord: (n: number, total: number) => string; name: string }): Promise<File> {
  const pages = await drawPages(sheet, o)
  return new File([pdfFromJpegs(pages) as BlobPart], o.name, { type: 'application/pdf' })
}

/**
 * Opens the system's share window with the file. 'done' when shared, 'closed' when the person closed the
 * window, 'again' when the browser wants a fresh tap first (drawing took too long after the tap).
 */
export async function shareFile(file: File, title: string, text: string): Promise<'done' | 'closed' | 'again'> {
  try {
    await navigator.share({ files: [file], title, text })
    return 'done'
  } catch (e) {
    const name = (e as Error)?.name
    if (name === 'AbortError') return 'closed'
    if (name === 'NotAllowedError') return 'again'
    throw e
  }
}
