// The bytes a receipt printer understands (ESC/POS, the language of nearly every 58 mm and
// 80 mm thermal printer). Everything here is a pure function: bytes in, bytes out, no device.
//
// The ticket is not sent as text. It is drawn on a canvas and sent as a picture (GS v 0),
// one dot per pixel, so Arabic and French print the same on any printer, whatever its fonts.

/** Printable dots across the roll at 203 dpi: 72 mm on an 80 mm roll, 48 mm on a 58 mm roll. */
export const PAPER_DOTS: Record<80 | 58, number> = { 80: 576, 58: 384 }

export function concat(...parts: Array<Uint8Array | number[]>): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}

/** ESC @ — back to the printer's start state, so a job never inherits the last one's settings. */
export const init = (): Uint8Array => Uint8Array.of(0x1b, 0x40)

/** ESC d n — push the paper n lines forward. */
export const feed = (lines = 1): Uint8Array => Uint8Array.of(0x1b, 0x64, clamp(lines, 0, 255))

/** GS V 66 n — feed n × 0.125 mm past the knife, then cut (partial cut where the printer has one). */
export const cut = (feedDots = 80): Uint8Array => Uint8Array.of(0x1d, 0x56, 0x42, clamp(feedDots, 0, 255))

/**
 * How a printer ends a ticket: 'partial' (GS V 66, most Epson-like printers), 'full' (GS V 0 after a feed,
 * older or simpler cutters) or 'none' (no knife: the paper is pushed out far enough to tear by hand).
 */
export type CutMode = 'partial' | 'full' | 'none'
export function cutBytes(mode: CutMode = 'partial'): Uint8Array {
  if (mode === 'none') return feed(5)
  if (mode === 'full') return concat(feed(4), [0x1d, 0x56, 0x00])
  return cut()
}

/** ESC t n — which character table the printer uses for the bytes above 127. */
export const codePage = (n: number): Uint8Array => Uint8Array.of(0x1b, 0x74, clamp(n, 0, 255))
/** ESC a n — 0 start, 1 centre. */
export const align = (center: boolean): Uint8Array => Uint8Array.of(0x1b, 0x61, center ? 1 : 0)
/** ESC E n — bold on or off. */
export const bold = (on: boolean): Uint8Array => Uint8Array.of(0x1b, 0x45, on ? 1 : 0)
/** GS ! n — character size: 0x00 normal, 0x11 double width and height. */
export const size = (double: boolean): Uint8Array => Uint8Array.of(0x1d, 0x21, double ? 0x11 : 0x00)

/**
 * GS k 67 — the printer draws an EAN-13 barcode itself, centred, with its digits under it.
 * Returns nothing for a code that is not 13 digits: a test page must never send the printer garbage.
 */
export function barcodeEan13(code: string): Uint8Array {
  if (!/^\d{13}$/.test(code)) return new Uint8Array(0)
  return concat(align(true), [0x1d, 0x68, 80, 0x1d, 0x77, 2, 0x1d, 0x48, 2, 0x1d, 0x6b, 67, 13], [...code].map((c) => c.charCodeAt(0)), [0x0a], align(false))
}

/**
 * ESC p m t1 t2 — the kick pulse that opens a cash drawer plugged into the printer (RJ11/RJ12).
 * pin 0 is the connector's pin 2 (nearly every drawer), pin 1 its pin 5. Times are sent in 2 ms steps.
 */
export function drawerPulse(pin: 0 | 1 = 0, onMs = 50, offMs = 250): Uint8Array {
  return Uint8Array.of(0x1b, 0x70, pin === 1 ? 1 : 0, clamp(Math.round(onMs / 2), 1, 255), clamp(Math.round(offMs / 2), 1, 255))
}

export interface Raster { /** One bit per dot, rows padded to a whole byte, 1 = black, leftmost dot in the high bit. */ bits: Uint8Array; widthBytes: number; height: number }

/**
 * Packs a picture (RGBA, 4 bytes per pixel, as a canvas gives it) into one bit per dot.
 * A dot is black when it is darker than the threshold; a see-through pixel is paper.
 */
export function packRaster(rgba: ArrayLike<number>, width: number, height: number, threshold = 150): Raster {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) throw new Error('packRaster: the picture is smaller than its size says')
  const widthBytes = Math.ceil(width / 8)
  const bits = new Uint8Array(widthBytes * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const alpha = rgba[i + 3] / 255
      // Blend onto white paper, then take the eye's weighting of red, green and blue.
      const lum = (0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]) * alpha + 255 * (1 - alpha)
      if (lum < threshold) bits[y * widthBytes + (x >> 3)] |= 0x80 >> (x & 7)
    }
  }
  return { bits, widthBytes, height }
}

/** GS v 0 m xL xH yL yH d… — prints one block of raster rows at normal size. */
export function rasterBlock(bits: Uint8Array, widthBytes: number, rows: number): Uint8Array {
  if (bits.length !== widthBytes * rows) throw new Error('rasterBlock: the rows do not match their size')
  return concat([0x1d, 0x76, 0x30, 0x00, widthBytes & 0xff, widthBytes >> 8, rows & 0xff, rows >> 8], bits)
}

/**
 * A whole picture as a run of GS v 0 blocks. Small printers hold only a few thousand bytes at a time,
 * so the picture goes in bands; the rows join without a gap on paper.
 */
export function rasterImage(r: Raster, band = 120): Uint8Array {
  const parts: Uint8Array[] = []
  for (let y = 0; y < r.height; y += band) {
    const rows = Math.min(band, r.height - y)
    parts.push(rasterBlock(r.bits.subarray(y * r.widthBytes, (y + rows) * r.widthBytes), r.widthBytes, rows))
  }
  return concat(...parts)
}

/** Drops the white rows at the bottom of a picture, so no paper is wasted under the last line. */
export function trimRaster(r: Raster): Raster {
  let last = r.height
  while (last > 1 && r.bits.subarray((last - 1) * r.widthBytes, last * r.widthBytes).every((b) => b === 0)) last--
  return last === r.height ? r : { bits: r.bits.subarray(0, last * r.widthBytes), widthBytes: r.widthBytes, height: last }
}

export interface Job {
  raster?: Raster | null; copies?: number; cut?: boolean; drawer?: boolean; drawerPin?: 0 | 1
  /** Bytes sent after the picture, before the cut (plain text, a barcode). */
  tail?: Uint8Array
  cutMode?: CutMode
}

/**
 * One print job: the drawer's pulse first (the customer is waiting for change), then the ticket as many
 * times as asked, each one cut off. With no picture it is only the pulse.
 */
export function buildJob(job: Job): Uint8Array {
  const parts: Uint8Array[] = [init()]
  if (job.drawer) parts.push(drawerPulse(job.drawerPin ?? 0))
  if (job.raster || job.tail?.length) {
    const image = job.raster ? rasterImage(trimRaster(job.raster)) : new Uint8Array(0)
    for (let n = 0; n < clamp(job.copies ?? 1, 1, 5); n++) {
      parts.push(image)
      if (job.tail?.length) parts.push(job.tail)
      parts.push(feed(1))
      if (job.cut !== false) parts.push(cutBytes(job.cutMode))
      else parts.push(feed(4))
    }
  }
  return concat(...parts)
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(Math.max(Math.round(Number.isFinite(n) ? n : lo), lo), hi)
}
