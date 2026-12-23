// The bytes sent to a receipt printer, the choices kept on the computer, and what happens when
// the browser or the device is not there. No real printer, drawer or terminal is used here:
// these tests prove the bytes and the soft failures, not the hardware.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PAPER_DOTS, buildJob, concat, cut, drawerPulse, feed, init, packRaster, rasterBlock, rasterImage, trimRaster } from '../src/lib/devices/escpos'
import { DEFAULT_PREFS, loadPrefs, savePrefs } from '../src/lib/devices/prefs'
import { kickDrawer, printTestPage, printTicket } from '../src/lib/devices/print'
import { testRows, ticketRows, type PaperWords } from '../src/lib/devices/ticketPaper'
import { DeviceError, chooseSerialPrinter, chooseUsbPrinter, deviceSupport, findOutEndpoint, sendSerial, sendUsb } from '../src/lib/devices/transport'

/** A picture of w × h pixels, white, with the listed pixels black. */
function picture(w: number, h: number, black: Array<[number, number]>, alpha = 255): Uint8ClampedArray {
  const px = new Uint8ClampedArray(w * h * 4).fill(255)
  for (const [x, y] of black) px.set([0, 0, 0, alpha], (y * w + x) * 4)
  return px
}

const fault = async (p: Promise<unknown>): Promise<string> => {
  try { await p } catch (e) { if (e instanceof DeviceError) return e.fault; throw e }
  throw new Error('expected a DeviceError')
}

describe('ESC/POS bytes', () => {
  it('packs a picture one bit per dot, leftmost dot in the high bit, rows padded to a byte', () => {
    const r = packRaster(picture(10, 2, [[0, 0], [7, 0], [8, 0], [9, 1]]), 10, 2)
    expect(r.widthBytes).toBe(2)
    expect(r.height).toBe(2)
    expect([...r.bits]).toEqual([0b10000001, 0b10000000, 0b00000000, 0b01000000])
  })

  it('takes dark for black and light, or see-through, for paper', () => {
    const px = new Uint8ClampedArray([
      40, 40, 40, 255,        // dark grey: black
      220, 220, 220, 255,     // light grey: paper
      255, 0, 0, 255,         // pure red is dark to a thermal head
      0, 0, 0, 0,             // black but fully see-through: paper
      0, 0, 0, 128,           // half see-through black: grey 127, black
      255, 255, 0, 255,       // yellow: paper
      0, 0, 255, 255,         // blue: black
      255, 255, 255, 255,     // white: paper
    ])
    expect([...packRaster(px, 8, 1).bits]).toEqual([0b10101010])
    expect(() => packRaster(px, 8, 2)).toThrow()
  })

  it('wraps rows in GS v 0 with the width in bytes and the height in rows, low byte first', () => {
    const bits = new Uint8Array(72 * 3).fill(0xff)
    const block = rasterBlock(bits, 72, 3)
    expect([...block.subarray(0, 8)]).toEqual([0x1d, 0x76, 0x30, 0x00, 72, 0, 3, 0])
    expect(block.length).toBe(8 + 72 * 3)
    expect(() => rasterBlock(bits, 72, 4)).toThrow()
    // A tall ticket goes in bands that join on paper: 300 rows = 120 + 120 + 60.
    const tall = { bits: new Uint8Array(48 * 300).fill(1), widthBytes: 48, height: 300 }
    const image = rasterImage(tall)
    expect(image.length).toBe(3 * 8 + 48 * 300)
    expect([...image.subarray(0, 8)]).toEqual([0x1d, 0x76, 0x30, 0x00, 48, 0, 120, 0])
    const third = 2 * (8 + 48 * 120)
    expect([...image.subarray(third, third + 8)]).toEqual([0x1d, 0x76, 0x30, 0x00, 48, 0, 60, 0])
    // More than 255 rows in one band needs the high byte.
    expect([...rasterImage(tall, 300).subarray(4, 8)]).toEqual([48, 0, 300 & 0xff, 300 >> 8])
  })

  it('cuts the paper, feeds it and kicks the drawer with the standard commands', () => {
    expect([...init()]).toEqual([0x1b, 0x40])
    expect([...feed(3)]).toEqual([0x1b, 0x64, 3])
    expect([...cut()]).toEqual([0x1d, 0x56, 0x42, 80])
    expect([...cut(999)]).toEqual([0x1d, 0x56, 0x42, 255])
    expect([...drawerPulse()]).toEqual([0x1b, 0x70, 0, 25, 125])          // 50 ms on, 250 ms off, in 2 ms steps
    expect([...drawerPulse(1, 100, 400)]).toEqual([0x1b, 0x70, 1, 50, 200])
    expect([...drawerPulse(0, 9999, 0)]).toEqual([0x1b, 0x70, 0, 255, 1])
    expect(PAPER_DOTS).toEqual({ 80: 576, 58: 384 })
    expect([...concat([1, 2], Uint8Array.of(3))]).toEqual([1, 2, 3])
  })

  it('builds a job: drawer first, then each copy and its cut, with no blank paper under the last line', () => {
    const raster = packRaster(picture(8, 6, [[0, 0], [3, 1]]), 8, 6)
    expect(trimRaster(raster).height).toBe(2)
    const job = buildJob({ raster, copies: 2, drawer: true })
    const one = [0x1d, 0x76, 0x30, 0x00, 1, 0, 2, 0, 0b10000000, 0b00010000, 0x1b, 0x64, 1, 0x1d, 0x56, 0x42, 80]
    expect([...job]).toEqual([0x1b, 0x40, 0x1b, 0x70, 0, 25, 125, ...one, ...one])
    // Only the pulse, to open the drawer with nothing to print.
    expect([...buildJob({ drawer: true, drawerPin: 1 })]).toEqual([0x1b, 0x40, 0x1b, 0x70, 1, 25, 125])
    // A printer without a knife: paper is pushed out instead.
    expect([...buildJob({ raster, cut: false })].slice(-6)).toEqual([0x1b, 0x64, 1, 0x1b, 0x64, 4])
    // A page that is all white still prints one row rather than nothing.
    expect(trimRaster(packRaster(picture(8, 4, []), 8, 4)).height).toBe(1)
  })
})

describe('the ticket’s rows', () => {
  const words: PaperWords = {
    t: (k, v) => (v ? `${k}(${Object.values(v).join(',')})` : k), money: (n, unit) => `${n.toFixed(2)}${unit === false ? '' : ' DH'}`,
    qty: (n) => String(n), date: () => '12/12/2026 10:30', dir: 'ltr', lang: 'fr',
  }
  const sale = {
    ticket_code: 'C1-000042', created_at: '2026-12-12T10:30:00Z', status: 'completed', cashier_name: 'Youssef Idrissi', price_level: 'detail',
    org: { name: 'Hri Al Baraka', city: 'Casablanca', phone: '0522 00 00 00', ice: '001234567000089', address: '12 rue du Marché', ticket_footer: 'Merci, à bientôt' },
    store: { city: 'Casablanca' }, customer: { name: 'Café Atlas', balance: 300 },
    lines: [{ label: 'Sucre pain 2 kg', qty: 2, unit_price: 14, line_total: 28 }],
    subtotal: 28, discount_total: 3, total: 25, vat_total: 2.27, change_given: 0, credit_amount: 5,
    payments: [{ method: 'card', amount: 20, reference: 'AUT 004512' }], invoice: { number: 'FA-2026-0007' },
  }

  it('carry the shop, the lines, the totals, the slip reference and the footer line', () => {
    const rows = ticketRows(sale, words)
    const flat = rows.map((r) => r.kind === 'text' ? r.text : r.kind === 'pair' ? `${r.left} | ${r.right}` : r.kind)
    expect(flat[0]).toBe('Hri Al Baraka')
    expect(flat).toContain('12 rue du Marché')
    expect(flat).toContain('ICE 001234567000089')
    expect(flat).toContain('C1-000042 | 12/12/2026 10:30')
    expect(flat).toContain('Sucre pain 2 kg | 28.00')
    expect(flat).toContain('2 × 14.00')
    expect(flat).toContain('ticket.discount | − 3.00 DH')
    expect(flat).toContain('ticket.total | 25.00 DH')
    expect(flat).toContain('method.card | 20.00 DH')
    expect(flat).toContain('pay.reference : AUT 004512')
    expect(flat).toContain('ticket.on_credit | 5.00 DH')
    expect(flat).toContain('invoice.title FA-2026-0007')
    expect(flat[flat.length - 1]).toBe('Merci, à bientôt')
    // Without a footer line of its own the shop's ticket says thank you.
    const plain = ticketRows({ ...sale, org: { name: 'Hri' }, payments: [], discount_total: 0, credit_amount: 0, invoice: null, customer: null }, words)
    expect(plain[plain.length - 1]).toMatchObject({ text: 'ticket.thanks' })
    expect(plain.some((r) => r.kind === 'pair' && r.left === 'ticket.subtotal')).toBe(false)
    expect(testRows('Hri Al Baraka', 58, words).some((r) => r.kind === 'pair' && r.right === '58 mm')).toBe(true)
  })
})

describe('the choices kept on this computer', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  const fakeStore = () => {
    const data = new Map<string, string>()
    return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) }, removeItem: (k: string) => { data.delete(k) } }
  }

  it('are stored one key each under hri.device.*, and read back', () => {
    const store = fakeStore()
    vi.stubGlobal('localStorage', store)
    expect(loadPrefs()).toEqual(DEFAULT_PREFS)
    expect(savePrefs({ printer: 'usb', paper: 58, copies: 2, autoPrint: true, drawer: true, drawerPin: 1, usbVendor: 0x04b8, usbProduct: 0x0e15, cardRefRequired: true, baud: 19200 })).toBe(true)
    expect([...store.data.keys()].every((k) => k.startsWith('hri.device.'))).toBe(true)
    expect(store.data.get('hri.device.printer')).toBe('usb')
    expect(store.data.get('hri.device.auto_print')).toBe('1')
    expect(loadPrefs()).toEqual({ printer: 'usb', paper: 58, copies: 2, autoPrint: true, drawer: true, drawerPin: 1, baud: 19200, usbVendor: 0x04b8, usbProduct: 0x0e15, cardRefRequired: true, profile: null, encoding: 'cp850', cutMode: 'partial', sound: true, payPad: false, navRail: false, tillFrequent: false, tillPictures: true, countGrid: true, helpVideos: true, cameraScan: true, spoolName: null })
    savePrefs({ usbVendor: null, autoPrint: false })
    expect(store.data.has('hri.device.usb_vendor')).toBe(false)
    expect(loadPrefs()).toMatchObject({ usbVendor: null, autoPrint: false, paper: 58 })
    // "Afficher les boutons vidéo": on by default, hidden on this computer only.
    expect(DEFAULT_PREFS.helpVideos).toBe(true)
    savePrefs({ helpVideos: false })
    expect(store.data.get('hri.device.help_videos')).toBe('0')
    expect(loadPrefs().helpVideos).toBe(false)
  })

  it('fall back to safe values when the storage holds nonsense or is closed', () => {
    const store = fakeStore()
    vi.stubGlobal('localStorage', store)
    for (const [k, v] of [['printer', 'fax'], ['paper', '77'], ['copies', '40'], ['auto_print', 'yes'], ['drawer_pin', '7'], ['baud', '1'], ['usb_vendor', 'abc']]) store.data.set(`hri.device.${k}`, v)
    expect(loadPrefs()).toEqual(DEFAULT_PREFS)
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') }, removeItem: () => {} })
    expect(loadPrefs()).toEqual(DEFAULT_PREFS)
    expect(savePrefs({ paper: 58 })).toBe(false)
  })
})

describe('a device that is not there', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  const words: PaperWords = { t: (k) => k, money: (n) => String(n), qty: (n) => String(n), date: () => '', dir: 'ltr', lang: 'fr' }
  const bytes = Uint8Array.of(1, 2, 3)

  it('says so when the browser has neither WebUSB nor Web Serial', async () => {
    vi.stubGlobal('navigator', {})
    expect(deviceSupport()).toEqual({ usb: false, serial: false, spool: false })
    expect(await fault(chooseUsbPrinter())).toBe('no_usb')
    expect(await fault(sendUsb(bytes, { vendorId: 1, productId: 2 }))).toBe('no_usb')
    expect(await fault(chooseSerialPrinter())).toBe('no_serial')
    expect(await fault(sendSerial(bytes, 9600))).toBe('no_serial')
  })

  it('says which step failed over USB: nothing chosen, unplugged, held by another program, not a printer', async () => {
    const named = (name: string) => Object.assign(new Error(name), { name })
    const sent: number[][] = []
    const device = {
      vendorId: 0x04b8, productId: 0x0e15, opened: false, configuration: null as unknown,
      async open() { this.opened = true }, async close() { this.opened = false },
      async selectConfiguration() { this.configuration = { interfaces: [
        { interfaceNumber: 0, alternates: [], alternate: { interfaceClass: 3, endpoints: [{ direction: 'out', type: 'interrupt', endpointNumber: 1 }] } },
        { interfaceNumber: 1, alternates: [], alternate: { interfaceClass: 7, endpoints: [{ direction: 'in', type: 'bulk', endpointNumber: 2 }, { direction: 'out', type: 'bulk', endpointNumber: 3 }] } },
      ] } },
      claimed: [] as number[],
      async claimInterface(n: number) { this.claimed.push(n) }, async releaseInterface() {},
      async transferOut(endpoint: number, data: Uint8Array) { sent.push([endpoint, data.length]); return { status: 'ok' } },
    }
    vi.stubGlobal('navigator', { usb: { getDevices: async () => [device], requestDevice: async () => { throw named('NotFoundError') } } })
    expect(deviceSupport().usb).toBe(true)
    expect(await fault(chooseUsbPrinter())).toBe('not_chosen')                       // the person closed the list
    expect(await fault(sendUsb(bytes, { vendorId: null, productId: null }))).toBe('not_chosen')
    expect(await fault(sendUsb(bytes, { vendorId: 1, productId: 1 }))).toBe('not_found')  // chosen once, not plugged in today
    // The right device: the printer interface is claimed and the bytes go to its bulk OUT endpoint, in pieces.
    await sendUsb(new Uint8Array(9000), { vendorId: 0x04b8, productId: 0x0e15 })
    expect(device.claimed).toEqual([1])
    expect(sent).toEqual([[3, 4096], [3, 4096], [3, 808]])
    expect(device.opened).toBe(false)                                                 // and it is let go afterwards
    // Windows' own driver holds the printer.
    device.claimInterface = async () => { throw named('SecurityError') }
    expect(await fault(sendUsb(bytes, { vendorId: 0x04b8, productId: 0x0e15 }))).toBe('busy')
    // The cable is pulled half-way.
    device.claimInterface = async () => {}
    device.transferOut = async () => { throw named('NetworkError') }
    expect(await fault(sendUsb(bytes, { vendorId: 0x04b8, productId: 0x0e15 }))).toBe('failed')
    // A mouse was picked instead of a printer.
    device.configuration = { interfaces: [{ interfaceNumber: 0, alternates: [], alternate: { interfaceClass: 3, endpoints: [{ direction: 'in', type: 'interrupt', endpointNumber: 1 }] } }] }
    expect(await fault(sendUsb(bytes, { vendorId: 0x04b8, productId: 0x0e15 }))).toBe('no_endpoint')
    expect(findOutEndpoint(null)).toBeNull()
  })

  it('writes to a serial port at the chosen speed, and says when none was chosen or it is taken', async () => {
    const written: number[] = []
    let speed = 0, closed = false
    const port = {
      async open(o: { baudRate: number }) { speed = o.baudRate }, async close() { closed = true },
      writable: { getWriter: () => ({ write: async (d: Uint8Array) => { written.push(d.length) }, releaseLock() {} }) },
    }
    const ports: unknown[] = []
    vi.stubGlobal('navigator', { serial: { getPorts: async () => ports, requestPort: async () => port } })
    expect(await fault(sendSerial(bytes, 9600))).toBe('not_chosen')
    await chooseSerialPrinter()
    ports.push(port)
    await sendSerial(new Uint8Array(2500), 19200)
    expect(speed).toBe(19200)
    expect(written).toEqual([1024, 1024, 452])
    expect(closed).toBe(true)
    port.open = async () => { throw Object.assign(new Error('x'), { name: 'InvalidStateError' }) }
    expect(await fault(sendSerial(bytes, 9600))).toBe('busy')
  })

  it('never opens a drawer through the system’s dialog, and needs a real canvas to draw a ticket', async () => {
    vi.stubGlobal('navigator', {})
    expect(await fault(kickDrawer({ ...DEFAULT_PREFS, printer: 'system', drawer: true }))).toBe('no_direct')
    expect(await fault(kickDrawer({ ...DEFAULT_PREFS, printer: 'usb', drawer: false }))).toBe('no_drawer')
    expect(await fault(kickDrawer({ ...DEFAULT_PREFS, printer: 'usb', drawer: true, usbVendor: 1, usbProduct: 1 }))).toBe('no_usb')
    // A browser without the way to reach the printer is said first, before any drawing.
    expect(await fault(printTicket({ lines: [], payments: [] }, words, { ...DEFAULT_PREFS, printer: 'usb' }))).toBe('no_usb')
    expect(await fault(printTestPage('Hri', words, { ...DEFAULT_PREFS, printer: 'serial' }))).toBe('no_serial')
    // Here (no browser) there is no canvas: drawing a ticket fails softly, before anything is sent.
    // A French ticket needs no drawing (it goes as the printer's own text): it only lacks a chosen printer.
    vi.stubGlobal('navigator', { usb: {}, serial: {} })
    expect(await fault(printTicket({ lines: [], payments: [] }, words, { ...DEFAULT_PREFS, printer: 'usb' }))).toBe('not_chosen')
    expect(await fault(printTicket({ lines: [], payments: [] }, { ...words, lang: 'ar', dir: 'rtl' }, { ...DEFAULT_PREFS, printer: 'usb' }))).toBe('no_canvas')
    expect(await fault(printTestPage('Hri', words, { ...DEFAULT_PREFS, printer: 'serial' }))).toBe('no_canvas')
    // The system's dialog is the browser's own print().
    const print = vi.fn()
    vi.stubGlobal('print', print)
    await printTicket({}, words, DEFAULT_PREFS)
    await printTestPage('Hri', words, DEFAULT_PREFS)
    expect(print).toHaveBeenCalledTimes(2)
  })
})
