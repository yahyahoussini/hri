// The seller's signing key. The private half exists in two places only: inside its
// passphrase box in the database, and — for a few minutes after the passphrase was
// typed — in this page's memory. It is never written anywhere in the clear.
import { HriError } from '../../../src/lib/api'
import { generateKeyPair, publicKeyOf } from '../../../src/lib/licence'
import { DEMO_PRIVATE_JWK, DEMO_PUBLIC_KEY } from '../../../src/lib/licenceDemoKey'
import { openText, sealText, type Sealed } from '../../../src/lib/strongbox'
import { testConfig } from './store'

export const UNLOCK_MINUTES = 5
export const KEY_FILE_FORMAT = 'hri-signing-key-1'
export const KEY_FILE_NAME = 'hri-cle-de-signature.json'

let open: { publicKey: string; jwk: JsonWebKey; until: number } | null = null

/** The private key, if its passphrase was typed in the last few minutes. */
export function unlockedKey(publicKey: string): JsonWebKey | null {
  if (publicKey === DEMO_PUBLIC_KEY) return DEMO_PRIVATE_JWK
  if (open && open.publicKey === publicKey && open.until > Date.now()) return open.jwk
  open = null
  return null
}

export function forgetKey(): void { open = null }

/** Opens the box. A wrong passphrase is refused with bo_wrong_signing_passphrase. */
export async function unlockKey(sealed: Sealed, passphrase: string, publicKey: string): Promise<JsonWebKey> {
  let jwk: JsonWebKey
  try {
    jwk = JSON.parse(await openText(sealed, passphrase))
  } catch {
    throw new HriError('bo_wrong_signing_passphrase')
  }
  if (publicKeyOf(jwk) !== publicKey) throw new HriError('bo_key_file_wrong')
  open = { publicKey, jwk, until: Date.now() + UNLOCK_MINUTES * 60_000 }
  return jwk
}

/** A brand-new key, its private half already inside a box. */
export async function makeKey(passphrase: string): Promise<{ publicKey: string; sealed: Sealed }> {
  const pair = await generateKeyPair()
  const sealed = await sealText(JSON.stringify(pair.privateJwk), passphrase, testConfig().iterations)
  open = { publicKey: pair.publicKey, jwk: pair.privateJwk, until: Date.now() + UNLOCK_MINUTES * 60_000 }
  return { publicKey: pair.publicKey, sealed }
}

/** The sealed copy to keep in a safe place: it opens only with the signing passphrase. */
export function keyFileText(publicKey: string, sealed: Sealed): string {
  return JSON.stringify({ format: KEY_FILE_FORMAT, public_key: publicKey, saved_at: new Date().toISOString(), box: sealed }, null, 2)
}

/** Reads a sealed copy and checks, with the passphrase, that it really holds the key it says. */
export async function readKeyFile(text: string, passphrase: string): Promise<{ publicKey: string; sealed: Sealed }> {
  let file: any
  try { file = JSON.parse(text) } catch { throw new HriError('bo_key_file_wrong') }
  if (!file || file.format !== KEY_FILE_FORMAT || typeof file.public_key !== 'string' || file.box?.box !== 'hri-box-1') {
    throw new HriError('bo_key_file_wrong')
  }
  await unlockKey(file.box as Sealed, passphrase, file.public_key)
  return { publicKey: file.public_key, sealed: file.box as Sealed }
}

/** The settings file the shop program reads next to its index.html. */
export function shopConfigText(publicKeys: string[], trialDays: number, seller: { name: string | null; phone: string | null; whatsapp: string | null; email: string | null }): string {
  return JSON.stringify({
    mode: 'local',
    licencePublicKeys: publicKeys,
    trialDays,
    seller: { name: seller.name ?? '', phone: seller.phone ?? '', whatsapp: seller.whatsapp ?? '', email: seller.email ?? '' },
  }, null, 2)
}

/**
 * The line for the shop program's index.html: it names the public keys the shop trusts. The shop reads it
 * before hri-config.json, and it is inside the program's own page, so a stray or changed config file next to
 * it cannot swap the keys. Keys are base64url (letters, digits, - and _): nothing in them needs escaping.
 */
export function keysMetaLine(publicKeys: string[]): string {
  const keys = publicKeys.filter((k) => /^[A-Za-z0-9_-]+$/.test(k))
  return `<meta name="hri-licence-keys" content="${keys.join(',')}">`
}
