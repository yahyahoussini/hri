// The second reading of a licence code.
//
// Written apart from src/lib/licence.ts on purpose, and sharing none of its code: its own base64url
// decoding, its own SHA-256 and its own ECDSA P-256 check, in plain JavaScript, without the browser's
// WebCrypto. Whoever changes the first reader (or WebCrypto) so that it takes any code still meets this one.
import { p256Verify } from './p256'
import { sha256 } from './sha256'

/** What the second reader keeps of a licence: what the shop's values must match. */
export interface SecondLicence {
  id: string
  kind: 'trial' | 'lifetime' | 'monthly' | 'yearly'
  until: string | null
  grace: number
  tills: number
  modules: string[]
  device: string | null
}

export type SecondResult = { good: true; licence: SecondLicence } | { good: false; why: 'shape' | 'seal' }

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const VALUE = new Map([...ALPHABET].map((c, i) => [c, i]))

/** base64url (with or without padding, with + and / too) to bytes, or null when it is not base64. */
export function unb64(text: string): Uint8Array | null {
  const clean = text.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
  const out: number[] = []
  let acc = 0, bits = 0
  for (const c of clean) {
    const v = VALUE.get(c)
    if (v === undefined) return null
    acc = (acc << 6) | v
    bits += 6
    if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 0xff) }
  }
  return Uint8Array.from(out)
}

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text)
const KINDS = new Set(['trial', 'lifetime', 'monthly', 'yearly'])
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** Pulls the code out of a message, as it travels through WhatsApp or e-mail. */
function bare(text: string): string {
  const at = text.indexOf('HRI1.')
  const from = at >= 0 ? text.slice(at) : text
  const m = /^HRI1\.[A-Za-z0-9_\-\s]+\.[A-Za-z0-9_\-\s]+/.exec(from)
  return (m ? m[0] : from).split(/\s+/).join('')
}

/** Checks a code against the trusted public keys, without WebCrypto. */
export function secondRead(code: string, publicKeys: string[]): SecondResult {
  const pieces = bare(code).split('.')
  if (pieces.length !== 3 || pieces[0] !== 'HRI1') return { good: false, why: 'shape' }
  const body = unb64(pieces[1]), sig = unb64(pieces[2])
  if (!body || !sig || sig.length !== 64) return { good: false, why: 'shape' }
  const digest = sha256(utf8(`HRI1.${pieces[1]}`))
  let sealed = false
  for (const key of publicKeys) {
    const raw = unb64(key)
    if (raw && p256Verify(raw, digest, sig)) { sealed = true; break }
  }
  if (!sealed) return { good: false, why: 'seal' }
  let l: Record<string, unknown>
  try { l = JSON.parse(new TextDecoder().decode(body)) } catch { return { good: false, why: 'shape' } }
  if (!l || typeof l !== 'object' || l.v !== 1 || typeof l.id !== 'string' || !KINDS.has(String(l.kind))) return { good: false, why: 'shape' }
  const until = typeof l.until === 'string' && DAY.test(l.until) ? l.until : null
  if ((l.kind === 'lifetime') !== (until === null)) return { good: false, why: 'shape' }
  const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d)
  return {
    good: true,
    licence: {
      id: l.id, kind: l.kind as SecondLicence['kind'], until,
      grace: num(l.grace, 7, 0, 60), tills: num(l.tills, 1, 1, 50),
      modules: Array.isArray(l.modules) ? l.modules.map(String) : [],
      device: typeof l.device === 'string' && l.device ? l.device : null,
    },
  }
}

/** The computer codes compared the way people type them: letters and digits only. */
export const sameDevice = (a: string, b: string): boolean =>
  a.toUpperCase().replace(/[^A-Z0-9]/g, '') === b.toUpperCase().replace(/[^A-Z0-9]/g, '')

/**
 * Is this licence's paid time (and grace) over, judged a day late on purpose so that a shop is never
 * stopped early by a difference of time zone? Lifetime licences never are.
 */
export function overByDates(l: SecondLicence, now: number): boolean {
  if (!l.until) return false
  const [y, m, d] = l.until.split('-').map(Number)
  const grace = l.kind === 'trial' ? 0 : l.grace
  const end = Date.UTC(y, m - 1, d + 1 + grace + 1)
  return now > end
}
