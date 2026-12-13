// The secret a shop's devices share, and the sealed letters they send each other through the seller's server.
//
// Pairing. The main till shows a code of ten digits (said aloud like a phone number). Its first four digits
// only say which pairing it is (the server sees them); the last six never leave the two devices. The two
// devices run SPAKE2 (a password-authenticated key exchange) with those six digits, over the classic
// 2048-bit group of RFC 3526: each sends one number through the server, and both end with the same 256-bit
// key. What the server holds, and why it cannot read the letters:
//   - it relays the two numbers, which, without one side's own random exponent, give nothing of the key
//     (Diffie-Hellman), and nothing of the six digits either: trying all million codes against them is no use;
//   - a server that lies (sends its own number instead) gets one guess of the six digits per pairing, and the
//     pairing then fails on the main till, which shows it; each code is good for one try only.
// The key is kept by each device in its own store, outside the database and outside every backup.
//
// Letters. Each letter is JSON, squeezed when the browser can, and sealed with AES-GCM under the pair's key.
// The sealed text is bound to the device it belongs to and to its direction (main → device or device → main),
// so a letter cannot be replayed to another device or bounced back to its sender.
import { fromB64u, toB64u } from './licence'

// ───────── The group (RFC 3526, 2048-bit MODP: a safe prime, generator 2) ─────────
const P = BigInt('0x'
  + 'FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD129024E088A67CC74020BBEA63B139B22514A08798E3404DD'
  + 'EF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7ED'
  + 'EE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3DC2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F'
  + '83655D23DCA3AD961C62F356208552BB9ED529077096966D670C354E4ABC9804F1746C08CA18217C32905E462E36CE3B'
  + 'E39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9DE2BCBF6955817183995497CEA956AE515D2261898FA0510'
  + '15728E5A8AACAA68FFFFFFFFFFFFFFFF')
/** The order of the subgroup of squares, where every number of the exchange lives (P = 2Q + 1). */
const Q = (P - 1n) / 2n
const G = 2n
const BYTES = 256

export function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let r = 1n, b = ((base % mod) + mod) % mod, e = exp
  while (e > 0n) {
    if (e & 1n) r = (r * b) % mod
    b = (b * b) % mod
    e >>= 1n
  }
  return r
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
const toBig = (b: Uint8Array): bigint => BigInt(`0x${hex(b) || '0'}`)
function toBytes(n: bigint, len = BYTES): Uint8Array<ArrayBuffer> {
  const h = n.toString(16).padStart(len * 2, '0')
  const out = new Uint8Array(new ArrayBuffer(len))
  for (let i = 0; i < len; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16)
  return out
}
const utf8 = (s: string) => new Uint8Array(new TextEncoder().encode(s).buffer as ArrayBuffer)
const subtle = () => globalThis.crypto.subtle

async function sha256(...parts: Uint8Array[]): Promise<Uint8Array<ArrayBuffer>> {
  const all = new Uint8Array(new ArrayBuffer(parts.reduce((n, p) => n + p.length, 0)))
  let at = 0
  for (const p of parts) { all.set(p, at); at += p.length }
  return new Uint8Array(await subtle().digest('SHA-256', all))
}

/** A square nobody knows the logarithm of: a hash of a fixed text, spread over 2048 bits, squared. */
async function fixedPoint(label: string): Promise<bigint> {
  const parts: Uint8Array[] = []
  for (let i = 0; i < 9; i++) parts.push(await sha256(utf8(`HRI SPAKE2 ${label} ${i}`)))
  const n = toBig(new Uint8Array(parts.flatMap((p) => [...p]))) % P
  return modPow(n, 2n, P)
}
let points: Promise<{ M: bigint; N: bigint }> | null = null
const MN = () => points ??= Promise.all([fixedPoint('M'), fixedPoint('N')]).then(([M, N]) => ({ M, N }))

function randomBelow(bits: number): bigint {
  const b = globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(bits / 8)))
  return toBig(b)
}

/** True for a number of the exchange: inside the group, not 1, a square. */
function inGroup(n: bigint): boolean {
  return n > 1n && n < P - 1n && modPow(n, Q, P) === 1n
}

/** The six digits as an exponent. */
async function passwordOf(secret: string): Promise<bigint> {
  return toBig(await sha256(utf8(`hri-pair-1|${secret}`))) % Q
}

// ───────── The code ─────────
export const SLOT_DIGITS = 4
export const SECRET_DIGITS = 6

/** Six random digits, each equally likely. */
export function newSecret(): string {
  let out = ''
  while (out.length < SECRET_DIGITS) {
    const b = globalThis.crypto.getRandomValues(new Uint8Array(16))
    for (const x of b) if (x < 250 && out.length < SECRET_DIGITS) out += String(x % 10)
  }
  return out
}

/** The code as shown and said aloud: five pairs of digits, "48 21 73 01 55". */
export function showCode(slot: string, secret: string): string {
  return `${slot}${secret}`.replace(/(\d\d)(?=\d)/g, '$1 ')
}

/** Reads a typed code (spaces, dashes and dots allowed; Arabic-Indic digits too). Null when it is not ten digits. */
export function readCode(text: string): { slot: string; secret: string } | null {
  const digits = (text ?? '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\s.\-_·]/g, '')
  if (!new RegExp(`^\\d{${SLOT_DIGITS + SECRET_DIGITS}}$`).test(digits)) return null
  return { slot: digits.slice(0, SLOT_DIGITS), secret: digits.slice(SLOT_DIGITS) }
}

// ───────── The exchange ─────────
export interface Half {
  /** The number sent through the server, as hex. */
  msg: string
  /** Kept on this device until the other number arrives. Never sent. */
  own: { x: string; w: string; side: 'main' | 'device' }
}

/** One side's number: the main till uses M, the device N. */
export async function startExchange(secret: string, side: 'main' | 'device'): Promise<Half> {
  const { M, N } = await MN()
  const w = await passwordOf(secret)
  const x = randomBelow(320) % Q
  const X = (modPow(G, x, P) * modPow(side === 'main' ? M : N, w, P)) % P
  return { msg: hex(toBytes(X)), own: { x: x.toString(16), w: w.toString(16), side } }
}

const HEX_MSG = /^[0-9a-f]{512}$/

/**
 * The shared key, from this side's half and the other side's number. `slot` binds the key to this pairing.
 * Throws 'pair_bad_message' for a number that is not one of the group. A wrong code on either side gives a
 * different key on each side: nothing fails here, the first sealed letter does not open.
 */
export async function finishExchange(half: Half, other: string, slot: string): Promise<CryptoKey> {
  if (!HEX_MSG.test(other)) throw new Error('pair_bad_message')
  const { M, N } = await MN()
  const Y = BigInt(`0x${other}`)
  if (!inGroup(Y)) throw new Error('pair_bad_message')
  const x = BigInt(`0x${half.own.x}`), w = BigInt(`0x${half.own.w}`)
  const theirs = half.own.side === 'main' ? N : M
  // (Y / theirs^w)^x
  const unmasked = (Y * modPow(modPow(theirs, w, P), P - 2n, P)) % P
  const K = modPow(unmasked, x, P)
  const [mainMsg, deviceMsg] = half.own.side === 'main' ? [half.msg, other] : [other, half.msg]
  const ikm = await sha256(utf8(`hri-pair-1|${slot}|`), toBytes(BigInt(`0x${mainMsg}`)), toBytes(BigInt(`0x${deviceMsg}`)), toBytes(K), toBytes(w, 32))
  return importKey(ikm)
}

/** The 32 raw bytes of a key, as kept by a device. */
export async function exportKey(key: CryptoKey): Promise<string> {
  return toB64u(new Uint8Array(await subtle().exportKey('raw', key)))
}

export function importKey(raw: Uint8Array<ArrayBuffer> | string): Promise<CryptoKey> {
  const bytes = typeof raw === 'string' ? fromB64u(raw) : raw
  if (bytes.length !== 32) throw new Error('pair_bad_key')
  return subtle().importKey('raw', bytes, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
}

// ───────── Letters ─────────
/** Which way a letter travels, bound into its seal. */
export type Way = 'down' | 'up' | 'pair'

const canSqueeze = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function'

async function through(bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream))
  return new Uint8Array(await out.arrayBuffer())
}

/** The text a letter travels as: "z1." (squeezed) or "p1.", then the iv and the sealed bytes. Nothing in it is readable. */
export async function seal(key: CryptoKey, value: unknown, device: string, way: Way): Promise<string> {
  let bytes = utf8(JSON.stringify(value))
  const squeeze = canSqueeze() && bytes.length > 512
  if (squeeze) bytes = await through(bytes, new CompressionStream('gzip'))
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)))
  const data = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: utf8(`hri-mesh-1|${device}|${way}`) }, key, bytes))
  return `${squeeze ? 'z1' : 'p1'}.${toB64u(iv)}.${toB64u(data)}`
}

/** Opens a letter. Throws 'pair_unreadable' when it was sealed with another key, for another device or way, or touched. */
export async function unseal<T = unknown>(key: CryptoKey, text: string, device: string, way: Way): Promise<T> {
  const m = /^(z1|p1)\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]+)$/.exec(typeof text === 'string' ? text : '')
  if (!m) throw new Error('pair_unreadable')
  let bytes: Uint8Array<ArrayBuffer>
  try {
    bytes = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: fromB64u(m[2]), additionalData: utf8(`hri-mesh-1|${device}|${way}`) }, key, fromB64u(m[3])))
  } catch { throw new Error('pair_unreadable') }
  if (m[1] === 'z1') {
    if (!canSqueeze()) throw new Error('pair_unreadable')
    bytes = await through(bytes, new DecompressionStream('gzip'))
  }
  try { return JSON.parse(new TextDecoder().decode(bytes)) as T } catch { throw new Error('pair_unreadable') }
}

/** A new secret for a device's mailbox: 64 hex characters, of which the server keeps only the SHA-256. */
export function newToken(): string {
  return hex(globalThis.crypto.getRandomValues(new Uint8Array(32)))
}

/** For tests: the group's numbers. */
export const GROUP = { P, Q, G }
