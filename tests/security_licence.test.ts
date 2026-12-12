// Security review: can a shop give itself a licence without the seller's private key?
//
// What CAN be enforced: a code is only taken when it carries the seller's signature, is for this
// computer, is not older than the code in use and is not over; the app's own role cannot reach the
// functions that write a licence; the clock cannot be turned back more than a day; an older list of
// stopped licences cannot be replayed.
//
// What CANNOT be enforced on a computer the shop controls: the database, the browser's storage and
// the program's code are all in the shopkeeper's hands. With the developer tools they can run SQL as
// the database's owner, change the computer code the program remembers, or wipe the storage for a
// fresh trial. Signatures only make honest use the easy path; the tests marked FAULT below are the
// cheap checks that would raise the bar from "edit one value" to "change the program".
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { CONFIG_FILE, loadConfig, readConfig } from '../src/lib/config'
import { addPeriod, generateKeyPair, signLicence, today, toB64u, type Licence } from '../src/lib/licence'
import { DEMO_PRIVATE_JWK, DEMO_PUBLIC_KEY } from '../src/lib/licenceDemoKey'
import { openLocalShop, type LocalShop } from '../src/lib/local/shop'
import { memoryVault, remember } from '../src/lib/local/vault'
import { licenceKeys } from '../vite.config'
import { callFn } from '../src/lib/pgrpc'
import { freshDb, makeShop, sql } from './helpers'

const DAY = 86_400_000
const day = (offset: number) => today(new Date(Date.now() + offset * DAY))

let seller: { publicKey: string; privateJwk: JsonWebKey }
let shop: LocalShop
let owner = ''

const licence = (over: Partial<Licence> = {}): Licence => ({
  v: 1, id: 'L-000042', client: 'Épicerie Al Baraka', kind: 'monthly', issued: day(0), until: addPeriod(day(0), 'monthly'),
  grace: 7, tills: 1, modules: ['credit'], device: null, service_until: null, ...over,
})
const signed = (over: Partial<Licence> = {}, jwk: JsonWebKey = seller.privateJwk) => signLicence(licence(over), jwk)

beforeAll(async () => {
  seller = await generateKeyPair()
  remember('hri.clock', null)
  shop = await openLocalShop(readConfig({ mode: 'local', storage: 'memory', licencePublicKeys: [seller.publicKey] }))
  owner = (await shop.createShop({ name: 'Épicerie Al Baraka', city: 'Salé', phone: '', owner: 'Hassan', pin: '1234' })).user_id
})
afterAll(async () => { await shop.close() })

describe('only a code signed by the seller is taken', () => {
  it('refuses text that is not a code, a code signed by another key, and the demo key once the seller has a key', async () => {
    expect(await shop.applyCode('HRI1.e30.AAAA')).toMatchObject({ ok: false, problem: 'signature' })
    expect(await shop.applyCode('bonjour')).toMatchObject({ ok: false, problem: 'format' })
    const mine = await generateKeyPair()
    expect(await shop.applyCode(await signed({ kind: 'lifetime', until: null }, mine.privateJwk))).toMatchObject({ ok: false, problem: 'signature' })
    expect(await shop.applyCode(await signed({ kind: 'lifetime', until: null }, DEMO_PRIVATE_JWK))).toMatchObject({ ok: false, problem: 'signature' })
    expect(shop.summary?.shop?.licence_kind).not.toBe('lifetime')
  })

  it('refuses a good code whose content was changed after signing', async () => {
    const code = await signed()
    const [p, body, sig] = code.split('.')
    const changed = { ...JSON.parse(Buffer.from(body, 'base64url').toString()), kind: 'lifetime', until: null, modules: ['credit', 'stock', 'staff'] }
    const forged = `${p}.${toB64u(new TextEncoder().encode(JSON.stringify(changed)))}.${sig}`
    expect(await shop.applyCode(forged)).toMatchObject({ ok: false, problem: 'signature' })
  })

  it('refuses a code made for another computer, and one whose days are over', async () => {
    expect(await shop.applyCode(await signed({ device: 'ZZZZ-ZZZZ' }))).toMatchObject({ ok: false, problem: 'device' })
    expect(await shop.applyCode(await signed({ issued: day(-90), until: day(-60) }))).toMatchObject({ ok: false, problem: 'expired' })
  })

  it('takes a good code, then refuses an older one played again', async () => {
    expect(await shop.applyCode(await signed({ device: shop.device }))).toMatchObject({ ok: true })
    expect(shop.summary?.shop?.state).toBe('ok')
    expect(await shop.applyCode(await signed({ issued: day(-10), until: day(20), modules: ['credit', 'stock', 'staff'] }))).toMatchObject({ ok: false, problem: 'older' })
  })
})

describe('no door for the app role', () => {
  it('keeps hri.apply_licence and the program’s own licence functions out of reach of the screens’ role', async () => {
    const org = shop.org!
    const asApp = (text: string, params: unknown[] = []) => shop.db.transaction(async (tx) => {
      await tx.exec('set local role authenticated')
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: owner })])
      await tx.query(text, params)
    })
    await expect(asApp(`select hri.apply_licence($1, '{"kind":"lifetime"}'::jsonb)`, [org])).rejects.toThrow(/permission denied/)
    await expect(asApp(`select hri_local.apply_licence($1, 'x', '{"kind":"lifetime"}'::jsonb)`, [org])).rejects.toThrow(/permission denied/)
    await expect(asApp(`select hri_local.set_stopped($1, false, 999)`, [org])).rejects.toThrow(/permission denied/)
    await expect(asApp(`update hri.organizations set licence_kind = 'lifetime'`)).rejects.toThrow(/permission denied/)
    await expect(asApp(`insert into hri.org_modules (org_id, module, enabled) values ($1, 'staff', true)`, [org])).rejects.toThrow(/permission denied/)
  })

  it('changes neither the dates, the parts nor the till count through any settings call', async () => {
    const before = (await sql(shop.db, 'select licence_kind, licence_until, max_registers, status, trial_ends_at from hri.organizations'))[0]
    const parts = await sql(shop.db, 'select module, enabled from hri.org_modules order by module')
    await shop.rpc('update_org_settings', { p_org: shop.org, p_settings: { name: 'Al Baraka', licence_kind: 'lifetime', licence_until: '2099-01-01', max_registers: 50, status: 'active', modules: ['staff'] } })
    await shop.rpc('set_role_permission', { p_org: shop.org, p_role: 'gerant', p_permission: 'staff.manage', p_allowed: true })
    expect((await sql(shop.db, 'select licence_kind, licence_until, max_registers, status, trial_ends_at from hri.organizations'))[0]).toEqual(before)
    expect(await sql(shop.db, 'select module, enabled from hri.org_modules order by module')).toEqual(parts)
    // a part the licence does not include stays off, whatever the role switches say
    await expect(shop.rpc('list_staff', { p_org: shop.org })).rejects.toMatchObject({ code: 'module_off' })
  })

  it('refuses a cloud shop member trying to write a licence through any public function (catalogue check)', async () => {
    const db: PGlite = await freshDb()
    const s = await makeShop(db)
    const bad = await sql<{ n: string }>(db, `select p.proname as n from pg_proc p join pg_namespace x on x.oid = p.pronamespace
       where x.nspname = 'public' and p.prosrc ~ 'apply_licence|org_modules\\s*\\(|licence_until\\s*='`)
    expect(bad).toEqual([])
    await expect(callFn(db, s.ownerId, 'apply_licence', { p_org: s.org, p_licence: { kind: 'lifetime' } })).rejects.toThrow(/does not exist|permission denied/)
  })
})

describe('the clock', () => {
  it('stops all writing when the clock is put back more than a day', async () => {
    shop.now = () => Date.now() - 3 * DAY
    try {
      await shop.checkClock()
      expect(shop.hold).toBe('clock')
      await expect(shop.rpc('upsert_product', { p_org: shop.org, p_product: { name: 'Avec une fausse date', price_detail: 10 } })).rejects.toMatchObject({ code: 'clock_back' })
    } finally {
      shop.now = () => Date.now()
      await shop.checkClock()
    }
    expect(shop.hold).toBeNull()
  })
})

describe('what the shop computer can still change (FAULTS)', () => {
  // FAULT (high): the shop program trusts the PUBLIC demonstration key, whose private half is printed
  // in src/lib/licenceDemoKey.ts, whenever hri-config.json names no key: the file is missing (404),
  // broken, or the browser is offline and remembers nothing. A shopkeeper who blocks the file (or empties
  // localStorage "hri.config" and goes offline) can sign a lifetime licence with every part on.
  // Fix: in a build for clients, never fall back to the demo key (build flag); keep the seller's key in
  // the build itself, or at least never accept a later config with fewer keys than one seen before.
  it('does not trust the public demonstration key when the settings file is missing', async () => {
    const missing = (async () => new Response('not found', { status: 404 })) as unknown as typeof fetch
    const c = await loadConfig(missing)
    expect(c.licencePublicKeys).not.toContain(DEMO_PUBLIC_KEY)
  })

  // FAULT (high, same root): offline, the trusted keys come from localStorage "hri.config", which anyone
  // at the computer can edit. Put your own key there, go offline, sign your own lifetime code.
  it('does not take trusted keys from the browser storage the shopkeeper can edit', async () => {
    const attacker = await generateKeyPair()
    const g = globalThis as { localStorage?: unknown }
    const had = g.localStorage
    g.localStorage = { getItem: (k: string) => (k === 'hri.config' ? JSON.stringify({ mode: 'local', licencePublicKeys: [attacker.publicKey] }) : null), setItem() {}, removeItem() {} }
    try {
      const offline = (async () => { throw new TypeError('offline') }) as unknown as typeof fetch
      const c = await loadConfig(offline)
      expect(c.licencePublicKeys).not.toContain(attacker.publicKey)
    } finally {
      g.localStorage = had
    }
    expect(CONFIG_FILE).toBe('hri-config.json')
  })

  // FAULT (medium): at start the program checks that the SAVED code is the seller's, but not that the
  // shop's dates and parts are the ones that code gives. One SQL line from the developer tools, or a
  // backup file edited and restored by the owner, turns a monthly licence into a lifetime one with every
  // part on, and nothing notices. hri_local.apply_licence likewise stores p_licence without checking it
  // is the content of p_code. Fix: at start (adopt) and after a restore, re-apply the licence decoded
  // from the saved, verified code (or compare and hold on a difference).
  it('notices when the shop’s dates or parts no longer match the signed code in use', async () => {
    await sql(shop.db, `update hri.organizations set licence_kind = 'lifetime', licence_until = null, max_registers = 50`)
    await sql(shop.db, `update hri.org_modules set enabled = true`)
    await shop.adopt()
    try {
      expect(shop.hold !== null || shop.summary?.shop?.licence_kind === 'monthly').toBe(true)
    } finally {
      const saved = shop.summary!.licence!.code
      await shop.applyCode(saved)
    }
  })

  // FAULT (medium): with nobody signed in, anyone at the till who has the licence code in use (it is not a
  // secret: it is sent by WhatsApp, kept in the shop's database and readable by the program) can give the
  // owner a new PIN, and so take over the owner's rights. Fix: accept an owner-PIN reset only with a code
  // issued for that purpose (signed, for this computer, newer than the one in use, used once).
  it('does not let the code already in use reset the owner’s PIN', async () => {
    const code = shop.summary!.licence!.code
    shop.setUser(null)
    const r = await shop.applyCode(code, '9999')
    shop.setUser(owner)
    const back = await shop.signIn(owner, '9999')
    expect(r.ok && back.ok).toBe(false)
  })
})

describe('where the trusted keys come from', () => {
  let k1 = '', k2 = ''
  beforeAll(async () => { k1 = (await generateKeyPair()).publicKey; k2 = (await generateKeyPair()).publicKey })

  it('(a) keys built into the page are the only ones trusted', () => {
    const c = readConfig({ mode: 'local', licencePublicKeys: [k2], demoKey: true }, {}, { builtIn: [k1] })
    expect(c).toMatchObject({ licencePublicKeys: [k1], keySource: 'build', demoKey: false })
  })

  it('(a) the build fills the page’s key tag from HRI_LICENCE_KEYS, and refuses something that is not a key', () => {
    const html = '<head><meta name="hri-licence-keys" content="" /></head>'
    const fill = (v: string) => (licenceKeys(v) as unknown as { transformIndexHtml: (h: string) => string }).transformIndexHtml(html)
    expect(fill(`${k1}, ${k2}`)).toContain(`content="${k1},${k2}"`)
    expect(fill('')).toBe(html)
    expect(() => licenceKeys('"><script>')).toThrow()
  })

  it('(c) keys of the settings file; (d) the demonstration key only when the file asks for it, or in demo mode', () => {
    expect(readConfig({ mode: 'local', licencePublicKeys: [k1], demoKey: true })).toMatchObject({ licencePublicKeys: [k1], keySource: 'file', demoKey: false })
    expect(readConfig({ mode: 'local', demoKey: true })).toMatchObject({ licencePublicKeys: [DEMO_PUBLIC_KEY], keySource: 'demo', demoKey: true })
    expect(readConfig({ mode: 'local', demoKey: 'yes' })).toMatchObject({ licencePublicKeys: [], keySource: 'none', demoKey: false })
    expect(readConfig(null)).toMatchObject({ licencePublicKeys: [], keySource: 'none', demoKey: false })
    expect(readConfig({ mode: 'demo' })).toMatchObject({ licencePublicKeys: [DEMO_PUBLIC_KEY], demoKey: true })
    // a copy kept in the browser's storage gives neither keys nor the demonstration key
    expect(readConfig({ mode: 'local', licencePublicKeys: [k1], demoKey: true, seller: { name: 'Vendeur' } }, {}, { trusted: false }))
      .toMatchObject({ licencePublicKeys: [], keySource: 'none', seller: { name: 'Vendeur' } })
  })

  it('takes no keys from a broken or blocked settings file', async () => {
    const broken = (async () => new Response('{"mode": "local", "licencePublicKeys": [', { status: 200 })) as unknown as typeof fetch
    expect((await loadConfig(broken)).licencePublicKeys).toEqual([])
    const blocked = (async () => new Response('', { status: 403 })) as unknown as typeof fetch
    expect((await loadConfig(blocked)).licencePublicKeys).toEqual([])
  })

  it('with no key at all, no code is taken, not even one made with the demonstration key', async () => {
    remember('hri.clock', null)
    const bare = await openLocalShop(readConfig({ mode: 'local', storage: 'memory' }))
    try {
      await bare.createShop({ name: 'Épicerie Nour', city: 'Fès', phone: '', owner: 'Karim', pin: '1234' })
      expect(bare.keys).toEqual([])
      expect(bare.keySource).toBe('none')
      expect(await bare.applyCode(await signed({ kind: 'lifetime', until: null }, DEMO_PRIVATE_JWK))).toMatchObject({ ok: false, problem: 'signature' })
      expect(bare.summary?.shop?.state).toBe('trial')
    } finally { await bare.close() }
  })

  it('(b) pins the first keys a shop meets; later settings files, or none, change nothing; built-in keys still win', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hri-keys-'))
    const vault = memoryVault()
    remember('hri.clock', null)
    try {
      const first = await openLocalShop(readConfig({ mode: 'local', licencePublicKeys: [k1] }), { dataDir: dir, vault })
      expect(first.keySource).toBe('file')
      await first.createShop({ name: 'Épicerie Nour', city: 'Fès', phone: '', owner: 'Karim', pin: '1234' })
      expect(first.keySource).toBe('pinned')
      expect(first.keys).toEqual([k1])
      await first.close()

      const other = await openLocalShop(readConfig({ mode: 'local', licencePublicKeys: [k2] }), { dataDir: dir, vault })
      expect(other.keys).toEqual([k1])
      await other.close()
      const none = await openLocalShop(readConfig({ mode: 'local', demoKey: true }), { dataDir: dir, vault })
      expect(none.keys).toEqual([k1])
      expect(none.keySource).toBe('pinned')
      await none.close()
      const built = await openLocalShop(readConfig({ mode: 'local' }, {}, { builtIn: [k2] }), { dataDir: dir, vault })
      expect(built.keys).toEqual([k2])
      expect(built.keySource).toBe('build')
      await built.close()
    } finally { rmSync(dir, { recursive: true, force: true }) }
  }, 240_000)

  it('keeps its own pinned keys when a backup made with other keys is restored', async () => {
    remember('hri.clock', null)
    const theirs = await openLocalShop(readConfig({ mode: 'local', storage: 'memory', licencePublicKeys: [k2] }))
    const mine = await openLocalShop(readConfig({ mode: 'local', storage: 'memory', licencePublicKeys: [k1] }))
    try {
      await theirs.createShop({ name: 'Autre magasin', city: 'Fès', phone: '', owner: 'Karim', pin: '1234' })
      await mine.createShop({ name: 'Mon magasin', city: 'Salé', phone: '', owner: 'Hassan', pin: '1234' })
      const b = await theirs.makeBackup()
      await mine.restore(b.text, { replaceOtherShop: true })
      expect(mine.keys).toEqual([k1])
      expect((await sql<{ v: unknown }>(mine.db, `select hri_local.get('licence_keys') as v`))[0].v).toEqual([k1])
    } finally { await theirs.close(); await mine.close() }
  }, 240_000)
})

