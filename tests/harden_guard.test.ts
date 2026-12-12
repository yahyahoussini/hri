// The licence's independent locks (src/lib/guard/): each is tampered with in turn, and the others still hold.
import { createHash, randomBytes } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { readConfig } from '../src/lib/config'
import { addPeriod, generateKeyPair, readLicence, signLicence, today, toB64u, type Licence } from '../src/lib/licence'
import { openLocalShop, type LocalShop } from '../src/lib/local/shop'
import { remember } from '../src/lib/local/vault'
import { guardVerdict, secondVerdict, startGuards, type Guards } from '../src/lib/guard'
import { fingerprints, heal, shippedDefinitions, CRITICAL } from '../src/lib/guard/heal'
import { p256Verify } from '../src/lib/guard/p256'
import { secondRead, unb64 } from '../src/lib/guard/second'
import { sha256 } from '../src/lib/guard/sha256'
import { sql } from './helpers'

const DAY = 86_400_000
const day = (offset: number) => today(new Date(Date.now() + offset * DAY))

let seller: { publicKey: string; privateJwk: JsonWebKey }
let shop: LocalShop
let guards: Guards | null = null

const licence = (over: Partial<Licence> = {}): Licence => ({
  v: 1, id: 'L-000077', client: 'Épicerie Atlas', kind: 'monthly', issued: day(0), until: addPeriod(day(0), 'monthly'),
  grace: 7, tills: 2, modules: ['credit', 'stock'], device: null, service_until: null, ...over,
})
const forge = (code: string, change: Partial<Licence>): string => {
  const [p, body, sig] = code.split('.')
  const l = { ...JSON.parse(Buffer.from(body, 'base64url').toString()), ...change }
  return `${p}.${toB64u(new TextEncoder().encode(JSON.stringify(l)))}.${sig}`
}
const journal = async (action: string) => (await sql<{ n: number }>(shop.db, 'select count(*)::int as n from hri.audit_log where action = $1', [action]))[0].n
const values = async () => (await sql(shop.db, 'select licence_kind, licence_id, max_registers from hri.organizations'))[0]
const restart = async () => { guards?.stop(); guards = await startGuards(shop, { everyMs: 3_600_000 }) }
const fnDef = async (name: string) => (await sql<{ d: string }>(shop.db, `select pg_get_functiondef($1::regproc) as d`, [name]))[0].d

beforeAll(async () => {
  seller = await generateKeyPair()
  remember('hri.clock', null)
  shop = await openLocalShop(readConfig({ mode: 'local', storage: 'memory', licencePublicKeys: [seller.publicKey] }))
  await shop.createShop({ name: 'Épicerie Atlas', city: 'Fès', phone: '', owner: 'Rachid', pin: '1234' })
  expect(await shop.applyCode(await signLicence(licence({ device: shop.device }), seller.privateJwk))).toMatchObject({ ok: true })
  guards = await startGuards(shop, { everyMs: 3_600_000 })
})
afterEach(() => { vi.restoreAllMocks() })
afterAll(async () => { guards?.stop(); await shop.close() })

describe('the second reader stands on its own', () => {
  it('computes SHA-256 like the reference, on lengths around the block edges', () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000]) {
      const data = randomBytes(n)
      expect(Buffer.from(sha256(data)).toString('hex')).toBe(createHash('sha256').update(data).digest('hex'))
    }
  })

  it('agrees with WebCrypto on good and bad signatures', async () => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
    for (let i = 0; i < 12; i++) {
      const msg = randomBytes(40 + i)
      const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, msg))
      expect(p256Verify(raw, sha256(msg), sig)).toBe(true)
      const bad = sig.slice(); bad[i] ^= 1
      expect(p256Verify(raw, sha256(msg), bad)).toBe(false)
      expect(p256Verify(raw, sha256(Buffer.concat([msg, Buffer.from([0])])), sig)).toBe(false)
    }
    // A key that is not on the curve is no key.
    const off = raw.slice(); off[64] ^= 1
    expect(p256Verify(off, sha256(Buffer.from('x')), new Uint8Array(64))).toBe(false)
  })

  it('reads codes as the first reader does, shares no code with it, and is quick', async () => {
    const code = await signLicence(licence({ kind: 'lifetime', until: null }), seller.privateJwk)
    const t0 = performance.now()
    const r = secondRead(`Votre code :\n${code.slice(0, 40)}\n${code.slice(40)}\n`, [seller.publicKey])
    const ms = performance.now() - t0
    expect(r).toMatchObject({ good: true, licence: { id: 'L-000077', kind: 'lifetime', tills: 2 } })
    expect((await readLicence(code, [seller.publicKey])).ok).toBe(true)
    expect(secondRead(forge(code, { tills: 9 }), [seller.publicKey])).toEqual({ good: false, why: 'seal' })
    expect(secondRead(code, [(await generateKeyPair()).publicKey])).toEqual({ good: false, why: 'seal' })
    expect(secondRead('bonjour', [seller.publicKey])).toEqual({ good: false, why: 'shape' })
    expect(Buffer.from(unb64(toB64u(Uint8Array.from([1, 2, 250, 255])))!)).toEqual(Buffer.from([1, 2, 250, 255]))
    expect(ms).toBeLessThan(500)
    const { readFileSync } = await import('node:fs')
    for (const f of ['second', 'p256', 'sha256']) {
      const text = readFileSync(new URL(`../src/lib/guard/${f}.ts`, import.meta.url), 'utf8')
      expect(text).not.toMatch(/from '\.\.\/licence'|crypto\.subtle|\batob\(/)
    }
  })
})

describe('an honest shop', () => {
  it('is cleared to sell, and the selling path only reads a cached answer', async () => {
    expect(guards!.repaired).toEqual([])
    expect(guardVerdict()).toMatchObject({ ok: true, reason: 'ok', licenceId: 'L-000077' })
    const t0 = performance.now()
    for (let i = 0; i < 10_000; i++) guardVerdict()
    expect(performance.now() - t0).toBeLessThan(50)
    // The call reaches the database (which refuses it for its own reasons), never the guard.
    await expect(shop.rpc('create_sale', { p_org: shop.org, p_sale: {} })).rejects.not.toMatchObject({ code: 'guard_refused' })
  })

  it('puts nothing back and writes nothing when nothing was changed', async () => {
    const before = await journal('guard.repaired')
    const r = await heal(shop.db)
    expect(r.repaired).toEqual([])
    expect(await journal('guard.repaired')).toBe(before)
    // Every critical function the program ships is followed.
    const shipped = shippedDefinitions()
    for (const name of ['hri.require', 'hri.licence_state', 'hri_local.settle_licence', 'hri_local.apply_licence', 'hri.audit']) expect(shipped.has(name), name).toBe(true)
    expect([...shipped.keys()].every((n) => (CRITICAL as readonly string[]).includes(n))).toBe(true)
  })

  it('a trial shop with no code is cleared too', async () => {
    const other = await openLocalShop(readConfig({ mode: 'local', storage: 'memory', licencePublicKeys: [seller.publicKey] }))
    await other.createShop({ name: 'Hanout Nour', city: 'Oujda', phone: '', owner: 'Samira', pin: '1234' })
    const v = await secondVerdict(other)
    expect(v).toMatchObject({ ok: true, reason: 'trial' })
    await other.close()
  })
})

describe('each lock tampered with in turn', () => {
  it('the SQL gate changed by hand: put back at the next start, with a journal line, and the shop values still follow the code', async () => {
    const shipped = await fnDef('hri.require')
    await sql(shop.db, `create or replace function hri.licence_state(p_org uuid) returns text language sql stable as $$ select 'ok' $$`)
    await sql(shop.db, `create or replace function hri.require(p_org uuid, p_perm text default null, p_write boolean default false)
      returns hri.memberships language sql stable as $$ select * from hri.memberships where org_id = p_org limit 1 $$`)
    await sql(shop.db, `update hri.organizations set licence_kind = 'lifetime', max_registers = 50`)
    const before = await journal('guard.repaired')
    await restart()
    expect(guards!.repaired).toEqual(expect.arrayContaining(['hri.licence_state', 'hri.require']))
    expect(await fnDef('hri.require')).toBe(shipped)
    expect(await journal('guard.repaired')).toBe(before + 1)
    expect(await values()).toEqual({ licence_kind: 'monthly', licence_id: 'L-000077', max_registers: 2 })
    expect(guardVerdict()).toMatchObject({ ok: true, reason: 'ok' })
  })

  it('a second version of a gate function slipped in is taken away', async () => {
    await sql(shop.db, `create function hri.require(p_org uuid, p_perm text, p_write boolean, p_extra integer) returns hri.memberships
      language sql stable as $$ select * from hri.memberships limit 1 $$`)
    const r = await heal(shop.db)
    expect(r.repaired).toContain('hri.require')
    expect((await sql(shop.db, `select count(*)::int as n from pg_proc where proname = 'require' and pronamespace = 'hri'::regnamespace`))[0].n).toBe(1)
  })

  it('the settle at start made to do nothing: the fingerprint between starts notices, puts it back and settles again', async () => {
    await sql(shop.db, `create or replace function hri_local.settle_licence(p_org uuid, p_licence jsonb) returns jsonb language sql as $$ select '{"changed": false, "unverified": false}'::jsonb $$`)
    await sql(shop.db, `update hri.organizations set licence_kind = 'lifetime', licence_until = null, max_registers = 50`)
    await guards!.recheck('timer')
    expect(await values()).toEqual({ licence_kind: 'monthly', licence_id: 'L-000077', max_registers: 2 })
    expect(guardVerdict().ok).toBe(true)
  })

  it('self-healing and the settle both defeated: the second reading still refuses to sell', async () => {
    guards!.stop()                                             // as if the periodic checks had been taken out of the program
    await sql(shop.db, `create or replace function hri_local.settle_licence(p_org uuid, p_licence jsonb) returns jsonb language sql as $$ select '{"changed": false, "unverified": false}'::jsonb $$`)
    await sql(shop.db, `update hri.organizations set licence_kind = 'lifetime', licence_until = null, max_registers = 50`)
    await shop.verifyLicence()
    expect((await values()).licence_kind).toBe('lifetime')     // the first two locks are gone
    expect(await secondVerdict(shop)).toMatchObject({ ok: false, reason: 'mismatch' })
    await restart()                                            // the next start puts everything back
    expect(guards!.repaired).toContain('hri_local.settle_licence')
    expect(await values()).toEqual({ licence_kind: 'monthly', licence_id: 'L-000077', max_registers: 2 })
  })

  it('the first reader fooled (WebCrypto says yes to everything): a forged code goes in, but selling is refused', async () => {
    const good = await signLicence(licence({ device: shop.device, issued: day(0) }), seller.privateJwk)
    const forged = forge(good, { kind: 'lifetime', until: null, tills: 9, modules: ['credit', 'stock', 'purchases', 'charges', 'staff', 'reports', 'backup'] })
    expect(await shop.applyCode(forged)).toMatchObject({ ok: false, problem: 'signature' })
    vi.spyOn(crypto.subtle, 'verify').mockResolvedValue(true)
    expect(await shop.applyCode(forged)).toMatchObject({ ok: true })
    expect((await values()).licence_kind).toBe('lifetime')
    const refusedBefore = await journal('guard.refused')
    await guards!.recheck('timer')
    expect(guardVerdict()).toMatchObject({ ok: false, reason: 'forged' })
    await expect(shop.rpc('create_sale', { p_org: shop.org, p_sale: {} })).rejects.toMatchObject({ code: 'guard_refused' })
    expect(await journal('guard.refused')).toBe(refusedBefore + 1)
    expect(await journal('guard.mismatch')).toBeGreaterThan(0)
    // Once the first reader is honest again, the forged code gives nothing more than the trial.
    vi.restoreAllMocks()
    await guards!.recheck('timer')
    expect((await values()).licence_kind).toBe('trial')
    expect(guardVerdict()).toMatchObject({ ok: true, reason: 'trial' })
    // The seller's good code brings the licence back.
    expect(await shop.applyCode(await signLicence(licence({ device: shop.device, issued: day(1) }), seller.privateJwk))).toMatchObject({ ok: true })
    await guards!.recheck('code')
    expect(guardVerdict()).toMatchObject({ ok: true, reason: 'ok' })
  })

  it('the second reader and the selling check taken out: the first reader, the settle and the SQL gate still hold', async () => {
    guards!.stop()
    const good = await signLicence(licence({ device: shop.device, issued: day(2) }), seller.privateJwk)
    expect(await shop.applyCode(forge(good, { kind: 'lifetime', until: null }))).toMatchObject({ ok: false, problem: 'signature' })
    await sql(shop.db, `update hri.organizations set licence_kind = 'lifetime', licence_until = null, max_registers = 50`)
    await shop.verifyLicence()
    expect(await values()).toEqual({ licence_kind: 'monthly', licence_id: 'L-000077', max_registers: 2 })
    // A licence whose time is over: the database refuses writes by itself.
    await sql(shop.db, `update hri.organizations set licence_until = now() - interval '30 days'`)
    await expect(shop.rpc('upsert_product', { p_org: shop.org, p_product: { name: 'Thé vert 200 g', price_detail: 12 } })).rejects.toMatchObject({ code: 'licence_ended' })
    await shop.verifyLicence()
    await restart()
  })

  it('opening a till day runs every check first', async () => {
    const before = guardVerdict().at
    await new Promise((r) => setTimeout(r, 5))
    await shop.rpc('open_cash_session', { p_org: shop.org, p_register: '00000000-0000-0000-0000-000000000000', p_opening_float: 0 }).catch(() => { /* no such till: only the check matters */ })
    expect(guardVerdict().at).toBeGreaterThan(before)
  })

  it('the fingerprint of the critical functions is cheap to take', async () => {
    const names = [...shippedDefinitions().keys()]
    const t0 = performance.now()
    await fingerprints(shop.db, names)
    expect(performance.now() - t0).toBeLessThan(1000)
  })
})
