// Stand-ins for what a real shop computer has and these tests do not: a USB receipt printer (WebUSB),
// a serial port (Web Serial) and a canvas to draw tickets on. They record what HRI sends, byte for byte.
// No real printer is ever tried here: these prove what is SENT, not how a given model prints it.

const listeners = (): Record<string, Array<() => void>> => ({})

export class FakeUsbPrinter {
  opened = false
  sent: Uint8Array[] = []
  /** Switched off or unplugged: the browser still knows it, but it does not answer. */
  off = false
  configuration = { interfaces: [{ interfaceNumber: 0, alternates: [{ interfaceClass: 7, endpoints: [{ direction: 'out' as const, type: 'bulk' as const, endpointNumber: 1 }] }] }] }
  constructor(public vendorId = 0x04b8, public productId = 0x0e15, public productName = 'TM-T20II', public manufacturerName = 'EPSON') {}
  async open() { if (this.off) throw Object.assign(new Error('The device was disconnected.'), { name: 'NetworkError' }); this.opened = true }
  async close() { this.opened = false }
  async selectConfiguration() {}
  async claimInterface() {}
  async releaseInterface() {}
  async transferOut(_endpoint: number, data: Uint8Array) {
    if (this.off) throw Object.assign(new Error('transfer error'), { name: 'NetworkError' })
    this.sent.push(new Uint8Array(data))
    return { status: 'ok' }
  }
  /** Everything received, as one run of bytes. */
  bytes(): number[] { return this.sent.flatMap((b) => [...b]) }
}

export class FakeUsb {
  /** Devices this browser was already allowed to use (getDevices). */
  allowed: FakeUsbPrinter[] = []
  /** What the person picks in the browser's chooser; null = they close it. */
  pick: FakeUsbPrinter | null = null
  private on = listeners()
  async getDevices() { return this.allowed.filter((d) => !d.off) }
  async requestDevice() {
    if (!this.pick) throw Object.assign(new Error('No device selected.'), { name: 'NotFoundError' })
    if (!this.allowed.includes(this.pick)) this.allowed.push(this.pick)
    return this.pick
  }
  addEventListener(type: string, fn: () => void) { (this.on[type] ??= []).push(fn) }
  removeEventListener(type: string, fn: () => void) { this.on[type] = (this.on[type] ?? []).filter((f) => f !== fn) }
  fire(type: 'connect' | 'disconnect') { for (const f of this.on[type] ?? []) f() }
}

export class FakeSerialPort {
  sent: number[] = []
  off = false
  writable: WritableStream<Uint8Array> | null = null
  async open() {
    if (this.off) throw Object.assign(new Error('Failed to open serial port.'), { name: 'NetworkError' })
    const self = this
    this.writable = new WritableStream<Uint8Array>({ write(chunk) { self.sent.push(...chunk) } })
  }
  async close() { this.writable = null }
}
export class FakeSerial {
  allowed: FakeSerialPort[] = []
  pick: FakeSerialPort | null = null
  private on = listeners()
  async getPorts() { return this.allowed }
  async requestPort() {
    if (!this.pick) throw Object.assign(new Error('No port selected.'), { name: 'NotFoundError' })
    if (!this.allowed.includes(this.pick)) this.allowed.push(this.pick)
    return this.pick
  }
  addEventListener(type: string, fn: () => void) { (this.on[type] ??= []).push(fn) }
  removeEventListener(type: string, fn: () => void) { this.on[type] = (this.on[type] ?? []).filter((f) => f !== fn) }
}

/** Puts the fakes on navigator (null takes one away, as in a browser without it). */
export function plug(o: { usb?: FakeUsb | null; serial?: FakeSerial | null }) {
  const nav = globalThis.navigator as unknown as Record<string, unknown>
  for (const k of ['usb', 'serial'] as const) {
    if (!(k in o)) continue
    Object.defineProperty(nav, k, { value: o[k] ?? undefined, configurable: true, writable: true })
    if (o[k] === null) delete nav[k]
  }
}

/** A canvas that draws nothing but remembers every text written on it (jsdom has none). */
export const drawnTexts: string[] = []
/** The writing direction the last ticket was drawn in. */
export const canvasLog = { direction: '', width: 0 }
export function fakeCanvas() {
  const ctx = {
    font: '', textAlign: 'start', textBaseline: 'alphabetic', fillStyle: '#000',
    measureText: (s: string) => ({ width: s.length * 11 }),
    fillText: (s: string) => { drawnTexts.push(s) },
    fillRect: () => {},
    set direction(d: string) { canvasLog.direction = d },
    get direction() { return canvasLog.direction },
    getImageData: (_x: number, _y: number, w: number, h: number) => {
      canvasLog.width = w
      const data = new Uint8ClampedArray(w * h * 4)
      for (let i = 0; i < Math.min(data.length, 4000); i += 4) { data[i + 3] = 255 }   // a black band at the top
      return { data }
    },
  }
  ;(globalThis.HTMLCanvasElement.prototype as unknown as { getContext: () => unknown }).getContext = () => ctx
}

/** Does `bytes` hold `part` somewhere? */
export function holds(bytes: ArrayLike<number>, part: number[]): boolean {
  const b = Array.from(bytes)
  outer: for (let i = 0; i + part.length <= b.length; i++) {
    for (let j = 0; j < part.length; j++) if (b[i + j] !== part[j]) continue outer
    return true
  }
  return false
}
