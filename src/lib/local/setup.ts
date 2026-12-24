// Setting a shop up in a few clicks, with no server: what the shop program and the back office pass each other.
//
//   1. <shop address>/#invite=<b64u JSON>   the seller's invitation: it only pre-fills the first start (not signed).
//   2. HRI-REQ:<ref or ->:<computer code>    the line the shop sends to the seller (WhatsApp, e-mail or copy).
//   4. <shop address>/#code=<licence code>  the seller's answer: the shop offers to activate it.
//   5. localStorage['hri.devices.preset']    the devices of the invitation, for the devices set-up.
// See /home/user/scratch/round2-rules.md, "How the shop program and the back office talk".
import type { Seller } from '../config'
import { fromB64u, toB64u } from '../licence'
import type { Lang } from '../types'

export const DEVICES_KEY = 'hri.devices.preset'
const REF = /^[A-Z0-9]{4,12}$/

export interface Devices {
  printer?: { width?: 58 | 80; link?: 'usb' | 'serial' | 'browser' }
  drawer?: boolean
  scanner?: boolean
  card?: boolean
}

export interface Invite {
  ref: string | null
  lang: Lang | null
  shop: { name: string; city: string; phone: string; ice: string }
  seller: Seller
  devices: Devices | null
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const str = (v: unknown, max = 120): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** Keeps only the device choices the program knows, with their allowed values. */
export function cleanDevices(raw: unknown): Devices | null {
  const d = obj(raw), out: Devices = {}
  const p = obj(d.printer)
  const printer: NonNullable<Devices['printer']> = {}
  if (p.width === 58 || p.width === 80) printer.width = p.width
  if (p.link === 'usb' || p.link === 'serial' || p.link === 'browser') printer.link = p.link
  if (Object.keys(printer).length) out.printer = printer
  for (const k of ['drawer', 'scanner', 'card'] as const) if (typeof d[k] === 'boolean') out[k] = d[k] as boolean
  return Object.keys(out).length ? out : null
}

/** A seller's contact, cleaned: nothing but short texts. */
export function cleanSeller(raw: unknown): Seller {
  const s = obj(raw)
  return { name: str(s.name), phone: str(s.phone, 40), whatsapp: str(s.whatsapp, 40), email: str(s.email, 120) }
}
export const hasContact = (s: Seller | null | undefined): s is Seller => !!s && !!(s.name || s.phone || s.whatsapp || s.email)

/** Reads an invitation (the part after "#invite="). Null when it is not one: a broken link is ignored. */
export function readInvite(text: string): Invite | null {
  let raw: unknown
  try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(fromB64u(text.trim()))) } catch { return null }
  const j = obj(raw)
  if (j.v !== 1) return null
  const ref = str(j.ref, 12).toUpperCase()
  const shop = obj(j.shop)
  return {
    ref: REF.test(ref) ? ref : null,
    lang: j.lang === 'fr' || j.lang === 'ar' || j.lang === 'en' ? j.lang : null,
    shop: { name: str(shop.name, 80), city: str(shop.city, 60), phone: str(shop.phone, 40), ice: str(shop.ice, 20).replace(/\s+/g, '') },
    seller: cleanSeller(j.seller),
    devices: cleanDevices(j.devices),
  }
}

/** Makes an invitation link's part after "#invite=" (the back office does the same). */
export function inviteText(o: Record<string, unknown>): string {
  return toB64u(new TextEncoder().encode(JSON.stringify({ v: 1, ...o })))
}

/** Puts the invitation's devices where the devices set-up looks for them. */
export function keepDevices(devices: Devices | null): void {
  if (!devices) return
  try { localStorage.setItem(DEVICES_KEY, JSON.stringify(devices)) } catch { /* storage may be unavailable */ }
}

export interface FromAddress { invite: string | null; code: string | null }

/**
 * Reads "#invite=…" or "#code=…" in the address and removes it, so that it is neither kept in the history nor
 * applied twice. Anything else in the address is left as it is.
 */
export function takeFromAddress(): FromAddress {
  if (typeof window === 'undefined') return { invite: null, code: null }
  const m = /^#(invite|code)=(.*)$/s.exec(window.location.hash)
  if (!m) return { invite: null, code: null }
  let value = m[2]
  try { value = decodeURIComponent(value) } catch { /* kept as it came */ }
  try { window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search) } catch { window.location.hash = '' }
  return m[1] === 'invite' ? { invite: value, code: null } : { invite: null, code: value }
}

/** Finds the invitation in what was pasted (the seller's link, or their whole message): its part after "#invite=", or null. */
export function pickInvite(text: string): string | null {
  const m = /#invite=([A-Za-z0-9_-]+)/.exec(text)
  return m && readInvite(m[1]) ? m[1] : null
}

let atStart: FromAddress | null = null
/**
 * takeFromAddress for the program's start. React may run a state's first value twice in a row (strict mode):
 * the second run, in the same moment, gets what the first one took.
 */
export function takeAtStart(): FromAddress {
  if (atStart) return atStart
  const got = takeFromAddress()
  atStart = got
  setTimeout(() => { atStart = null }, 0)
  return got
}

/** The line the back office looks for in the shop's message. */
export const requestLine = (ref: string | null, device: string) => `HRI-REQ:${ref && REF.test(ref) ? ref : '-'}:${device}`

/** A Moroccan number as WhatsApp wants it: 0661… becomes 212661…; +212 and 00212 lose their prefix. */
export function waNumber(phone: string): string {
  let d = phone.replace(/\D/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  if (d.length === 10 && d.startsWith('0')) d = `212${d.slice(1)}`
  return d
}

export type SentBy = 'whatsapp' | 'email' | 'copied' | 'shown'

/** How the message will go: WhatsApp when the seller has a number, else e-mail, else a copy. */
export function sendWay(seller: Seller | null): 'whatsapp' | 'email' | 'copy' {
  if (seller && waNumber(seller.whatsapp || seller.phone).length >= 8) return 'whatsapp'
  if (seller?.email) return 'email'
  return 'copy'
}

/** Opens WhatsApp or the e-mail program with the message, or copies it. 'shown' when nothing could be done: show the text. */
export async function sendToSeller(seller: Seller | null, subject: string, text: string, open: (url: string) => void = (u) => { window.open(u, '_blank', 'noopener') }): Promise<SentBy> {
  const way = sendWay(seller)
  if (way === 'whatsapp') { open(`https://wa.me/${waNumber(seller!.whatsapp || seller!.phone)}?text=${encodeURIComponent(text)}`); return 'whatsapp' }
  if (way === 'email') { open(`mailto:${encodeURIComponent(seller!.email).replace(/%40/g, '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`); return 'email' }
  try {
    if (!navigator.clipboard) return 'shown'
    await navigator.clipboard.writeText(text)
    return 'copied'
  } catch { return 'shown' }
}

/**
 * Finds the licence code in what was pasted: often the seller's whole message, greeting and thanks
 * included, sometimes with the code cut over two lines. Takes the `HRI1.` code and the pieces that
 * follow it until the signature is whole (an ECDSA P-256 signature is 86 characters), and nothing after.
 */
export function pickCode(text: string): string {
  const at = text.indexOf('HRI1.')
  if (at < 0) return text
  let code = ''
  for (const token of text.slice(at).split(/\s+/)) {
    const part = /^[A-Za-z0-9_.-]*/.exec(token)![0]
    code += part
    const bits = code.split('.')
    if (part !== token || (bits.length >= 3 && bits[2].length >= 86)) break
  }
  return code.replace(/\.+$/, '')
}
