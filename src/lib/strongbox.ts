// A locked box for bytes: a passphrase turns into a key (PBKDF2, SHA-256) and
// the bytes are sealed with AES-GCM. Used for the seller's signing key in the
// back office and for backup files that leave the shop.
import { fromB64u, toB64u } from './licence'

export interface Sealed {
  /** Format marker, so a file can be recognised. */
  box: 'hri-box-1'
  iterations: number
  salt: string
  iv: string
  data: string
}

/** Slow on purpose: each wrong guess of the passphrase costs this many rounds. */
export const DEFAULT_ITERATIONS = 310_000
/** A box with fewer rounds than this, or more than MAX_ITERATIONS (a file made to hang the program), is refused. */
export const MIN_ITERATIONS = 1_000
export const MAX_ITERATIONS = 5_000_000

const roundsOk = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= MIN_ITERATIONS && (n as number) <= MAX_ITERATIONS

async function keyFrom(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const subtle = globalThis.crypto.subtle
  const base = await subtle.importKey('raw', new TextEncoder().encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey'])
  return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

/**
 * Seals bytes. `bound` (optional) is text kept in clear next to the box, such as a file's label: it is
 * tied to the box (AES-GCM additional data), so the box no longer opens once that text was changed.
 */
export async function sealBytes(bytes: Uint8Array<ArrayBuffer>, passphrase: string, iterations = DEFAULT_ITERATIONS, bound?: string): Promise<Sealed> {
  if (passphrase.length < 8) throw new Error('passphrase_too_short')
  if (!roundsOk(iterations)) throw new Error('bad_iterations')
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)))
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)))
  const key = await keyFrom(passphrase, salt, iterations)
  const data = new Uint8Array(await globalThis.crypto.subtle.encrypt(gcm(iv, bound), key, bytes))
  return { box: 'hri-box-1', iterations, salt: toB64u(salt), iv: toB64u(iv), data: toB64u(data) }
}

function gcm(iv: Uint8Array<ArrayBuffer>, bound?: string): AesGcmParams {
  return bound === undefined ? { name: 'AES-GCM', iv } : { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(bound) }
}

/**
 * Opens a box (with the same `bound` text it was sealed with, if any). A wrong passphrase, a box that was
 * touched, changed bound text or a number of rounds out of bounds throws 'wrong_passphrase'.
 */
export async function openBytes(sealed: Sealed, passphrase: string, bound?: string): Promise<Uint8Array<ArrayBuffer>> {
  if (sealed?.box !== 'hri-box-1') throw new Error('not_a_box')
  if (!roundsOk(sealed.iterations)) throw new Error('wrong_passphrase')
  try {
    const key = await keyFrom(passphrase, fromB64u(sealed.salt), sealed.iterations)
    return new Uint8Array(await globalThis.crypto.subtle.decrypt(gcm(fromB64u(sealed.iv), bound), key, fromB64u(sealed.data)))
  } catch {
    throw new Error('wrong_passphrase')
  }
}

export const sealText = (text: string, passphrase: string, iterations?: number) =>
  sealBytes(new Uint8Array(new TextEncoder().encode(text).buffer as ArrayBuffer), passphrase, iterations)
export const openText = async (sealed: Sealed, passphrase: string) => new TextDecoder().decode(await openBytes(sealed, passphrase))
