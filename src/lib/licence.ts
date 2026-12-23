// Licence codes.
//
// A licence is a small text signed by the seller's private key (ECDSA P-256,
// through the browser's own WebCrypto, so no extra library). The shop program
// only holds the PUBLIC key: it can check a code, never make one. That is what
// lets a shop be activated with no internet at all: the code is typed, pasted,
// read from a file or scanned, and checked on the spot.
//
//   code = HRI1.<payload as base64url JSON>.<signature as base64url>
//
// The same file is used by the back office (which signs) and by the shop
// program (which checks).

export type LicenceKind = 'trial' | 'lifetime' | 'monthly' | 'yearly'

/** The parts a client can buy on top of the till, which is always there. */
export const PARTS = ['credit', 'stock', 'purchases', 'charges', 'staff', 'reports', 'backup'] as const
export type Part = (typeof PARTS)[number]

export interface Licence {
  v: 1
  /** The licence's own number, as the back office files it. */
  id: string
  /** The client's name, shown in the shop's settings. */
  client: string
  kind: LicenceKind
  /** Day it was made, YYYY-MM-DD. */
  issued: string
  /** Last paid day, YYYY-MM-DD. null for a lifetime licence. */
  until: string | null
  /** Days the shop keeps working after "until" while the renewal is on its way. */
  grace: number
  /** How many tills the shop may run. */
  tills: number
  /** The parts that are on. */
  modules: Part[]
  /** The device this code was made for, or null for any device. */
  device: string | null
  /** Lifetime licences: updates and help are included until this day. */
  service_until: string | null
}

export type ReadResult =
  | { ok: true; licence: Licence; key: string }
  | { ok: false; reason: 'format' | 'signature' | 'version' }

const PREFIX = 'HRI1'
const enc = new TextEncoder()
const dec = new TextDecoder()

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle
  if (!s) throw new Error('This browser cannot check licence codes (WebCrypto is missing).')
  return s
}

export function toB64u(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromB64u(text: string): Uint8Array<ArrayBuffer> {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4))
  const out = new Uint8Array(new ArrayBuffer(s.length))
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

const ALG = { name: 'ECDSA', namedCurve: 'P-256' } as const
const SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const

/** A new signing key. The public half goes into the shop program's settings file; the private half never leaves the seller. */
export async function generateKeyPair(): Promise<{ publicKey: string; privateJwk: JsonWebKey }> {
  const pair = await subtle().generateKey(ALG, true, ['sign', 'verify'])
  const raw = new Uint8Array(await subtle().exportKey('raw', pair.publicKey))
  return { publicKey: toB64u(raw), privateJwk: await subtle().exportKey('jwk', pair.privateKey) }
}

/** The public key that belongs to a private key (to show which key signs). */
export function publicKeyOf(privateJwk: JsonWebKey): string {
  if (!privateJwk.x || !privateJwk.y) throw new Error('Not a signing key')
  const x = fromB64u(privateJwk.x), y = fromB64u(privateJwk.y)
  const raw = new Uint8Array(65)
  raw[0] = 4
  raw.set(x, 1)
  raw.set(y, 33)
  return toB64u(raw)
}

function clean(l: Licence): Licence {
  // A fixed order of fields, so the same licence always gives the same text.
  return {
    v: 1, id: String(l.id), client: String(l.client), kind: l.kind, issued: l.issued, until: l.until ?? null,
    grace: Math.max(0, Math.min(60, Math.round(l.grace ?? 7))), tills: Math.max(1, Math.min(50, Math.round(l.tills ?? 1))),
    modules: PARTS.filter((p) => (l.modules ?? []).includes(p)), device: l.device ? normalizeDevice(l.device) : null,
    service_until: l.service_until ?? null,
  }
}

export async function signLicence(licence: Licence, privateJwk: JsonWebKey): Promise<string> {
  const l = clean(licence)
  const problem = licenceShapeProblem(l)
  if (problem) throw new Error(`Licence not valid: ${problem}`)
  const key = await subtle().importKey('jwk', privateJwk, ALG, false, ['sign'])
  const body = toB64u(enc.encode(JSON.stringify(l)))
  const sig = new Uint8Array(await subtle().sign(SIGN, key, enc.encode(`${PREFIX}.${body}`)))
  return `${PREFIX}.${body}.${toB64u(sig)}`
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const KINDS: LicenceKind[] = ['trial', 'lifetime', 'monthly', 'yearly']

function licenceShapeProblem(l: Licence): string | null {
  if (l.v !== 1) return 'version'
  if (!l.id || !l.client) return 'id or client missing'
  if (!KINDS.includes(l.kind)) return 'kind'
  if (!DAY.test(l.issued)) return 'issued'
  if (l.kind === 'lifetime' ? l.until !== null : !l.until || !DAY.test(l.until)) return 'until'
  if (l.service_until !== null && !DAY.test(l.service_until)) return 'service_until'
  return null
}

/** Codes get wrapped, spaced and quoted on their way through WhatsApp and e-mail: keep only what belongs to a code. */
export function normalizeCode(text: string): string {
  const m = /HRI1\.[A-Za-z0-9_\-\s]+\.[A-Za-z0-9_\-\s]+/.exec(text)
  return (m ? m[0] : text).replace(/\s+/g, '')
}

/** Checks a code against the public keys this program trusts, and gives the licence it carries. */
export async function readLicence(code: string, publicKeys: string[]): Promise<ReadResult> {
  const parts = normalizeCode(code).split('.')
  if (parts.length !== 3 || parts[0] !== PREFIX) return { ok: false, reason: 'format' }
  let licence: Licence, sig: Uint8Array<ArrayBuffer>
  try {
    licence = JSON.parse(dec.decode(fromB64u(parts[1])))
    sig = fromB64u(parts[2])
  } catch {
    return { ok: false, reason: 'format' }
  }
  if (!licence || typeof licence !== 'object') return { ok: false, reason: 'format' }
  const signed = enc.encode(`${parts[0]}.${parts[1]}`)
  for (const pk of publicKeys) {
    try {
      const key = await subtle().importKey('raw', fromB64u(pk), ALG, false, ['verify'])
      if (await subtle().verify(SIGN, key, sig, signed)) {
        if (licence.v !== 1) return { ok: false, reason: 'version' }
        if (licenceShapeProblem(licence)) return { ok: false, reason: 'format' }
        return { ok: true, licence: clean(licence), key: pk }
      }
    } catch { /* not a usable key: try the next one */ }
  }
  return { ok: false, reason: 'signature' }
}

// ───────────────────────── The list of stopped licences ─────────────────────────
// A shop that works without internet cannot be switched off from afar. What the seller can do
// is publish a small signed list of the licences he has stopped, next to the shop program's
// files. Whenever a shop has internet it reads the list; a licence named in it is suspended,
// and one that is no longer named comes back. The list carries a serial number that only
// grows, so an older list cannot be played again to bring a stopped licence back.
export interface StatusList {
  v: 1
  /** Grows by one each time the seller publishes the list. */
  serial: number
  /** The instant it was made (ISO). */
  issued: string
  stopped: Array<{ id: string; reason: string | null }>
}

export type StatusResult =
  | { ok: true; list: StatusList; key: string }
  | { ok: false; reason: 'format' | 'signature' | 'version' }

const STATUS_PREFIX = 'HRI1S'
/** The file the shop program looks for, next to its own index.html. */
export const STATUS_FILE = 'hri-licences.txt'

export async function signStatusList(list: Omit<StatusList, 'v'>, privateJwk: JsonWebKey): Promise<string> {
  const tidy: StatusList = {
    v: 1, serial: Math.max(1, Math.round(list.serial)), issued: list.issued,
    stopped: list.stopped.map((x) => ({ id: String(x.id), reason: x.reason ? String(x.reason).slice(0, 200) : null })),
  }
  const key = await subtle().importKey('jwk', privateJwk, ALG, false, ['sign'])
  const body = toB64u(enc.encode(JSON.stringify(tidy)))
  const sig = new Uint8Array(await subtle().sign(SIGN, key, enc.encode(`${STATUS_PREFIX}.${body}`)))
  return `${STATUS_PREFIX}.${body}.${toB64u(sig)}`
}

export async function readStatusList(text: string, publicKeys: string[]): Promise<StatusResult> {
  const parts = text.replace(/\s+/g, '').split('.')
  if (parts.length !== 3 || parts[0] !== STATUS_PREFIX) return { ok: false, reason: 'format' }
  let list: StatusList, sig: Uint8Array<ArrayBuffer>
  try {
    list = JSON.parse(dec.decode(fromB64u(parts[1])))
    sig = fromB64u(parts[2])
  } catch {
    return { ok: false, reason: 'format' }
  }
  const signed = enc.encode(`${parts[0]}.${parts[1]}`)
  for (const pk of publicKeys) {
    try {
      const key = await subtle().importKey('raw', fromB64u(pk), ALG, false, ['verify'])
      if (await subtle().verify(SIGN, key, sig, signed)) {
        if (!list || list.v !== 1) return { ok: false, reason: 'version' }
        if (!Number.isInteger(list.serial) || !Array.isArray(list.stopped)) return { ok: false, reason: 'format' }
        return { ok: true, list, key: pk }
      }
    } catch { /* not a usable key: try the next one */ }
  }
  return { ok: false, reason: 'signature' }
}

/** Is this licence stopped by the list? */
export const stoppedBy = (list: StatusList, licenceId: string | null): { id: string; reason: string | null } | null =>
  (licenceId && list.stopped.find((x) => x.id === licenceId)) || null

// ───────────────────────── The device ─────────────────────────
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'   // no 0/O, 1/I: it is read out over the phone

/** A short name for this computer, made once at first start: XXXX-XXXX. */
export function newDeviceCode(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(8))
  const s = Array.from(bytes, (b) => LETTERS[b % LETTERS.length]).join('')
  return `${s.slice(0, 4)}-${s.slice(4)}`
}

export function normalizeDevice(text: string): string {
  const s = text.toUpperCase().replace(/[^A-Z0-9]/g, '')
  return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4)}` : s
}

/** Was this code made for another computer? */
export function wrongDevice(licence: Licence, device: string): boolean {
  return licence.device !== null && normalizeDevice(licence.device) !== normalizeDevice(device)
}

// ───────────────────────── Reading a licence for people ─────────────────────────
export type LicenceState = 'trial' | 'trial_ended' | 'ok' | 'grace' | 'ended' | 'suspended'

/**
 * The last day a licence covers, to show it. The shop keeps a paid period as the midnight that closes it, which
 * belongs to the day before: shown as it is, the shop would read one day more than the seller's back office.
 */
export const lastDay = (until: string | null): string | null => {
  if (!until || until.length <= 10) return until
  const end = Date.parse(until)
  return Number.isNaN(end) ? null : new Date(end - 1).toISOString()
}

/**
 * Whole days still paid after today: 0 = it ends tonight, negative = it is over.
 * Takes a day (YYYY-MM-DD, the last paid day) or the exact instant the period ends. An instant counts by
 * calendar days: a trial that ends in 14 days at this hour has 14 days left, not 13 and a bit.
 */
export function daysLeft(until: string | null, now = new Date()): number | null {
  if (!until) return null
  let lastDay: Date
  if (until.length <= 10) {
    const [y, m, d] = until.split('-').map(Number)
    lastDay = new Date(y, m - 1, d)
  } else {
    const end = Date.parse(until)
    if (Number.isNaN(end)) return null
    if (end <= now.getTime()) return Math.floor((end - now.getTime()) / 86400000)
    // An end at midnight belongs to the day before it.
    const e = new Date(end - 1)
    lastDay = new Date(e.getFullYear(), e.getMonth(), e.getDate())
  }
  const today0 = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((lastDay.getTime() - today0.getTime()) / 86400000)
}

/** The same day one or more months (or years) later; the 31st becomes the last day of a shorter month. */
export function addPeriod(from: string, kind: 'monthly' | 'yearly', count = 1): string {
  const [y, m, d] = from.split('-').map(Number)
  const months = kind === 'monthly' ? count : 12 * count
  const target = new Date(Date.UTC(y, m - 1 + months, 1))
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  target.setUTCDate(Math.min(d, last))
  return target.toISOString().slice(0, 10)
}

export const today = (now = new Date()): string =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
