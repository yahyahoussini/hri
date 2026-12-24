// Licence codes: only the seller's key can make one, any change breaks it, and
// the sealed box that keeps the key cannot be opened without its passphrase.
import { describe, expect, it } from 'vitest'
import {
  addPeriod, daysLeft, fromB64u, lastDay, generateKeyPair, newDeviceCode, normalizeCode, normalizeDevice, publicKeyOf,
  readLicence, signLicence, toB64u, wrongDevice, type Licence,
} from '../src/lib/licence'
import { DEMO_PRIVATE_JWK, DEMO_PUBLIC_KEY } from '../src/lib/licenceDemoKey'
import { openBytes, openText, sealBytes, sealText } from '../src/lib/strongbox'

const base: Licence = {
  v: 1, id: 'HRI-2026-0001', client: 'Hri Al Baraka', kind: 'yearly', issued: '2026-12-12', until: '2027-12-12',
  grace: 7, tills: 1, modules: ['credit', 'stock', 'reports'], device: 'K7Q2-9FXM', service_until: null,
}

describe('licence codes', () => {
  it('a signed code reads back as the same licence', async () => {
    const code = await signLicence(base, DEMO_PRIVATE_JWK)
    expect(code.startsWith('HRI1.')).toBe(true)
    const r = await readLicence(code, [DEMO_PUBLIC_KEY])
    expect(r).toEqual({ ok: true, licence: base, key: DEMO_PUBLIC_KEY })
  })

  it('survives WhatsApp and e-mail: line breaks, spaces and words around it', async () => {
    const code = await signLicence(base, DEMO_PRIVATE_JWK)
    const wrapped = `Bonjour, voici votre code :\n${code.slice(0, 40)}\n  ${code.slice(40, 120)} ${code.slice(120)}\n`
    expect(normalizeCode(wrapped)).toBe(code)
    expect((await readLicence(wrapped, [DEMO_PUBLIC_KEY])).ok).toBe(true)
  })

  it('any change to the text breaks the signature', async () => {
    const code = await signLicence(base, DEMO_PRIVATE_JWK)
    const [p, body, sig] = code.split('.')
    const forged = { ...base, kind: 'lifetime', until: null, modules: ['credit', 'stock', 'purchases', 'charges', 'staff', 'reports', 'backup'] }
    const forgedBody = toB64u(new TextEncoder().encode(JSON.stringify(forged)))
    expect(await readLicence(`${p}.${forgedBody}.${sig}`, [DEMO_PUBLIC_KEY])).toEqual({ ok: false, reason: 'signature' })
    const flipped = fromB64u(sig)
    flipped[10] ^= 1
    expect(await readLicence(`${p}.${body}.${toB64u(flipped)}`, [DEMO_PUBLIC_KEY])).toEqual({ ok: false, reason: 'signature' })
  })

  it('a code signed by another key is refused', async () => {
    const other = await generateKeyPair()
    const code = await signLicence(base, other.privateJwk)
    expect(await readLicence(code, [DEMO_PUBLIC_KEY])).toEqual({ ok: false, reason: 'signature' })
    // The shop trusts only the keys it was given: with the seller's own key in place, the demo key is worth nothing.
    expect((await readLicence(code, [other.publicKey])).ok).toBe(true)
    expect((await readLicence(await signLicence(base, DEMO_PRIVATE_JWK), [other.publicKey])).ok).toBe(false)
    expect(publicKeyOf(other.privateJwk)).toBe(other.publicKey)
    expect(publicKeyOf(DEMO_PRIVATE_JWK)).toBe(DEMO_PUBLIC_KEY)
  })

  it('refuses what is not a code at all', async () => {
    for (const junk of ['', 'hello', 'HRI1.x', 'HRI1.!!!.???', 'HRI2.abc.def', `HRI1.${toB64u(new TextEncoder().encode('not json'))}.AAAA`]) {
      const r = await readLicence(junk, [DEMO_PUBLIC_KEY])
      expect(r.ok, junk).toBe(false)
    }
  })

  it('will not sign a licence that makes no sense', async () => {
    await expect(signLicence({ ...base, kind: 'lifetime' }, DEMO_PRIVATE_JWK)).rejects.toThrow('until')      // lifetime has no end date
    await expect(signLicence({ ...base, until: null }, DEMO_PRIVATE_JWK)).rejects.toThrow('until')           // a subscription needs one
    await expect(signLicence({ ...base, client: '' }, DEMO_PRIVATE_JWK)).rejects.toThrow()
    const life = await readLicence(await signLicence({ ...base, kind: 'lifetime', until: null, service_until: '2027-12-12' }, DEMO_PRIVATE_JWK), [DEMO_PUBLIC_KEY])
    expect(life.ok && life.licence.kind).toBe('lifetime')
  })

  it('keeps only known parts, in a fixed order', async () => {
    const code = await signLicence({ ...base, modules: ['reports', 'bogus' as any, 'credit'] }, DEMO_PRIVATE_JWK)
    const r = await readLicence(code, [DEMO_PUBLIC_KEY])
    expect(r.ok && r.licence.modules).toEqual(['credit', 'reports'])
  })

  it('knows its device', () => {
    const code = newDeviceCode()
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/)
    expect(normalizeDevice('k7q2 9fxm')).toBe('K7Q2-9FXM')
    expect(wrongDevice(base, 'k7q29fxm')).toBe(false)
    expect(wrongDevice(base, 'AAAA-BBBB')).toBe(true)
    expect(wrongDevice({ ...base, device: null }, 'AAAA-BBBB')).toBe(false)
  })

  it('counts days and periods the way a shopkeeper would', () => {
    const noon = new Date(2026, 11, 12, 12, 0, 0)
    expect(daysLeft('2026-12-12', noon)).toBe(0)       // ends tonight
    expect(daysLeft('2026-12-13', noon)).toBe(1)
    expect(daysLeft('2026-12-11', noon)).toBe(-1)      // over since last night
    expect(daysLeft(null, noon)).toBeNull()
    // an exact instant counts by calendar days: a trial made now for 14 days has 14 days left
    expect(daysLeft(new Date(noon.getTime() + 14 * 86400000).toISOString(), noon)).toBe(14)
    expect(daysLeft(new Date(noon.getTime() + 14 * 86400000 - 1000).toISOString(), noon)).toBe(14)
    expect(daysLeft(new Date(2026, 11, 13, 0, 0, 0).toISOString(), noon)).toBe(0)        // ends at midnight tonight
    expect(daysLeft(new Date(2026, 11, 12, 18, 0, 0).toISOString(), noon)).toBe(0)       // ends this evening
    expect(daysLeft(new Date(2026, 11, 12, 8, 0, 0).toISOString(), noon)).toBe(-1)       // ended this morning
    expect(addPeriod('2026-12-12', 'monthly')).toBe('2027-01-12')
    expect(addPeriod('2027-01-31', 'monthly')).toBe('2027-02-28')
    expect(addPeriod('2026-12-12', 'yearly')).toBe('2027-12-12')
    expect(addPeriod('2028-02-29', 'yearly')).toBe('2029-02-28')
    expect(addPeriod('2026-12-12', 'monthly', 3)).toBe('2027-03-12')
  })

  it('show the last day paid, not the midnight after it', () => {
    const shown = new Date(lastDay(new Date(2027, 0, 24, 0, 0, 0).toISOString())!)
    expect([shown.getFullYear(), shown.getMonth(), shown.getDate()]).toEqual([2027, 0, 23])
    expect(lastDay('2027-01-23')).toBe('2027-01-23')      // a code just read says the day itself
    expect(lastDay(null)).toBeNull()
  })
})

describe('the sealed box', () => {
  it('opens with its passphrase only', async () => {
    const box = await sealText(JSON.stringify(DEMO_PRIVATE_JWK), 'une phrase longue', 1000)
    expect(box.box).toBe('hri-box-1')
    expect(JSON.stringify(box)).not.toContain(DEMO_PRIVATE_JWK.d)
    expect(JSON.parse(await openText(box, 'une phrase longue'))).toEqual(DEMO_PRIVATE_JWK)
    await expect(openText(box, 'une phrase longuE')).rejects.toThrow('wrong_passphrase')
  })

  it('notices when the sealed bytes were touched', async () => {
    const bytes = new Uint8Array(new ArrayBuffer(2000)).map((_, i) => i % 251)
    const box = await sealBytes(bytes, 'correct horse', 1000)
    expect(await openBytes(box, 'correct horse')).toEqual(bytes)
    const data = fromB64u(box.data)
    data[100] ^= 1
    await expect(openBytes({ ...box, data: toB64u(data) }, 'correct horse')).rejects.toThrow('wrong_passphrase')
    await expect(sealBytes(bytes, 'short', 1000)).rejects.toThrow('passphrase_too_short')
    await expect(openBytes({ ...box, box: 'other' } as any, 'correct horse')).rejects.toThrow('not_a_box')
  })
})
