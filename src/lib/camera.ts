// The camera as a barcode scanner: the phone's, the tablet's or a webcam on the counter. It reads the same codes as a
// hand scanner (EAN-13, EAN-8, UPC-A, and the Code 128 and ITF-14 of cartons) and hands them to the screen that
// listens to the scanner (sendScan in scanner.ts), so every screen that takes a scan takes the camera too.
//
// Who reads the picture: the browser's own reader where it has one (Chrome on Android), else a reader shipped with
// the program (zxing, WebAssembly, loaded the first time the camera is opened and kept for the days without internet).
// The pictures are read on this device and thrown away: nothing is kept, nothing is sent.
import { cleanCode } from './scanner'

/** What stopped the camera, said in plain words by the screen (cam.err_*). */
export type CameraProblem = 'none' | 'refused' | 'busy' | 'insecure' | 'reader'
export class CameraError extends Error {
  problem: CameraProblem
  constructor(problem: CameraProblem) { super(problem); this.problem = problem }
}

/** Reads the codes in one picture of the camera. */
export type FrameReader = (video: HTMLVideoElement) => Promise<string[]>

const NATIVE = ['ean_13', 'ean_8', 'upc_a', 'code_128', 'itf'] as const
const ZXING = ['EAN13', 'EAN8', 'UPCA', 'Code128', 'ITF14'] as const
/** The longest side of the picture given to the reader: enough for a code held at 20 cm, light on an old computer. */
const MAX_SIDE = 1280

type Detector = { detect: (source: CanvasImageSource) => Promise<Array<{ rawValue: string }>> }
type DetectorClass = { new (o: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> }

async function nativeReader(): Promise<FrameReader | null> {
  const D = (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector
  if (!D) return null
  try {
    const has = new Set((await D.getSupportedFormats?.()) ?? [])
    const formats = NATIVE.filter((f) => has.has(f))
    // Some computers have the class and no reader behind it: without the products' own code it is of no use.
    if (!formats.includes('ean_13')) return null
    const d = new D({ formats })
    return async (video) => (await d.detect(video)).map((x) => x.rawValue)
  } catch { return null }
}

/** Reads the codes of a picture with the shipped reader. */
export async function readPixels(pixels: ImageData): Promise<string[]> {
  const { readBarcodes } = await import('zxing-wasm/reader')
  const found = await readBarcodes(pixels, { formats: [...ZXING], tryHarder: true, tryRotate: true, tryInvert: false, maxNumberOfSymbols: 4 })
  return found.filter((r) => r.isValid && r.text).map((r) => r.text)
}

/** Loads the shipped reader from the program's own files, never from another site. */
export async function shippedReader(): Promise<FrameReader> {
  const [{ prepareZXingModule }, wasm] = await Promise.all([import('zxing-wasm/reader'), import('zxing-wasm/reader/zxing_reader.wasm?url')])
  await prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasm.default : prefix + path) }, fireImmediately: true })
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new CameraError('reader')
  return async (video) => {
    const w = video.videoWidth, h = video.videoHeight
    if (!w || !h) return []
    const k = Math.min(1, MAX_SIDE / Math.max(w, h))
    canvas.width = Math.round(w * k); canvas.height = Math.round(h * k)
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    return readPixels(ctx.getImageData(0, 0, canvas.width, canvas.height))
  }
}

async function openStream(deviceId: string | null): Promise<MediaStream> {
  if (globalThis.isSecureContext === false) throw new CameraError('insecure')
  const media = globalThis.navigator?.mediaDevices
  if (typeof media?.getUserMedia !== 'function') throw new CameraError('none')
  const size = { width: { ideal: 1280 }, height: { ideal: 720 } }
  const ask = (video: MediaTrackConstraints) => media.getUserMedia({ video, audio: false })
  try {
    return await ask(deviceId ? { deviceId: { exact: deviceId }, ...size } : { facingMode: { ideal: 'environment' }, ...size })
  } catch (e) {
    const name = (e as { name?: string })?.name ?? ''
    // The camera chosen last time is unplugged: any other will do.
    if (deviceId && (name === 'OverconstrainedError' || name === 'NotFoundError')) return openStream(null)
    if (name === 'NotAllowedError' || name === 'SecurityError') throw new CameraError('refused')
    if (name === 'NotReadableError' || name === 'AbortError') throw new CameraError('busy')
    throw new CameraError('none')
  }
}

/** The steps that need a real browser, replaceable in tests. */
export const cameraTools = {
  open: openStream,
  reader: async (): Promise<FrameReader> => {
    try { return (await nativeReader()) ?? (await shippedReader()) } catch (e) { throw e instanceof CameraError ? e : new CameraError('reader') }
  },
  /** The cameras of this device; their names are known only once the person allowed the camera. */
  list: async (): Promise<Array<{ id: string; label: string }>> => {
    try {
      const all = await globalThis.navigator.mediaDevices.enumerateDevices()
      return all.filter((d) => d.kind === 'videoinput').map((d) => ({ id: d.deviceId, label: d.label }))
    } catch { return [] }
  },
}

/** Whether this device has a camera the program could use (asked without opening it). */
export async function hasCamera(): Promise<boolean> {
  if (typeof globalThis.navigator?.mediaDevices?.getUserMedia !== 'function') return false
  return (await cameraTools.list()).length > 0
}

// ───────── From pictures to scans ─────────

export interface GateOptions {
  /** The same code must be read this many pictures in a row before it counts (a blurred picture can be misread). */
  reads?: number
  /** A code still in front of the camera counts once; out of sight this long (ms), it may count again. */
  away?: number
}

/**
 * Turns what each picture showed into scans, as a cashier expects them: one article held up is one scan, however long
 * it stays; taken away and shown again, it is a second one. With several codes in the picture nothing is taken
 * until one stands alone: the camera cannot know which article is meant.
 */
export function scanGate(o: GateOptions = {}) {
  const reads = o.reads ?? 2
  const away = o.away ?? 900
  let candidate = '', seen = 0
  let last = '', lastAt = -Infinity
  return {
    /** Give it the codes of a picture and its time. It answers with a code when a scan just happened. */
    frame(found: string[], at: number): string | null {
      const codes = [...new Set(found.map(cleanCode).filter((c) => c.length >= 4))]
      if (last && codes.includes(last)) lastAt = at
      else if (last && at - lastAt > away) last = ''
      if (codes.length !== 1) { candidate = ''; seen = 0; return null }
      const code = codes[0]
      if (code === last) { candidate = ''; seen = 0; return null }
      if (code === candidate) seen++
      else { candidate = code; seen = 1 }
      if (seen < reads) return null
      candidate = ''; seen = 0
      last = code; lastAt = at
      return code
    },
  }
}
