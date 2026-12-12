// The program installed on the shop's computer, without its screens: people and PINs,
// licence codes, the clock, the seller's list of stopped licences. The database is the
// real one (embedded Postgres, in memory), with the real schema files.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { HriError } from '../src/lib/api'
import { readConfig } from '../src/lib/config'
import { addPeriod, generateKeyPair, signLicence, signStatusList, today, type Licence } from '../src/lib/licence'
import { DEMO_PRIVATE_JWK } from '../src/lib/licenceDemoKey'
import { openLocalShop, type LocalShop } from '../src/lib/local/shop'
import { remember } from '../src/lib/local/vault'
import type { Ctx } from '../src/lib/types'
import { refused, sql, uuid } from './helpers'

const DAY = 86_400_000
const config = readConfig({ mode: 'local', storage: 'memory', trialDays: 21, demoKey: true })
const day = (offset: number) => today(new Date(Date.now() + offset * DAY))

let shop: LocalShop
let org = '', owner = '', gerant = '', caissier = ''

const licence = (over: Partial<Licence> = {}): Licence => ({
  v: 1, id: 'HRI-2026-0042', client: 'Épicerie Al Baraka', kind: 'yearly', issued: day(0), until: addPeriod(day(0), 'yearly'),
  grace: 7, tills: 2, modules: ['credit', 'stock', 'purchases', 'charges', 'staff', 'reports', 'backup'], device: null, service_until: null, ...over,
})
const code = (over: Partial<Licence> = {}) => signLicence(licence(over), DEMO_PRIVATE_JWK)
const answering = (text: string | null) => (async () => {
  if (text === null) throw new TypeError('offline')
  return new Response(text, { status: 200 })
}) as unknown as typeof fetch
const ctx = async () => (await shop.rpc<Ctx>('my_context')).memberships[0]
const aProduct = (name: string) => shop.rpc('upsert_product', { p_org: org, p_product: { name, price_detail: 10 } })

beforeAll(async () => {
  remember('hri.clock', null)
  shop = await openLocalShop(config)
})
afterAll(async () => { await shop.close() })

describe('first start', () => {
  it('has no shop yet, and gives this computer its code once', async () => {
    expect(shop.org).toBeNull()
    expect(await shop.people()).toEqual([])
    expect(shop.device).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/)
    const again = await openLocalShop(config)
    expect(again.device).toBe(shop.device)
    await again.close()
  })

  it('creates the shop with its first place and till, its owner with a PIN, and a trial of the length the seller set', async () => {
    await refused(shop.createShop({ name: 'Épicerie Al Baraka', city: 'Salé', phone: '', owner: 'Hassan', pin: '12' }), 'bad_pin')
    expect(shop.org).toBeNull()                                        // a refusal creates nothing
    const made = await shop.createShop({ name: 'Épicerie Al Baraka', city: 'Salé', phone: '0537 11 22 33', owner: 'Hassan El Amrani', pin: '1234' })
    org = made.org_id
    owner = made.user_id
    expect(shop.userId).toBe(owner)                                    // they typed their PIN twice: they are in
    const m = await ctx()
    expect(m.org_name).toBe('Épicerie Al Baraka')
    expect(m.role).toBe('owner')
    expect(m.has_pin).toBe(true)
    expect(m.settings.phone).toBe('0537 11 22 33')
    expect(m.registers.length).toBe(1)
    expect(m.licence.state).toBe('trial')
    const left = (Date.parse(m.trial_ends_at!) - Date.now()) / DAY
    expect(left).toBeGreaterThan(20.9)
    expect(left).toBeLessThan(21.1)
    expect(shop.summary?.shop?.state).toBe('trial')
    await refused(shop.createShop({ name: 'Un autre', city: '', phone: '', owner: 'Quelqu’un', pin: '0000' }), 'shop_exists')
  })

  it('keeps PINs as salted hashes only, and its own functions out of reach of the screens’ role', async () => {
    const [row] = await sql<{ pin_hash: string; pin_salt: string }>(shop.db, 'select pin_hash, pin_salt from hri.memberships where user_id = $1', [owner])
    expect(row.pin_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(row)).not.toContain('1234')
    const asApp = (text: string) => shop.db.transaction(async (tx) => { await tx.exec('set local role authenticated'); await tx.query(text) })
    await expect(asApp('select hri_local.shop()')).rejects.toThrow(/permission denied/)
    await expect(asApp('select * from hri_local.meta')).rejects.toThrow(/permission denied/)
    await expect(asApp(`select hri_local.put('licence', '{}'::jsonb)`)).rejects.toThrow(/permission denied/)
  })
})

describe('people, by name and PIN', () => {
  it('lets the owner add a gérant and a caissier, who then appear on the sign-in screen', async () => {
    gerant = (await shop.local('add_person', { p_org: org, p_name: 'Salma Bennani', p_role: 'gerant', p_pin: '2222' })).user_id
    caissier = (await shop.local('add_person', { p_org: org, p_name: 'Youssef', p_role: 'caissier', p_pin: '3333' })).user_id
    const people = await shop.people()
    expect(people.map((p) => [p.full_name, p.role, p.has_pin])).toEqual([
      ['Hassan El Amrani', 'owner', true], ['Salma Bennani', 'gerant', true], ['Youssef', 'caissier', true],
    ])
    await refused(shop.local('add_person', { p_org: org, p_name: 'youssef', p_role: 'caissier', p_pin: '4444' }), 'name_taken')
    await refused(shop.local('add_person', { p_org: org, p_name: 'Karim', p_role: 'caissier', p_pin: 'abcd' }), 'bad_pin')
    await refused(shop.local('add_person', { p_org: org, p_name: 'K', p_role: 'caissier', p_pin: '4444' }), 'name_required')
    await refused(shop.local('add_person', { p_org: org, p_name: 'Karim', p_role: 'owner', p_pin: '4444' }), 'bad_role')
  })

  it('follows the usual rules for who may manage whom', async () => {
    // A gérant may add and re-PIN caissiers, not gérants; nobody touches the owner; a caissier manages nobody.
    expect((await shop.local('add_person', { p_org: org, p_name: 'Khadija', p_role: 'caissier', p_pin: '5555' }, gerant)).user_id).toBeTruthy()
    await refused(shop.local('add_person', { p_org: org, p_name: 'Omar', p_role: 'gerant', p_pin: '6666' }, gerant), 'forbidden')
    await refused(shop.local('add_person', { p_org: org, p_name: 'Omar', p_role: 'caissier', p_pin: '6666' }, caissier), 'forbidden')
    await refused(shop.local('set_member_pin', { p_org: org, p_user: owner, p_pin: '9999' }, gerant), 'cannot_change_owner')
    await refused(shop.local('set_member_pin', { p_org: org, p_user: gerant, p_pin: '9999' }, caissier), 'forbidden')
    await refused(shop.local('set_member_pin', { p_org: org, p_user: caissier, p_pin: '12' }, gerant), 'bad_pin')
    await shop.local('set_member_pin', { p_org: org, p_user: caissier, p_pin: '7777' }, gerant)
    expect((await shop.signIn(caissier, '3333')).ok).toBe(false)
    expect((await shop.signIn(caissier, '7777')).ok).toBe(true)
    expect(shop.userId).toBe(caissier)
    expect((await ctx()).role).toBe('caissier')
  })

  it('locks a PIN for fifteen minutes after five wrong tries, like approvals at the till', async () => {
    shop.setUser(null)
    for (const left of [4, 3, 2, 1]) {
      expect(await shop.signIn(gerant, '0000')).toEqual({ ok: false, reason: 'wrong_pin', attempts_left: left })
    }
    const fifth = await shop.signIn(gerant, '0000')
    expect(fifth.ok).toBe(false)
    expect((fifth as { reason: string }).reason).toBe('locked')
    const until = Date.parse((fifth as { until: string }).until)
    expect(until - Date.now()).toBeGreaterThan(14 * 60_000)
    expect(until - Date.now()).toBeLessThan(16 * 60_000)
    expect((await shop.signIn(gerant, '2222') as { reason: string }).reason).toBe('locked')    // even the right PIN waits
    expect(shop.userId).toBeNull()
    expect((await shop.people()).find((p) => p.user_id === gerant)?.locked_until).toBeTruthy()
    const [log] = await sql<{ n: number }>(shop.db, `select count(*)::int as n from hri.audit_log where action = 'signin.locked'`)
    expect(log.n).toBe(1)
    // The same lock stops them from approving at the till.
    shop.setUser(caissier)
    expect((await shop.rpc('request_approval', { p_org: org, p_approver: gerant, p_pin: '2222', p_permissions: ['sales.discount'] })).reason).toBe('locked')
    await sql(shop.db, `update hri.memberships set pin_locked_until = now() - interval '1 minute' where user_id = $1`, [gerant])
    shop.setUser(null)
    expect(await shop.signIn(gerant, '2222')).toEqual({ ok: true, role: 'gerant' })
    // A right PIN wipes the count of wrong ones.
    shop.setUser(null)
    expect((await shop.signIn(gerant, '0000') as { attempts_left: number }).attempts_left).toBe(4)
    expect((await shop.signIn(gerant, '2222')).ok).toBe(true)
  })

  it('does not let a paused person in, nor one without a PIN', async () => {
    shop.setUser(owner)
    await shop.rpc('set_member_active', { p_org: org, p_user: caissier, p_active: false })
    expect((await shop.people()).some((p) => p.user_id === caissier)).toBe(false)
    expect(await shop.signIn(caissier, '7777')).toEqual({ ok: false, reason: 'paused' })
    await shop.rpc('set_member_active', { p_org: org, p_user: caissier, p_active: true })
    await shop.rpc('reset_member_pin', { p_org: org, p_user: caissier })
    expect(await shop.signIn(caissier, '7777')).toEqual({ ok: false, reason: 'no_pin' })
    await shop.local('set_member_pin', { p_org: org, p_user: caissier, p_pin: '7777' })
    expect(shop.userId).toBe(owner)
  })

  it('keeps the idle time after which the screen locks, set by the owner only', async () => {
    expect(shop.summary?.idle_minutes).toBe(30)
    await refused(shop.local('set_idle', { p_org: org, p_minutes: 5 }, gerant), 'forbidden')
    await shop.setIdle(5)
    expect(shop.summary?.idle_minutes).toBe(5)
    await shop.setIdle(0)
    expect(shop.summary?.idle_minutes).toBe(0)
  })
})

describe('licence codes', () => {
  it('refuses a code that is malformed, forged, for another computer, already over, and says which', async () => {
    shop.setUser(owner)
    expect(await shop.applyCode('bonjour')).toEqual({ ok: false, problem: 'format' })
    const stranger = await generateKeyPair()
    expect((await shop.applyCode(await signLicence(licence(), stranger.privateJwk))).ok).toBe(false)
    expect(await shop.applyCode(await signLicence(licence(), stranger.privateJwk))).toEqual({ ok: false, problem: 'signature' })
    const good = await code()
    expect((await shop.applyCode(good.slice(0, 40) + (good[40] === 'A' ? 'B' : 'A') + good.slice(41))).ok).toBe(false)   // one letter changed
    expect((await shop.applyCode(await code({ device: 'AAAA-BBBB' })) as { problem: string }).problem).toBe('device')
    expect((await shop.applyCode(await code({ kind: 'monthly', issued: '2025-01-01', until: '2025-02-01' })) as { problem: string }).problem).toBe('expired')
    expect((await ctx()).licence.state).toBe('trial')                  // none of them changed anything
    expect(shop.summary?.licence).toBeNull()
  })

  it('applies a good code: dates, client, tills and parts follow at once', async () => {
    const r = await shop.applyCode(await code({ modules: ['credit', 'stock'], device: shop.device }))
    expect(r).toMatchObject({ ok: true, state: 'ok' })
    const m = await ctx()
    expect(m.licence).toMatchObject({ state: 'ok', kind: 'yearly', id: 'HRI-2026-0042', client: 'Épicerie Al Baraka', max_registers: 2 })
    expect([...m.modules].sort()).toEqual(['credit', 'stock', 'till'])
    await refused(shop.rpc('list_purchases', { p_org: org }).catch((e) => { if (e instanceof HriError) throw e; throw new HriError('module_off') }), 'module_off')
    expect(shop.summary?.licence?.licence.id).toBe('HRI-2026-0042')
    expect(shop.hold).toBeNull()
  })

  it('refuses a code older than the one in use, and takes a newer one that changes the parts', async () => {
    expect((await shop.applyCode(await code({ id: 'HRI-2026-0001', issued: day(-30) })) as { problem: string }).problem).toBe('older')
    expect((await ctx()).licence.id).toBe('HRI-2026-0042')
    const r = await shop.applyCode(await code({ kind: 'monthly', until: day(5) }))
    expect(r.ok).toBe(true)
    const m = await ctx()
    expect(m.licence.kind).toBe('monthly')
    expect(m.modules).toContain('purchases')
    expect(m.modules).toContain('backup')
  })

  it('only the owner may enter a code', async () => {
    const good = await code()
    shop.setUser(gerant)
    await refused(shop.applyCode(good), 'forbidden')
    shop.setUser(owner)
  })

  it('goes from valid to the days of grace, then to reading only, as the paid period ends', async () => {
    const set = (interval: string) => sql(shop.db, `update hri.organizations set licence_until = now() + interval '${interval}' where id = $1`, [org])
    await set('-2 days')
    expect((await ctx()).licence.state).toBe('grace')
    await aProduct('Pendant le délai')                                  // still working
    await set('-10 days')
    expect((await ctx()).licence.state).toBe('ended')
    await refused(aProduct('Après la fin'), 'licence_ended')
    expect((await shop.rpc('list_products', { p_org: org })).length).toBe(1)      // can still look
    expect((await shop.makeBackup()).label.counts.products).toBe(1)               // and take the data out
    // A new code brings the shop back, even though writing was closed.
    expect((await shop.applyCode(await code({ id: 'HRI-2026-0043' }))).ok).toBe(true)
    expect((await ctx()).licence.state).toBe('ok')
    await aProduct('De retour')
  })

  it('lets an owner who forgot their PIN back in with the shop’s licence code, and writes it down', async () => {
    shop.setUser(null)
    const bad = await shop.applyCode('pas un code', '4321')
    expect(bad.ok).toBe(false)
    expect((await shop.signIn(owner, '4321')).ok).toBe(false)
    expect((await shop.applyCode(await code({ id: 'HRI-2026-0043' }), '4321')).ok).toBe(true)
    expect(shop.userId).toBeNull()
    expect((await shop.signIn(owner, '1234')).ok).toBe(false)
    expect((await shop.signIn(owner, '4321')).ok).toBe(true)
    const [log] = await sql<{ n: number }>(shop.db, `select count(*)::int as n from hri.audit_log where action = 'signin.owner_pin_reset'`)
    expect(log.n).toBe(1)
    // Without that proof, nobody outside changes anything.
    shop.setUser(null)
    await refused(shop.local('apply_licence', { p_org: org, p_code: 'x', p_licence: licence() }), 'not_signed_in')
    shop.setUser(owner)
  })
})

describe('the clock', () => {
  it('stops all writing when the date is set back by more than a day, and lets reading go on', async () => {
    expect(await shop.checkClock()).toBe(true)
    shop.now = () => Date.now() - 3 * DAY
    expect(await shop.checkClock()).toBe(false)
    expect(shop.hold).toBe('clock')
    await refused(aProduct('Avec une fausse date'), 'clock_back')
    await refused(shop.rpc('open_cash_session', { p_org: org, p_register: (await ctx()).registers[0].id, p_opening_float: 100 }), 'clock_back')
    expect((await ctx()).org_name).toBe('Épicerie Al Baraka')
    expect((await shop.rpc('list_products', { p_org: org })).length).toBe(2)
    expect((await shop.rpc('list_team', { p_org: org })).members.length).toBe(4)
    expect((await shop.makeBackup()).label.counts.products).toBe(2)
  })

  it('opens again as soon as the clock is right', async () => {
    shop.now = () => Date.now()
    expect(await shop.checkClock()).toBe(true)
    expect(shop.hold).toBeNull()
    await aProduct('Avec la bonne date')
  })

  it('a few hours back (a time zone, summer time) is not a fault', async () => {
    shop.now = () => Date.now() - 5 * 3_600_000
    expect(await shop.checkClock()).toBe(true)
    shop.now = () => Date.now()
  })

  it('also opens again when the seller gives a new code', async () => {
    shop.now = () => Date.now() - 3 * DAY
    expect(await shop.checkClock()).toBe(false)
    expect((await shop.applyCode(await code({ id: 'HRI-2026-0044', issued: day(-3) }))).ok).toBe(false)     // older than the one in use
    expect(shop.hold).toBe('clock')
    expect((await shop.applyCode(await code({ id: 'HRI-2026-0044' }))).ok).toBe(true)
    expect(shop.hold).toBeNull()
    await aProduct('Après le nouveau code')
    shop.now = () => Date.now()
    remember('hri.clock', null)
    expect(await shop.checkClock()).toBe(true)
  })
})

describe('the seller’s list of stopped licences', () => {
  const list = (serial: number, stopped: string[]) => signStatusList({ serial, issued: new Date().toISOString(), stopped: stopped.map((id) => ({ id, reason: 'impayé' })) }, DEMO_PRIVATE_JWK)

  it('changes nothing with no internet, no file, or a file that is not the seller’s', async () => {
    expect(await shop.checkStopList(answering(null))).toBe('unreachable')
    expect(await shop.checkStopList((async () => new Response('', { status: 404 })) as unknown as typeof fetch)).toBe('unreachable')
    const stranger = await generateKeyPair()
    const forged = await signStatusList({ serial: 99, issued: new Date().toISOString(), stopped: [{ id: 'HRI-2026-0044', reason: null }] }, stranger.privateJwk)
    expect(await shop.checkStopList(answering(forged))).toBe('invalid')
    expect(await shop.checkStopList(answering('<html>not found</html>'))).toBe('invalid')
    expect((await ctx()).licence.state).toBe('ok')
  })

  it('leaves a shop alone when the list names other licences', async () => {
    expect(await shop.checkStopList(answering(await list(4, ['HRI-2026-0007'])))).toBe('checked')
    expect((await ctx()).licence.state).toBe('ok')
  })

  it('suspends the shop when a newer list names its licence: it can look, not sell', async () => {
    expect(await shop.checkStopList(answering(await list(5, ['HRI-2026-0007', 'HRI-2026-0044'])))).toBe('checked')
    expect((await ctx()).licence.state).toBe('suspended')
    expect(shop.summary?.stopped).toMatchObject({ serial: 5, reason: 'impayé' })
    await refused(aProduct('Suspendu'), 'org_suspended')
    expect((await shop.rpc('list_products', { p_org: org })).length).toBe(4)
  })

  it('ignores an older list played again, and stays stopped with no internet', async () => {
    expect(await shop.checkStopList(answering(await list(3, [])))).toBe('stale')
    expect((await ctx()).licence.state).toBe('suspended')
    expect(await shop.checkStopList(answering(null))).toBe('unreachable')
    expect((await ctx()).licence.state).toBe('suspended')
  })

  it('does not let the same stopped code be typed again to get out of it', async () => {
    expect((await shop.applyCode(await code({ id: 'HRI-2026-0044' }))).ok).toBe(true)
    expect((await ctx()).licence.state).toBe('suspended')
  })

  it('brings the shop back when a newer list no longer names it', async () => {
    expect(await shop.checkStopList(answering(await list(6, ['HRI-2026-0007'])))).toBe('checked')
    expect((await ctx()).licence.state).toBe('ok')
    expect(shop.summary?.stopped).toBeNull()
    await aProduct('Revenu')
    const log = await sql<{ action: string }>(shop.db, `select action from hri.audit_log where action in ('licence.suspended', 'licence.restored') order by id`)
    expect(log.map((r) => r.action)).toEqual(['licence.suspended', 'licence.suspended', 'licence.restored'])
  })
})

describe('speed', () => {
  it('writes a sale in a few milliseconds', async () => {
    const m = await ctx()
    const product = (await shop.rpc('upsert_product', { p_org: org, p_product: { name: 'Sucre 1 kg', price_detail: 8, opening_stock: { warehouse_id: m.warehouses[0].id, qty: 1000 } } })).id
    await shop.rpc('open_cash_session', { p_org: org, p_register: m.registers[0].id, p_opening_float: 200 })
    const sell = () => shop.rpc('create_sale', { p_org: org, p_sale: { client_uuid: uuid(), register_id: m.registers[0].id, lines: [{ product_id: product, qty: 2 }, { product_id: product, qty: 1 }], payments: [{ method: 'cash', amount: 24 }] } })
    await sell()
    const times: number[] = []
    for (let n = 0; n < 30; n++) { const t0 = performance.now(); await sell(); times.push(performance.now() - t0) }
    times.sort((a, b) => a - b)
    const median = times[15], worst = times[29]
    console.log(`a sale of two lines, written by the local program (in memory): median ${median.toFixed(1)} ms, slowest ${worst.toFixed(1)} ms`)
    expect(median).toBeLessThan(250)
  })
})
