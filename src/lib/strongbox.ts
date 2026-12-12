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

async function keyFrom(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const subtle = globalThis.crypto.subtle
  const base = await subtle.importKey('raw', new TextEncoder().encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey'])
  return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export async function sealBytes(bytes: Uint8Array<ArrayBuffer>, passphrase: string, iterations = DEFAULT_ITERATIONS): Promise<Sealed> {
  if (passphrase.length < 8) throw new Error('passphrase_too_short')
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)))
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)))
  const key = await keyFrom(passphrase, salt, iterations)
  const data = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes))
  return { box: 'hri-box-1', iterations, salt: toB64u(salt), iv: toB64u(iv), data: toB64u(data) }
}

/** Opens a box. A wrong passphrase, or a box that was touched, throws 'wrong_passphrase'. */
export async function openBytes(sealed: Sealed, passphrase: string): Promise<Uint8Array<ArrayBuffer>> {
  if (sealed?.box !== 'hri-box-1') throw new Error('not_a_box')
  const key = await keyFrom(passphrase, fromB64u(sealed.salt), sealed.iterations)
  try {
    return new Uint8Array(await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64u(sealed.iv) }, key, fromB64u(sealed.data)))
  } catch {
    throw new Error('wrong_passphrase')
  }
}

export const sealText = (text: string, passphrase: string, iterations?: number) =>
  sealBytes(new Uint8Array(new TextEncoder().encode(text).buffer as ArrayBuffer), passphrase, iterations)
export const openText = async (sealed: Sealed, passphrase: string) => new TextDecoder().decode(await openBytes(sealed, passphrase))
