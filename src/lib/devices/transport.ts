// Getting bytes to a receipt printer from the browser: WebUSB (Chrome, Edge and the desktop
// program built on them) or Web Serial (a serial port, or a USB printer seen as one).
// Neither exists in Firefox or Safari, and a printer can be switched off, out of paper or
// held by another program — so nothing here throws a raw error: every failure is a
// DeviceError with a code the screens turn into one clear sentence.

import { desktop } from '../desktop'

export type DeviceFault =
  | 'no_usb'        // this browser has no WebUSB
  | 'no_serial'     // this browser has no Web Serial
  | 'no_spool'      // printing through a printer of Windows needs the desktop program
  | 'not_chosen'    // no printer was chosen on this computer yet (or the choice was cancelled)
  | 'not_found'     // the chosen printer is not plugged in or not switched on
  | 'busy'          // another program (the system's printer driver, another tab) holds the device
  | 'no_endpoint'   // the USB device chosen is not something one can print to
  | 'failed'        // the device stopped answering half-way
  | 'no_canvas'     // the browser could not draw the ticket
  | 'no_direct'     // asked of the system's print dialog something only a printer driven directly can do
  | 'no_drawer'     // no cash drawer is declared on this computer

export class DeviceError extends Error {
  constructor(public fault: DeviceFault, message?: string) { super(message ?? fault); this.name = 'DeviceError' }
}

// The small part of WebUSB and Web Serial used here (TypeScript's own DOM types do not carry them).
interface UsbEndpoint { direction: 'in' | 'out'; type: 'bulk' | 'interrupt' | 'isochronous'; endpointNumber: number }
interface UsbAlternate { interfaceClass: number; endpoints: UsbEndpoint[] }
interface UsbInterface { interfaceNumber: number; alternate?: UsbAlternate; alternates: UsbAlternate[] }
interface UsbConfiguration { interfaces: UsbInterface[] }
export interface UsbDevice {
  vendorId: number; productId: number; productName?: string; manufacturerName?: string
  opened: boolean; configuration: UsbConfiguration | null
  open(): Promise<void>; close(): Promise<void>
  selectConfiguration(n: number): Promise<void>
  claimInterface(n: number): Promise<void>; releaseInterface(n: number): Promise<void>
  transferOut(endpoint: number, data: Uint8Array): Promise<{ status: string }>
}
interface Usb { getDevices(): Promise<UsbDevice[]>; requestDevice(o: { filters: unknown[] }): Promise<UsbDevice> }
interface SerialPort {
  open(o: { baudRate: number }): Promise<void>; close(): Promise<void>
  writable: WritableStream<Uint8Array> | null
}
interface Serial { getPorts(): Promise<SerialPort[]>; requestPort(o?: unknown): Promise<SerialPort> }

const usbOf = (): Usb | null => (globalThis.navigator as unknown as { usb?: Usb } | undefined)?.usb ?? null
const serialOf = (): Serial | null => (globalThis.navigator as unknown as { serial?: Serial } | undefined)?.serial ?? null

/** The USB devices and serial ports this browser was already allowed to use (no question asked). */
export async function allowedDevices(): Promise<{ usb: UsbDevice[] | null; serial: number | null }> {
  const usb = usbOf(), serial = serialOf()
  let devices: UsbDevice[] | null = null, ports: number | null = null
  try { devices = usb ? await usb.getDevices() : null } catch { devices = [] }
  try { ports = serial ? (await serial.getPorts()).length : null } catch { ports = 0 }
  return { usb: devices, serial: ports }
}

/** Calls `fn` when a USB device or serial port is plugged in or pulled out. Returns the way to stop. */
export function onPlug(fn: () => void): () => void {
  const targets = [usbOf(), serialOf()].filter(Boolean) as unknown as Array<{ addEventListener?: (t: string, f: () => void) => void; removeEventListener?: (t: string, f: () => void) => void }>
  for (const t of targets) { t.addEventListener?.('connect', fn); t.addEventListener?.('disconnect', fn) }
  return () => { for (const t of targets) { t.removeEventListener?.('connect', fn); t.removeEventListener?.('disconnect', fn) } }
}

/** What this browser can do, to show the right choices and the right explanation. */
export function deviceSupport(): { usb: boolean; serial: boolean; spool: boolean } {
  return { usb: !!usbOf(), serial: !!serialOf(), spool: !!desktop() }
}

const nameOf = (e: unknown) => (e as { name?: string } | null)?.name ?? ''
/** Turns whatever the browser threw into one of our faults. */
function fault(e: unknown, fallback: DeviceFault): DeviceError {
  if (e instanceof DeviceError) return e
  const name = nameOf(e)
  const text = String((e as Error | null)?.message ?? e)
  if (name === 'NotFoundError') return new DeviceError(fallback === 'not_chosen' ? 'not_chosen' : 'not_found', text)
  if (name === 'SecurityError' || name === 'NotAllowedError' || name === 'InvalidStateError' || /access denied|unable to claim|already open|in use/i.test(text)) return new DeviceError('busy', text)
  if (name === 'NetworkError') return new DeviceError('failed', text)
  return new DeviceError(fallback, text)
}

// ───────── USB ─────────
/** Opens the browser's own list of USB devices; the person picks the printer once. */
export async function chooseUsbPrinter(): Promise<{ vendorId: number; productId: number; name: string }> {
  const usb = usbOf()
  if (!usb) throw new DeviceError('no_usb')
  try {
    // No filter: many receipt printers do not announce themselves as printers.
    const d = await usb.requestDevice({ filters: [] })
    return { vendorId: d.vendorId, productId: d.productId, name: [d.manufacturerName, d.productName].filter(Boolean).join(' ') || `USB ${hex(d.vendorId)}:${hex(d.productId)}` }
  } catch (e) { throw fault(e, 'not_chosen') }
}
const hex = (n: number) => n.toString(16).padStart(4, '0')

/** The interface and endpoint to write to: a printer-class interface first, else the first one that takes bulk data. */
export function findOutEndpoint(config: UsbConfiguration | null): { iface: number; endpoint: number } | null {
  const found: Array<{ iface: number; endpoint: number; printer: boolean }> = []
  for (const i of config?.interfaces ?? []) {
    for (const alt of i.alternate ? [i.alternate] : i.alternates ?? []) {
      const out = alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk')
      if (out) found.push({ iface: i.interfaceNumber, endpoint: out.endpointNumber, printer: alt.interfaceClass === 7 })
    }
  }
  const best = found.find((f) => f.printer) ?? found[0]
  return best ? { iface: best.iface, endpoint: best.endpoint } : null
}

export async function sendUsb(bytes: Uint8Array, chosen: { vendorId: number | null; productId: number | null }): Promise<void> {
  const usb = usbOf()
  if (!usb) throw new DeviceError('no_usb')
  if (chosen.vendorId === null || chosen.productId === null) throw new DeviceError('not_chosen')
  let device: UsbDevice | undefined
  try {
    device = (await usb.getDevices()).find((d) => d.vendorId === chosen.vendorId && d.productId === chosen.productId)
  } catch (e) { throw fault(e, 'failed') }
  if (!device) throw new DeviceError('not_found')
  let claimed: number | null = null
  try {
    if (!device.opened) await device.open()
    if (!device.configuration) await device.selectConfiguration(1)
    const target = findOutEndpoint(device.configuration)
    if (!target) throw new DeviceError('no_endpoint')
    await device.claimInterface(target.iface)
    claimed = target.iface
    // In pieces: a cheap printer's buffer overflows when a whole ticket arrives at once.
    for (let at = 0; at < bytes.length; at += 4096) {
      const res = await device.transferOut(target.endpoint, bytes.subarray(at, at + 4096))
      if (res.status !== 'ok') throw new DeviceError('failed', res.status)
    }
  } catch (e) {
    throw fault(e, 'failed')
  } finally {
    try { if (claimed !== null) await device.releaseInterface(claimed) } catch { /* the cable was pulled: nothing to release */ }
    try { if (device.opened) await device.close() } catch { /* same */ }
  }
}

// ───────── Serial ─────────
/** Opens the browser's own list of serial ports; the choice is remembered by the browser itself. */
export async function chooseSerialPrinter(): Promise<void> {
  const serial = serialOf()
  if (!serial) throw new DeviceError('no_serial')
  try { await serial.requestPort() } catch (e) { throw fault(e, 'not_chosen') }
}

export async function sendSerial(bytes: Uint8Array, baud: number): Promise<void> {
  const serial = serialOf()
  if (!serial) throw new DeviceError('no_serial')
  let port: SerialPort | undefined
  try { port = (await serial.getPorts())[0] } catch (e) { throw fault(e, 'failed') }
  if (!port) throw new DeviceError('not_chosen')
  let opened = false
  try {
    await port.open({ baudRate: baud })
    opened = true
    if (!port.writable) throw new DeviceError('failed')
    const writer = port.writable.getWriter()
    try {
      for (let at = 0; at < bytes.length; at += 1024) await writer.write(bytes.subarray(at, at + 1024))
    } finally { writer.releaseLock() }
  } catch (e) {
    throw fault(e, 'failed')
  } finally {
    try { if (opened) await port.close() } catch { /* already gone */ }
  }
}

// ───────── A printer installed in Windows (the desktop program only) ─────────
/** The printers Windows knows, or an empty list outside the desktop program. */
export async function windowsPrinters(): Promise<Array<{ name: string; label: string }>> {
  try { return await desktop()?.printers() ?? [] } catch { return [] }
}

const SPOOL_FAULTS: readonly DeviceFault[] = ['not_found', 'busy', 'failed']
/** Hands the ticket to Windows as it is, for that printer: it cuts, prints and opens the drawer by itself. */
export async function sendSpool(bytes: Uint8Array, name: string | null): Promise<void> {
  const d = desktop()
  if (!d) throw new DeviceError('no_spool')
  if (!name) throw new DeviceError('not_chosen')
  let wrong: string | null
  try { wrong = await d.printRaw(name, bytes) } catch (e) { throw new DeviceError('failed', String((e as Error | null)?.message ?? e)) }
  if (wrong) throw new DeviceError(SPOOL_FAULTS.find((f) => f === wrong) ?? 'failed', wrong)
}
