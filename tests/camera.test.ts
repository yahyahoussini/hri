// The camera as a scanner, without a camera: what counts as one scan, the reader shipped with the program reading real
// bars drawn by our own label code (straight, small, askew, noisy), and the reasons a camera does not open.
// No phone and no webcam is tried here.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { prepareZXingModule } from 'zxing-wasm/reader'
import { ean13Modules, internalEan13 } from '../src/lib/barcode'
import { cameraTools, hasCamera, readPixels, scanGate, type CameraError } from '../src/lib/camera'

const SUGAR = '6111000000014', TEA = '6111000000021'

describe('from pictures to scans', () => {
  it('counts an article held up once, and again after it was taken away', () => {
    const g = scanGate({ reads: 2, away: 900 })
    expect(g.frame([SUGAR], 0)).toBeNull()                     // one picture alone can be misread
    expect(g.frame([SUGAR], 100)).toBe(SUGAR)
    for (let t = 200; t < 5000; t += 100) expect(g.frame([SUGAR], t)).toBeNull()
    expect(g.frame([], 5100)).toBeNull()                       // a blurred picture is not "taken away"
    expect(g.frame([SUGAR], 5200)).toBeNull()
    expect(g.frame([SUGAR], 5300)).toBeNull()
    for (let t = 5400; t < 6500; t += 100) g.frame([], t)
    g.frame([SUGAR], 6500)
    expect(g.frame([SUGAR], 6600)).toBe(SUGAR)
  })
  it('goes from one article to the next at once', () => {
    const g = scanGate({ reads: 2 })
    g.frame([SUGAR], 0); g.frame([SUGAR], 100)
    expect(g.frame([TEA], 200)).toBeNull()
    expect(g.frame([TEA], 300)).toBe(TEA)
  })
  it('takes nothing while two codes are in sight, nor a code read two different ways', () => {
    const g = scanGate({ reads: 2 })
    for (let t = 0; t < 1000; t += 100) expect(g.frame([SUGAR, TEA], t)).toBeNull()
    expect(g.frame([SUGAR], 1000)).toBeNull()
    expect(g.frame([TEA], 1100)).toBeNull()
    expect(g.frame([SUGAR], 1200)).toBeNull()
    expect(g.frame([SUGAR], 1300)).toBe(SUGAR)
    expect(scanGate({ reads: 1 }).frame(['12'], 0)).toBeNull()  // too short to be a product's code
  })
})

/** A picture of a code as a camera would give it: grey paper, soft edges, some grain, maybe turned. */
function picture(code: string, o: { bar?: number; angle?: number; noise?: number } = {}): ImageData {
  const { bar = 3, angle = 0, noise = 0 } = o
  const bits = ean13Modules(code)
  const W = 640, H = 360, w = bits.length * bar, h = 130
  const data = new Uint8ClampedArray(W * H * 4)
  const cos = Math.cos(angle), sin = Math.sin(angle)
  let seed = 7
  const grain = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed / 2147483648 - 0.5) * noise }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = x - W / 2, dy = y - H / 2
    const u = dx * cos + dy * sin + w / 2, v = -dx * sin + dy * cos + h / 2
    const black = u >= 0 && u < w && v >= 0 && v < h && bits[Math.floor(u / bar)] === '1'
    const c = (black ? 45 : 205) + grain()
    const i = (y * W + x) * 4
    data[i] = data[i + 1] = data[i + 2] = c; data[i + 3] = 255
  }
  return { data, width: W, height: H, colorSpace: 'srgb' } as ImageData
}

describe('the shipped reader', () => {
  beforeAll(async () => {
    const file = createRequire(import.meta.url).resolve('zxing-wasm/reader/zxing_reader.wasm')
    const b = readFileSync(file)
    await prepareZXingModule({ overrides: { wasmBinary: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer }, fireImmediately: true })
  }, 60_000)

  it('reads a product’s code, and a code of the shop’s own', async () => {
    expect(await readPixels(picture(SUGAR))).toEqual([SUGAR])
    const own = internalEan13(42)
    expect(await readPixels(picture(own))).toEqual([own])
  })
  it('reads it small, turned either way, upside down and with grain', async () => {
    expect(await readPixels(picture(SUGAR, { bar: 2 }))).toEqual([SUGAR])
    expect(await readPixels(picture(SUGAR, { angle: 0.2 }))).toEqual([SUGAR])
    expect(await readPixels(picture(SUGAR, { angle: Math.PI / 2 }))).toEqual([SUGAR])
    expect(await readPixels(picture(SUGAR, { angle: Math.PI }))).toEqual([SUGAR])
    expect(await readPixels(picture(SUGAR, { noise: 60 }))).toEqual([SUGAR])
  })
  it('reads nothing where there is nothing', async () => {
    const blank = picture(SUGAR)
    blank.data.fill(200)
    expect(await readPixels(blank)).toEqual([])
  })
})

describe('opening the camera', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  const media = (getUserMedia: unknown, devices: unknown[] = []) => vi.stubGlobal('navigator', { mediaDevices: { getUserMedia, enumerateDevices: async () => devices } })
  const named = (name: string) => Object.assign(new Error(name), { name })
  const why = async (id: string | null = null) => cameraTools.open(id).then(() => null, (e: CameraError) => e.problem)

  it('says why it does not open', async () => {
    vi.stubGlobal('navigator', {})
    expect(await why()).toBe('none')
    expect(await hasCamera()).toBe(false)
    media(async () => { throw named('NotAllowedError') }); expect(await why()).toBe('refused')
    media(async () => { throw named('NotReadableError') }); expect(await why()).toBe('busy')
    media(async () => { throw named('NotFoundError') }); expect(await why()).toBe('none')
    vi.stubGlobal('isSecureContext', false)
    expect(await why()).toBe('insecure')
  })
  it('asks for the camera at the back, and falls back when the one chosen before is gone', async () => {
    const asked: any[] = []
    media(async (c: any) => { asked.push(c); if (c.video.deviceId) throw named('OverconstrainedError'); return 'stream' }, [{ kind: 'audioinput' }, { kind: 'videoinput', deviceId: 'a', label: 'Webcam' }])
    expect(await cameraTools.open('gone')).toBe('stream')
    expect(asked.map((c) => [c.audio, !!c.video.deviceId, c.video.facingMode?.ideal ?? null])).toEqual([[false, true, null], [false, false, 'environment']])
    expect(await hasCamera()).toBe(true)
    expect(await cameraTools.list()).toEqual([{ id: 'a', label: 'Webcam' }])
  })
})
