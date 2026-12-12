// The shop's licence values (dates, parts, tills) are tied to the signed code in use, and an owner's
// PIN reset needs a code from the seller that this shop never had. See also security_licence.test.ts.
import { beforeAll, describe, expect, it } from 'vitest'
import { addPeriod, generateKeyPair, signLicence, today, type Licence } from '../src/lib/licence'
import { readConfig } from '../src/lib/config'
import { openLocalShop, type LocalShop } from '../src/lib/local/shop'
import { remember } from '../src/lib/local/vault'
import { sql } from './helpers'

const DAY = 86_400_000
const day = (offset: number) => today(new Date(Date.now() + offset * DAY))
let seller: { publicKey: string; privateJwk: JsonWebKey }
const licence = (over: Partial<Licence> = {}): Licence => ({
  v: 1, id: 'L-000042', client: 'Épicerie Nour', kind: 'monthly', issued: day(0), until: addPeriod(day(0), 'monthly'),
  grace: 7, tills: 1, modules: ['credit'], device: null, service_until: null, ...over,
})
const signed = (over: Partial<Licence> = {}, jwk: JsonWebKey = seller.privateJwk) => signLicence(licence(over), jwk)
beforeAll(async () => { seller = await generateKeyPair() })

describe('the licence values follow the signed code', { timeout: 180_000 }, () => {
  const pin = '1234'
  const fresh = async (keys: string[]) => {
    remember('hri.clock', null)
    const s = await openLocalShop(readConfig({ mode: 'local', storage: 'memory', licencePublicKeys: keys }))
    await s.createShop({ name: 'Épicerie Nour', city: 'Fès', phone: '', owner: 'Karim', pin })
    return s
  }
  const orgRow = async (s: LocalShop) => (await sql<{ licence_kind: string; licence_until: string | null; max_registers: number; trial_ends_at: string; status: string }>(s.db,
    'select licence_kind, licence_until, max_registers, trial_ends_at, status from hri.organizations'))[0]
  const offParts = async (s: LocalShop) => (await sql<{ module: string }>(s.db, 'select module from hri.org_modules where not enabled order by module')).map((r) => r.module)

  it('sets dates, parts and tills back from the code at start, and keeps a stop from the seller', async () => {
    const s = await fresh([seller.publicKey])
    try {
      expect(await s.applyCode(await signed({ device: s.device }))).toMatchObject({ ok: true })
      const off = await offParts(s)
      expect(off).toContain('staff')
      await sql(s.db, `update hri.organizations set licence_kind = 'lifetime', licence_until = null, max_registers = 50, status = 'suspended'`)
      await sql(s.db, `update hri.org_modules set enabled = true`)
      await s.adopt()
      expect(await orgRow(s)).toMatchObject({ licence_kind: 'monthly', max_registers: 1, status: 'suspended' })
      expect(await offParts(s)).toEqual(off)
      expect(s.unverified).toBe(false)
    } finally { await s.close() }
  })

  it('falls back to the trial when the saved code is not signed by a trusted key, and says so', async () => {
    const s = await fresh([seller.publicKey])
    try {
      const other = await generateKeyPair()
      const forged = await signed({ kind: 'lifetime', until: null, modules: ['credit', 'stock', 'staff'] }, other.privateJwk)
      const lic = licence({ kind: 'lifetime', until: null })
      await sql(s.db, `select hri_local.put('licence', $1::jsonb)`, [JSON.stringify({ code: forged, licence: lic, applied_at: new Date().toISOString() })])
      await sql(s.db, `update hri.organizations set licence_kind = 'lifetime', licence_id = 'L-000042', status = 'active', max_registers = 9,
                       trial_ends_at = now() + interval '5 years'`)
      await s.adopt()
      const row = await orgRow(s)
      expect(row).toMatchObject({ licence_kind: 'trial', status: 'trial', max_registers: 1 })
      expect(Date.parse(row.trial_ends_at)).toBeLessThanOrEqual(Date.now() + 91 * DAY)
      expect(s.unverified).toBe(true)
      expect(s.licenceInUse).toBeNull()
      // a real code from the seller still goes in, even though the forged one claims to be newer
      expect(await s.applyCode(await signed({ device: s.device }))).toMatchObject({ ok: true })
      expect(s.unverified).toBe(false)
    } finally { await s.close() }
  })

  it('falls back to the trial when the shop has licence values and no code', async () => {
    const s = await fresh([seller.publicKey])
    try {
      await sql(s.db, `update hri.organizations set licence_kind = 'lifetime', status = 'active', licence_id = 'L-1'`)
      await s.adopt()
      expect(await orgRow(s)).toMatchObject({ licence_kind: 'trial', status: 'trial' })
      expect(s.unverified).toBe(true)
      expect(s.summary?.shop?.state).toBe('trial')
    } finally { await s.close() }
  })

  it('does not let an edited backup carry a better licence in', async () => {
    const source = await fresh([seller.publicKey])
    let target: LocalShop | null = null
    try {
      target = await fresh([seller.publicKey])
      expect(await source.applyCode(await signed())).toMatchObject({ ok: true })
      await sql(source.db, `update hri.organizations set licence_kind = 'lifetime', licence_until = null, max_registers = 50`)
      await sql(source.db, `update hri.org_modules set enabled = true`)
      const edited = (await source.makeBackup()).text
      await source.close()
      await target.restore(edited, { replaceOtherShop: true })
      expect(await orgRow(target)).toMatchObject({ licence_kind: 'monthly', max_registers: 1 })
      expect(await offParts(target)).toContain('staff')

      // a backup whose shop trusts another key and carries a code signed with it
      const other = await generateKeyPair()
      const rogue = await fresh([other.publicKey])
      expect(await rogue.applyCode(await signed({ kind: 'lifetime', until: null, modules: ['credit', 'stock', 'staff'] }, other.privateJwk))).toMatchObject({ ok: true })
      const theirs = (await rogue.makeBackup()).text
      await rogue.close()
      await target.restore(theirs, { replaceOtherShop: true })
      expect(target.keys).toEqual([seller.publicKey])
      expect(await orgRow(target)).toMatchObject({ licence_kind: 'trial' })
      expect(target.unverified).toBe(true)
    } finally { await source.close(); await target?.close() }
  }, 240_000)
})

describe('the owner’s PIN reset needs a code this shop never had', { timeout: 180_000 }, () => {
  it('is refused by the database itself for the code in use, an older code, or a code already used once', async () => {
    remember('hri.clock', null)
    const s = await openLocalShop(readConfig({ mode: 'local', storage: 'memory', licencePublicKeys: [seller.publicKey] }))
    try {
      const { user_id: boss } = await s.createShop({ name: 'Épicerie Nour', city: 'Fès', phone: '', owner: 'Karim', pin: '1234' })
      const first = await signed({ issued: day(-2), device: s.device })
      expect(await s.applyCode(first)).toMatchObject({ ok: true })
      const inUse = s.summary!.licence!
      const reset = (code: string, l: unknown) => s.local('apply_licence', { p_org: s.org, p_code: code, p_licence: l, p_owner_pin: '5555' }, null)
      await expect(reset(inUse.code, inUse.licence)).rejects.toMatchObject({ code: 'code_not_new' })
      const older = await signed({ issued: day(-5), id: 'L-000041' })
      await expect(reset(older, licence({ issued: day(-5), id: 'L-000041' }))).rejects.toMatchObject({ code: 'code_not_new' })

      s.setUser(null)
      const fresh1 = await signed({ issued: day(-1), id: 'L-000043' })
      expect(await s.applyCode(fresh1, '5555')).toMatchObject({ ok: true })
      expect(await s.signIn(boss, '5555')).toMatchObject({ ok: true })
      // another code comes in, then the reset code is played again: refused
      expect(await s.applyCode(await signed({ issued: day(-1), id: 'L-000044' }))).toMatchObject({ ok: true })
      s.setUser(null)
      expect(await s.applyCode(fresh1, '7777')).toMatchObject({ ok: false, problem: 'in_use' })
      expect(await s.signIn(boss, '7777')).toMatchObject({ ok: false })
    } finally { await s.close() }
  })
})
