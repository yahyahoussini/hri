// A passphrase never reaches the database as typed: it is mixed with a salt and
// run through many rounds of PBKDF2 here, and only the result is compared.
import { testConfig } from './store'

/** Slow on purpose. Tests ask for fewer rounds. */
export const passIterations = (): number => testConfig().iterations ?? 210_000
export const MIN_PASSPHRASE = 10

const hex = (bytes: Uint8Array): string => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
const unhex = (text: string): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(new ArrayBuffer(text.length / 2))
  for (let i = 0; i < out.length; i++) out[i] = parseInt(text.slice(i * 2, i * 2 + 2), 16)
  return out
}

export function newSalt(): string {
  return hex(globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16))))
}

export async function passHash(passphrase: string, salt: string, iterations: number): Promise<string> {
  const subtle = globalThis.crypto.subtle
  const base = await subtle.importKey('raw', new TextEncoder().encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveBits'])
  const bits = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unhex(salt), iterations }, base, 256)
  return hex(new Uint8Array(bits))
}

/** What the database needs to keep for a new passphrase. */
export async function newSecret(passphrase: string): Promise<{ salt: string; iterations: number; hash: string }> {
  const salt = newSalt()
  const iterations = passIterations()
  return { salt, iterations, hash: await passHash(passphrase, salt, iterations) }
}
