// The seller's server as the mailbox between a shop's devices: it pairs a device with the main till by a code used
// once, relays sealed letters it cannot read, deletes them once delivered and after 7 days, and cuts a removed
// device off at once. Same style as tests/server_app.test.ts: the real server program, no network.
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { newDeviceCode } from '../src/lib/licence'
import { finishExchange, seal, startExchange, unseal } from '../src/lib/pairing'
import { migrate } from '../backoffice/src/lib/store'
import { ROUNDS, SALT, hashOf, setDay } from '../backoffice/testing/helpers'
import { createApp, type App } from '../server/app'

const URL0 = 'https://office.example.ma'
const HOME = '203.0.113.10'
const SETUP = 'code-de-mise-en-route-1234'

let pg: PGlite
let app: App
let clock = Date.parse('2027-01-15T10:00:00Z')
let jar = ''
let ipN = 0
const mainDevice = newDeviceCode()
const mainSecret = '1'.repeat(64)
const otherShopSecret = '2'.repeat(64)
const otherDevice = newDeviceCode()
const logs: string[] = []

interface Res { status: number; json: any }
async function send(path: string, body: unknown, o: { secret?: string; ip?: string; raw?: string; headers?: Record<string, string> } = {}): Promise<Res> {
  const headers: Record<string, string> = { host: 'office.example.ma', 'content-type': 'application/json', ...o.headers }
  if (o.secret) headers.authorization = `Bearer ${o.secret}`
  const res = await app.handle(new Request(`${URL0}${path}`, { method: 'POST', headers, body: o.raw ?? JSON.stringify(body) }), o.ip ?? `198.51.100.${(ipN++ % 200) + 1}`)
  let json: any = null
  try { json = await res.json() } catch { /* not json */ }
  return { status: res.status, json }
}
async function bo(fn: string, args: Record<string, unknown> = {}): Promise<any> {
  const headers: Record<string, string> = { host: 'office.example.ma', 'content-type': 'application/json', 'x-hri-bo': '1', origin: URL0 }
  if (jar) headers.cookie = jar
  const res = await app.handle(new Request(`${URL0}/api/call`, { method: 'POST', headers, body: JSON.stringify({ fn, args }) }), HOME)
  const set = res.headers.get('set-cookie')
  if (set) jar = set.split(';')[0]
  const json: any = await res.json()
  if (res.status !== 200) throw new Error(`${fn}: ${JSON.stringify(json)}`)
  return json.r
}
const main = (path: string, body: Record<string, unknown> = {}) => send(`/shop/v1/${path}`, { device: mainDevice, ...body }, { secret: mainSecret })
const dev = (secret: string, path: string, body: Record<string, unknown> = {}) => send(`/shop/v1/${path}`, body, { secret })
const rows = <T = any>(text: string, params: unknown[] = []) => pg.query<T>(text, params).then((r) => r.rows)

async function linkShop(name: string, device: string, secret: string): Promise<void> {
  const made = await bo('bo_client_save', { p_client: { shop_name: name, city: 'Fès' }, p_contract: { kind: 'monthly', price: 250, started_on: '2027-01-10', tills: 3 } })
  const ref = (await rows<{ ref: string }>(`select ref from platform.clients where id = $1`, [made.id]))[0].ref
  await bo('bo_device_save', { p_client: made.id, p_code: device, p_name: 'Caisse 1', p_id: null })
  expect((await send('/shop/v1/hello', { ref, device }, { secret })).json.state).toBe('linked')
}

/** A whole pairing, as the two devices do it. Answers the device's secret, id and the pair's key. */
async function pair(secret: string, code = '730155'): Promise<{ id: string; key: CryptoKey }> {
  const m = await startExchange(code, 'main')
  const opened = await main('pair/open', { msg: m.msg })
  expect(opened.status, logs.join('\n')).toBe(200)
  const slot = opened.json.slot as string
  const d = await startExchange(code, 'device')
  const joined = await dev(secret, 'pair/join', { slot, msg: d.msg })
  expect(joined.status).toBe(200)
  const dk = await finishExchange(d, joined.json.main_msg, slot)
  expect((await dev(secret, 'pair/hello', { slot, hello: await seal(dk, { name: 'Caisse 2', kind: 'annex' }, slot, 'pair') })).status).toBe(200)
  const st = (await main('pair/state', { slot })).json
  expect(st.state).toBe('joined')
  const mk = await finishExchange(m, st.device_msg, slot)
  expect(await unseal(mk, st.hello, slot, 'pair')).toEqual({ name: 'Caisse 2', kind: 'annex' })
  const id = globalThis.crypto.randomUUID()
  expect((await main('pair/answer', { slot, accept: true, device_id: id, answer: await seal(mk, { ok: true, id }, slot, 'pair') })).status).toBe(200)
  const r = (await dev(secret, 'pair/result', { slot })).json
  expect(r.state).toBe('accepted')
  expect(await unseal(dk, r.answer, slot, 'pair')).toEqual({ ok: true, id })
  return { id, key: dk }
}

beforeAll(async () => {
  setDay('2027-01-15')
  pg = new PGlite()
  await pg.waitReady
  await migrate(pg)
  app = createApp({
    pg, now: () => clock, log: (l) => { logs.push(l) },
    settings: { publicUrl: URL0, setupCode: SETUP, adminIps: [HOME], maxLetterBytes: 20_000, maxBoxBytes: 50_000 },
    files: async () => null,
  })
  await bo('bo_setup_owner', { p_name: 'Le vendeur', p_email: 'vendeur@hri.example', p_salt: SALT, p_iterations: ROUNDS, p_hash: hashOf('a'), p_setup_code: SETUP })
  await linkShop('Hri Al Amal', mainDevice, mainSecret)
  await linkShop('Hri Nour', otherDevice, otherShopSecret)
}, 240_000)

describe('pairing through the server', () => {
  const secret = 'a'.repeat(64)
  let id = ''

  it('opens a code only for a linked main till', async () => {
    const m = await startExchange('123456', 'main')
    expect((await send('/shop/v1/pair/open', { device: mainDevice, msg: m.msg }, { secret: '9'.repeat(64) })).status).toBe(401)
    expect((await send('/shop/v1/pair/open', { device: mainDevice, msg: m.msg })).status).toBe(401)
    expect((await main('pair/open', { msg: 'abc' })).status).toBe(400)
  })

  it('pairs a device: the server keeps only public numbers and sealed letters', async () => {
    ;({ id } = await pair(secret))
    const kept = await rows(`select * from platform.mesh_devices where id = $1`, [id])
    expect(kept).toHaveLength(1)
    expect(kept[0].token_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(kept[0].token_hash).not.toBe(secret)
    expect(JSON.stringify(kept)).not.toContain(secret)
    // the pairing was read once and is gone
    expect(await rows(`select * from platform.mesh_pairings`)).toHaveLength(0)
  })

  it('uses each code once: a second device cannot join it', async () => {
    const m = await startExchange('111111', 'main')
    const slot = (await main('pair/open', { msg: m.msg })).json.slot
    const d1 = await startExchange('111111', 'device'), d2 = await startExchange('111111', 'device')
    expect((await dev('b'.repeat(64), 'pair/join', { slot, msg: d1.msg })).status).toBe(200)
    const again = await dev('c'.repeat(64), 'pair/join', { slot, msg: d2.msg })
    expect(again.status).toBe(404)
    expect(again.json.error.code).toBe('srv_pair_unknown')
    // a secret already in use cannot join anything
    const slot2 = (await main('pair/open', { msg: m.msg })).json.slot
    expect((await dev(secret, 'pair/join', { slot: slot2, msg: d2.msg })).status).toBe(400)
    expect((await dev(mainSecret, 'pair/join', { slot: slot2, msg: d2.msg })).status).toBe(400)
  })

  it('lets a code die after 10 minutes', async () => {
    const m = await startExchange('222222', 'main')
    const slot = (await main('pair/open', { msg: m.msg })).json.slot
    clock += 11 * 60_000
    const d = await startExchange('222222', 'device')
    expect((await dev('d'.repeat(64), 'pair/join', { slot, msg: d.msg })).status).toBe(404)
    expect((await main('pair/state', { slot })).json.state).toBe('expired')
  })

  it('lets the main till say no: the device learns it and gets no mailbox', async () => {
    const m = await startExchange('333333', 'main')
    const slot = (await main('pair/open', { msg: m.msg })).json.slot
    const d = await startExchange('333333', 'device')
    const ds = 'e'.repeat(64)
    const j = await dev(ds, 'pair/join', { slot, msg: d.msg })
    const dk = await finishExchange(d, j.json.main_msg, slot)
    await dev(ds, 'pair/hello', { slot, hello: await seal(dk, { name: 'X' }, slot, 'pair') })
    const st = (await main('pair/state', { slot })).json
    const mk = await finishExchange(m, st.device_msg, slot)
    await main('pair/answer', { slot, accept: false, answer: await seal(mk, { ok: false, reason: 'limit' }, slot, 'pair') })
    const r = (await dev(ds, 'pair/result', { slot })).json
    expect(r.state).toBe('refused')
    expect(await unseal(dk, r.answer, slot, 'pair')).toEqual({ ok: false, reason: 'limit' })
    expect((await dev(ds, 'mail/take')).status).toBe(401)
  })

  it('limits the tries at joining from one address', async () => {
    const d = await startExchange('444444', 'device')
    let last = 0
    for (let i = 0; i < 12; i++) last = (await send('/shop/v1/pair/join', { slot: '0000', msg: d.msg }, { secret: (i + 10).toString(16).padStart(64, 'f'), ip: '192.0.2.77' })).status
    expect(last).toBe(429)
  })

  describe('letters', () => {
    it('go from the device to its main till and back, sealed', async () => {
      const { key } = await pair('f'.repeat(64), '555555')
      const up = await seal(key, { kind: 'sale', ticket: 'C2-000001' }, 'x', 'up')
      expect((await dev('f'.repeat(64), 'mail/send', { to: 'main', body: up })).status).toBe(200)
      const took = (await main('mail/take')).json
      expect(took.letters).toHaveLength(1)
      expect(took.letters[0].body).toBe(up)
      // nothing readable is kept
      const kept = await rows<{ body: string }>(`select body from platform.mesh_letters`)
      expect(kept.map((k) => k.body).join('')).not.toContain('C2-000001')
      // taking again without saying "received" gives it again; after the ack it is deleted
      expect((await main('mail/take')).json.letters).toHaveLength(1)
      expect((await main('mail/ack', { ids: took.letters.map((l: any) => l.id) })).json.deleted).toBe(1)
      expect((await main('mail/take')).json.letters).toHaveLength(0)
      expect(await rows(`select 1 from platform.mesh_letters`)).toHaveLength(0)
    })

    it('reach only the box of the one they are for', async () => {
      const a = await pair('1a'.repeat(32), '666666')
      const b = await pair('1b'.repeat(32), '777777')
      await main('mail/send', { to: a.id, body: 'p1.AAAAAAAAAAAAAAAA.abc' })
      expect((await dev('1b'.repeat(32), 'mail/take')).json.letters).toHaveLength(0)
      const got = (await dev('1a'.repeat(32), 'mail/take')).json.letters
      expect(got).toHaveLength(1)
      // a device cannot write to another device, nor delete another box's letters
      expect((await dev('1b'.repeat(32), 'mail/send', { to: a.id, body: 'p1.AAAAAAAAAAAAAAAA.abc' })).status).toBe(400)
      expect((await dev('1b'.repeat(32), 'mail/ack', { ids: [got[0].id] })).json.deleted).toBe(0)
      // another shop's main till cannot write to this shop's devices
      expect((await send('/shop/v1/mail/send', { device: otherDevice, to: b.id, body: 'p1.AAAAAAAAAAAAAAAA.abc' }, { secret: otherShopSecret })).status).toBe(403)
      // letters that are not sealed are refused
      expect((await main('mail/send', { to: a.id, body: '{"prices": 1}' })).status).toBe(400)
      await dev('1a'.repeat(32), 'mail/ack', { ids: [got[0].id] })
    })

    it('keeps only the newest copy of the shop\'s data waiting', async () => {
      const a = await pair('2a'.repeat(32), '888888')
      for (let i = 0; i < 3; i++) await main('mail/send', { to: a.id, body: `p1.AAAAAAAAAAAAAAAA.copy${i}`, replace: 'snapshot' })
      await main('mail/send', { to: a.id, body: 'p1.AAAAAAAAAAAAAAAA.other' })
      const got = (await dev('2a'.repeat(32), 'mail/take')).json.letters.map((l: any) => l.body)
      expect(got).toEqual(['p1.AAAAAAAAAAAAAAAA.copy2', 'p1.AAAAAAAAAAAAAAAA.other'])
    })

    it('refuses a letter too big, and a box too full', async () => {
      const a = await pair('3a'.repeat(32), '999999')
      const big = `p1.AAAAAAAAAAAAAAAA.${'A'.repeat(21_000)}`
      expect((await main('mail/send', { to: a.id, body: big })).status).toBe(413)
      const mid = `p1.AAAAAAAAAAAAAAAA.${'A'.repeat(15_000)}`
      for (let i = 0; i < 3; i++) expect((await main('mail/send', { to: a.id, body: mid })).status).toBe(200)
      const full = await main('mail/send', { to: a.id, body: mid })
      expect(full.status).toBe(507)
      expect(full.json.error.code).toBe('srv_box_full')
      // taken in parts no bigger than a letter's limit
      const took = (await dev('3a'.repeat(32), 'mail/take')).json
      expect(took.letters).toHaveLength(1)
      expect(took.more).toBe(true)
    })

    it('deletes letters after 7 days, delivered or not', async () => {
      const a = await pair('4a'.repeat(32), '121212')
      await main('mail/send', { to: a.id, body: 'p1.AAAAAAAAAAAAAAAA.old' })
      clock += 6 * 86_400_000
      await main('mail/send', { to: a.id, body: 'p1.AAAAAAAAAAAAAAAA.newer' })
      clock += 1.5 * 86_400_000
      await app.tick()
      const got = (await dev('4a'.repeat(32), 'mail/take')).json.letters.map((l: any) => l.body)
      expect(got).toEqual(['p1.AAAAAAAAAAAAAAAA.newer'])
      expect(await rows(`select 1 from platform.mesh_letters where body like '%old'`)).toHaveLength(0)
    })

    it('cuts a removed device off at once, and deletes its letters', async () => {
      const a = await pair('5a'.repeat(32), '343434')
      await dev('5a'.repeat(32), 'mail/send', { to: 'main', body: 'p1.AAAAAAAAAAAAAAAA.sale' })
      await main('mail/send', { to: a.id, body: 'p1.AAAAAAAAAAAAAAAA.copy' })
      const listed = (await main('mesh/devices')).json.devices.find((d: any) => d.id === a.id)
      expect(listed).toMatchObject({ to_main: 1, to_device: 1 })
      expect((await main('mesh/remove', { id: a.id })).status).toBe(200)
      const r = await dev('5a'.repeat(32), 'mail/send', { to: 'main', body: 'p1.AAAAAAAAAAAAAAAA.sale' })
      expect(r.status).toBe(403)
      expect(r.json.error.code).toBe('srv_mesh_removed')
      expect((await dev('5a'.repeat(32), 'mail/take')).status).toBe(403)
      expect(await rows(`select 1 from platform.mesh_letters where box = $1 or sender = $1`, [a.id])).toHaveLength(0)
      expect((await main('mesh/devices')).json.devices.map((d: any) => d.id)).not.toContain(a.id)
      expect((await main('mail/send', { to: a.id, body: 'p1.AAAAAAAAAAAAAAAA.copy' })).status).toBe(403)
    })

    it('answers the shop programs\' browsers (CORS) and refuses other methods', async () => {
      const pre = await app.handle(new Request(`${URL0}/shop/v1/mail/take`, { method: 'OPTIONS', headers: { host: 'office.example.ma' } }), '198.51.100.9')
      expect(pre.status).toBe(204)
      const get = await app.handle(new Request(`${URL0}/shop/v1/mail/take`, { method: 'GET', headers: { host: 'office.example.ma', authorization: `Bearer ${mainSecret}` } }), '198.51.100.9')
      expect(get.status).toBe(405)
    })
  })
})
