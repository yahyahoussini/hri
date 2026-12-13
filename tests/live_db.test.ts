// The owner's live view on their phone ("Ma boutique"), end to end and without a network: a main till linked to the
// real server program and a paired phone, each a real installed program with its own database. The figures against
// the dashboard's for a made-up day (sales on two tills, a credit sale, a payment back, a cancelled ticket), who gets
// them (the owner; a gérant only when the owner allows it; never a caissier), the minute between two letters, the
// phone's "Actualiser" answered, the phone showing the last figures without internet, and a removed phone left out.
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readConfig } from '../src/lib/config'
import { LIVE_EVERY, LIVE_GAP, liveAge, liveDue, type LiveData, type LiveKept } from '../src/lib/local/live'
import { openLocalShop, type LocalShop } from '../src/lib/local/shop'
import { joinShop } from '../src/lib/local/tills'
import { remember } from '../src/lib/local/vault'
import { migrate } from '../backoffice/src/lib/store'
import { makeKey } from '../backoffice/src/lib/signing'
import { ROUNDS, SALT, hashOf, setDay } from '../backoffice/testing/helpers'
import { createApp, type App } from '../server/app'
import { refused, sql, uuid } from './helpers'

const URL0 = 'https://office.example.ma'
const HOME = '203.0.113.10'
const PASS = 'la phrase de signature du vendeur'
const SETUP = 'code-de-mise-en-route-1234'
const casablanca = (at = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca' }).format(at)

let pg: PGlite
let app: App
let publicKey: string
let main: LocalShop
let phone: LocalShop
let org: string
let owner: string
let gerant: string
let caissier: string
let wh: string
let sugar: string
let oil: string
let cust: string
let c1: string
let c2: string
let phoneId: string
let jar = ''
/** Every body that crossed the internet, and the "Ma boutique" letters the main till sent. */
let seen: string[] = []
let liveSent = 0
let offline = false
/** The main till's clock, moved by hand for the minute between two letters. */
let clock = Date.now()

async function bo(fn: string, args: Record<string, unknown> = {}): Promise<any> {
  const headers: Record<string, string> = { host: 'office.example.ma', 'content-type': 'application/json', 'x-hri-bo': '1', origin: URL0 }
  if (jar) headers.cookie = jar
  const res = await app.handle(new Request(`${URL0}/api/call`, { method: 'POST', headers, body: JSON.stringify({ fn, args }) }), HOME)
  const set = res.headers.get('set-cookie')
  if (set) jar = set.split(';')[0]
  const json: any = await res.json()
  if (res.status !== 200) throw new Error(`${fn}: ${res.status} ${JSON.stringify(json)}`)
  return json.r
}

const net = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (offline) throw new TypeError('Failed to fetch')
  const url = new URL(String(input))
  const body = String(init?.body ?? '')
  seen.push(body)
  if (url.pathname.endsWith('/mail/send') && body.includes('"replace":"live"')) liveSent += 1
  return app.handle(new Request(url, { method: init?.method, headers: init?.headers, body: init?.body as string | undefined }), `198.51.100.${(seen.length % 200) + 1}`)
}) as typeof fetch

const config = () => readConfig({ mode: 'local', storage: 'memory', licencePublicKeys: [publicKey], server: `${URL0}/` })
async function newComputer(): Promise<LocalShop> {
  remember('hri.device', null)
  const s = await openLocalShop(config())
  s.link!.fetcher = net
  return s
}
const q = <T = any>(s: LocalShop, text: string, params: unknown[] = []) => sql<T>(s.db, text, params)
const num = (v: unknown) => Number(v)
const kept = () => phone.local<LiveKept | null>('live_read', { p_org: org })
/** One exchange: the phone says who is there, the main till answers, the phone takes the answer. */
async function exchange(): Promise<void> {
  await phone.meshDevice!.round()
  await main.mesh.round()
  await phone.meshDevice!.round()
}
const sale = (register: string, lines: Array<{ product_id: string; qty: number }>, payments: Array<{ method: string; amount: number }>, extra: Record<string, unknown> = {}) =>
  main.rpc<any>('create_sale', { p_org: org, p_sale: { client_uuid: uuid(), register_id: register, lines, payments, ...extra } })

beforeAll(async () => {
  setDay(casablanca())
  pg = new PGlite()
  await pg.waitReady
  await migrate(pg)
  app = createApp({ pg, now: () => Date.now(), settings: { publicUrl: URL0, setupCode: SETUP, adminIps: [HOME], signingPassphrase: PASS }, files: async () => null, log: () => {} })
  await bo('bo_setup_owner', { p_name: 'Le vendeur', p_email: 'vendeur@hri.example', p_salt: SALT, p_iterations: ROUNDS, p_hash: hashOf('a'), p_setup_code: SETUP })
  const key = await makeKey(PASS)
  publicKey = key.publicKey
  await bo('bo_key_save', { p_public_key: publicKey, p_sealed: key.sealed, p_is_demo: false })
  const client = (await bo('bo_client_save', { p_client: { shop_name: 'Hri Nour', city: 'Meknès' },
    p_contract: { kind: 'monthly', price: 250, started_on: casablanca(new Date(Date.now() - 2 * 86_400_000)), grace_days: 5, tills: 3, modules: ['credit', 'stock'] } })).id
  const ref = (await pg.query<{ ref: string }>(`select ref from platform.clients where id = $1`, [client])).rows[0].ref

  remember('hri.clock', null)
  main = await newComputer()
  main.now = () => clock
  const made = await main.createShop({ name: 'Hri Nour', city: 'Meknès', phone: '', owner: 'Hassan', pin: '1111' })
  org = made.org_id
  owner = made.user_id
  await bo('bo_device_save', { p_client: client, p_code: main.device, p_name: 'Caisse 1', p_id: null })
  await main.link!.setRef(ref)
  await app.tick()
  await main.link!.visit()
  gerant = (await main.local('add_person', { p_org: org, p_name: 'Salma', p_role: 'gerant', p_pin: '2222' })).user_id
  caissier = (await main.local('add_person', { p_org: org, p_name: 'Youssef', p_role: 'caissier', p_pin: '3333' })).user_id
  const m = (await main.rpc<any>('my_context')).memberships[0]
  wh = m.warehouses[0].id
  c1 = m.registers[0].id
  sugar = (await main.rpc('upsert_product', { p_org: org, p_product: { name: 'Sucre en morceaux 1 kg', price_detail: 9, cost_price: 7, opening_stock: { warehouse_id: wh, qty: 100 }, min_stock: 5 } })).id
  oil = (await main.rpc('upsert_product', { p_org: org, p_product: { name: 'Huile de table 1 L', price_detail: 18, cost_price: 15, opening_stock: { warehouse_id: wh, qty: 6 }, min_stock: 10 } })).id
  cust = (await main.rpc('upsert_customer', { p_org: org, p_customer: { name: 'Épicerie Atlas', credit_limit: 1000 } })).id
  // A second counter, C2, on the same shop.
  c2 = (await q(main, `insert into hri.registers (org_id, store_id, warehouse_id, name, code)
                        select org_id, store_id, warehouse_id, 'Caisse 2', 'C2' from hri.registers where id = $1 returning id`, [c1]))[0].id
  phone = await newComputer()
}, 300_000)

afterAll(async () => { await Promise.all([main?.close(), phone?.close()]) })

describe('the figures of the day', () => {
  let s1: string
  let live: LiveData

  it('a made-up day: two tills, cash, card, a credit sale, a payment back, a cancelled ticket', async () => {
    s1 = (await main.rpc('open_cash_session', { p_org: org, p_register: c1, p_opening_float: 200 })).session_id
    await sale(c1, [{ product_id: sugar, qty: 10 }], [{ method: 'cash', amount: 90 }])                         // 90 cash
    await sale(c1, [{ product_id: oil, qty: 2 }], [{ method: 'card', amount: 36 }])                            // 36 card
    await sale(c1, [{ product_id: oil, qty: 3 }], [{ method: 'cash', amount: 4 }], { customer_id: cust })      // 54: 4 cash, 50 on credit
    const gone = await sale(c1, [{ product_id: sugar, qty: 1 }], [{ method: 'cash', amount: 9 }])
    await main.rpc('void_sale', { p_org: org, p_sale_id: gone.id, p_reason: 'Erreur de saisie' })
    await main.rpc('record_customer_payment', { p_org: org, p_payment: { client_uuid: uuid(), customer_id: cust, amount: 20, method: 'cash', register_id: c1 } })
    // C2: Youssef sells there.
    main.setUser(caissier)
    try {
      await main.rpc('open_cash_session', { p_org: org, p_register: c2, p_opening_float: 100 })
      await sale(c2, [{ product_id: sugar, qty: 5 }], [{ method: 'cash', amount: 45 }])                        // 45 cash
      await sale(c2, [{ product_id: sugar, qty: 2 }], [{ method: 'cheque', amount: 18,                         // 18 cheque
        cheque: { bank: 'Banque Populaire', number: '0042117', due_date: casablanca(new Date(Date.now() + 5 * 86_400_000)) } } as any])
    } finally { main.setUser(owner) }
    live = await main.rpc<LiveData>('live_summary', { p_org: org })
  })

  it('are the dashboard\'s own figures', async () => {
    const d = await main.rpc<any>('dashboard_summary', { p_org: org, p_days: 1 })
    expect(live.sales).toEqual({ total: d.today.sales_total, tickets: d.today.tickets, avg: d.today.avg_basket })
    expect(live.sales.total).toBe(243)
    expect(live.sales.tickets).toBe(5)
    expect(live.by_method).toEqual(d.today_by_method)
    expect(live.by_method).toEqual({ cash: 139, card: 36, cheque: 18 })
    expect(live.credit).toEqual({ given: 50, collected: 20, owed: 30, customers: 1, over_limit: 0 })
    expect(live.credit.owed).toBe(d.debts.total)
    expect(live.margin).toBe(d.today_profit)
    expect(num(live.margin)).toBe(243 - (17 * 7 + 5 * 15))
    expect(live.stock).toMatchObject({ low: d.stock.low, out: d.stock.out })
    expect(live.stock.alerts.map((a) => a.name)).toEqual(['Huile de table 1 L'])
    expect(live.shop).toBe('Hri Nour')
  })

  it('by till, with the cash each open drawer should hold (the till day\'s own report)', async () => {
    const report = await main.rpc<any>('cash_session_summary', { p_org: org, p_session: s1 })
    expect(live.tills.map((t) => [t.code, t.open, t.total, t.tickets])).toEqual([['C1', true, 180, 3], ['C2', true, 63, 2]])
    expect(live.tills[0].expected_cash).toBe(report.expected_cash)
    expect(live.tills[0].expected_cash).toBe(200 + 90 + 4 + 20)
    expect(live.tills[1].expected_cash).toBe(100 + 45)
    expect(live.tills[1].cashier).toBe('Youssef')
    expect(live.cash_shown).toBe(true)
  })

  it('the last tickets, newest first, and what an owner worries about', async () => {
    expect(live.last).toHaveLength(6)
    expect(live.last[0]).toMatchObject({ till: 'C2', ticket: 'C2-000002', total: 18, cashier: 'Youssef', voided: false })
    expect(live.last.filter((t) => t.voided).map((t) => t.total)).toEqual([9])
    expect(live.last.filter((t) => t.credit).map((t) => t.total)).toEqual([54])
    expect(live.watch.voided).toEqual({ count: 1, total: 9 })
    expect(live.watch.returns).toMatchObject({ count: 0 })
    expect(live.watch.events.map((e) => [e.kind, e.ticket, e.amount, e.note])).toEqual([['voided', 'C1-000004', 9, 'Erreur de saisie']])
  })

  it('show a price changed in the catalogue, and a ticket closed with cash taken out', async () => {
    await main.rpc('upsert_product', { p_org: org, p_product: { id: sugar, name: 'Sucre en morceaux 1 kg', price_detail: 9.5, cost_price: 7 } })
    await main.rpc('cash_in_out', { p_org: org, p_session: s1, p_kind: 'cash_out', p_amount: 100, p_note: 'Versement banque' })
    const l = await main.rpc<LiveData>('live_summary', { p_org: org })
    expect(l.watch.prices_changed).toBe(1)
    expect(l.watch.events.slice(0, 2).map((e) => [e.kind, e.name ?? e.note, e.amount])).toEqual([['cash_out', 'Versement banque', 100], ['price_changed', 'Sucre en morceaux 1 kg', null]])
    expect(l.tills[0].expected_cash).toBe(214)
    live = l
  })

  it('follow the rights: a gérant without the profit sees no margin; without cash.manage, no drawer; a caissier nothing', async () => {
    main.setUser(gerant)
    const g = await main.rpc<LiveData>('live_summary', { p_org: org })
    expect(g.margin).toBeNull()
    expect(g.sales.total).toBe(243)
    expect(g.tills[0].expected_cash).toBe(214)
    main.setUser(owner)
    await main.rpc('set_role_permission', { p_org: org, p_role: 'gerant', p_permission: 'cash.manage', p_allowed: false })
    main.setUser(gerant)
    const g2 = await main.rpc<LiveData>('live_summary', { p_org: org })
    expect(g2.cash_shown).toBe(false)
    expect(g2.tills.map((t) => t.expected_cash)).toEqual([null, null])
    main.setUser(caissier)
    try { await refused(main.rpc('live_summary', { p_org: org }), 'live_not_allowed') } finally { main.setUser(owner) }
    await main.rpc('set_role_permission', { p_org: org, p_role: 'gerant', p_permission: 'cash.manage', p_allowed: true })
  })
})

describe('the letter to the owner\'s phone', () => {
  it('the owner signs in on the paired phone with their own PIN', async () => {
    const p = await main.mesh.openPairing()
    const r = await joinShop(phone, p.code, 'phone', 'Téléphone de Hassan', { sleep: async () => { await main.mesh.pollPairing() } })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    phoneId = r.self.id
    await phone.meshDevice!.round()
    expect(phone.org).toBe(org)
    expect((await phone.signIn(owner, '1234')).ok).toBe(false)
    expect((await phone.signIn(owner, '1111')).ok).toBe(true)
    expect(await phone.local('live_viewer', {})).toEqual({ user: owner, role: 'owner' })
  })

  it('carries the figures sealed: small, readable on that phone only, nothing of the shop on the wire', async () => {
    seen = []
    liveSent = 0
    expect(await kept()).toBeNull()
    await exchange()
    expect(liveSent).toBe(1)
    const k = await kept()
    expect(k).not.toBeNull()
    expect(k!.for).toBe(owner)
    expect(k!.data.sales.total).toBe(243)
    expect(k!.data.margin).not.toBeNull()
    expect(k!.data.tills.map((t) => t.code)).toEqual(['C1', 'C2'])
    // well under the mailbox's limit
    const letter = seen.find((b) => b.includes('"replace":"live"'))!
    expect(letter.length).toBeLessThan(12_000)
    // the server saw sealed bytes only
    const wire = seen.join('\n')
    for (const word of ['Sucre', 'Atlas', 'Youssef', 'Hri Nour', 'Versement', 'C1-000']) expect(wire).not.toContain(word)
    const box = JSON.stringify((await pg.query(`select * from platform.mesh_letters`)).rows)
    for (const word of ['Sucre', 'Youssef', 'Hri Nour']) expect(box).not.toContain(word)
  })

  it('goes at most once a minute after a sale, and every few minutes anyway', async () => {
    liveSent = 0
    await sale(c1, [{ product_id: sugar, qty: 1 }], [{ method: 'cash', amount: 9.5 }])
    expect(main.mesh.liveDirty).toBe(true)
    await main.mesh.round()
    expect(liveSent).toBe(0)                                  // the last letter left less than a minute ago
    clock += LIVE_GAP + 1_000
    await main.mesh.round()
    expect(liveSent).toBe(1)
    await phone.meshDevice!.round()
    expect((await kept())!.data.sales.total).toBe(252.5)
    await main.mesh.round()
    clock += LIVE_GAP + 1_000
    await main.mesh.round()
    expect(liveSent).toBe(1)                                  // nothing new: no letter
    clock += LIVE_EVERY
    await main.mesh.round()
    expect(liveSent).toBe(2)                                  // the main till says it is on
    // the rule itself
    expect(liveDue({ refresh: false, dirty: true, last: 0, now: LIVE_GAP - 1 })).toBe(false)
    expect(liveDue({ refresh: true, dirty: false, last: 0, now: 1 })).toBe(true)
    expect(liveDue({ refresh: false, dirty: false, last: 0, now: LIVE_EVERY })).toBe(true)
  })

  it('answers "Actualiser" at the main till\'s next round, even within the minute', async () => {
    await phone.meshDevice!.round()
    liveSent = 0
    await sale(c1, [{ product_id: sugar, qty: 2 }], [{ method: 'card', amount: 19 }])
    await phone.meshDevice!.askLive()
    expect(phone.meshDevice!.liveAskedAt).not.toBeNull()
    await main.mesh.round()
    expect(liveSent).toBe(1)
    await phone.meshDevice!.round()
    expect(phone.meshDevice!.liveAskedAt).toBeNull()
    expect((await kept())!.data.sales.total).toBe(271.5)
    expect((await kept())!.data.by_method.card).toBe(55)
  })

  it('stays on the phone without internet, with the hour it was made', async () => {
    offline = true
    try {
      await phone.meshDevice!.round()
      expect(phone.meshDevice!.lastRound?.ok).toBe(false)
      const k = await kept()
      expect(k!.data.sales.total).toBe(271.5)
      expect(liveAge(k!.data.at, Date.parse(k!.data.at) + 14 * 60_000 + 5_000)).toBe(14)
      expect(liveAge(k!.data.at, Date.parse(k!.data.at) - 60_000)).toBe(0)
    } finally { offline = false }
  })
})

describe('who gets the figures', () => {
  it('a caissier on the phone: nothing to read, and the main till stops sending', async () => {
    phone.setUser(caissier)
    await refused(kept(), 'live_not_allowed')
    expect(await phone.local('live_viewer', {})).toBeNull()
    liveSent = 0
    await phone.meshDevice!.round()                           // tells the main till nobody who may see them is there
    await main.mesh.round()
    expect(await main.local('live_targets', {}, null)).toEqual([])
    clock += LIVE_EVERY
    await main.mesh.round()
    expect(liveSent).toBe(0)
  })

  it('a gérant: refused while the owner has not allowed it, and the owner\'s figures stay hidden from them', async () => {
    phone.setUser(gerant)
    liveSent = 0
    await exchange()
    expect(liveSent).toBe(1)                                  // a refusal, sealed like the figures
    expect(await kept()).toBeNull()                           // the figures kept here were made for the owner
    phone.setUser(owner)
    expect((await kept())!.for).toBe(owner)
    phone.setUser(gerant)
    // nothing more goes to that phone until someone asks again
    clock += LIVE_EVERY
    await main.mesh.round()
    expect(liveSent).toBe(1)
  })

  it('only the owner turns the gérants\' switch on; then the gérant gets figures made with their rights', async () => {
    main.setUser(gerant)
    expect(await main.local('live_settings', { p_org: org })).toEqual({ gerant: false, can_change: false })
    await refused(main.local('set_live_gerant', { p_org: org, p_on: true }), 'live_owner_only')
    main.setUser(caissier)
    await refused(main.local('live_settings', { p_org: org }), 'mesh_not_allowed')
    main.setUser(owner)
    await main.local('set_live_gerant', { p_org: org, p_on: true })
    expect(await main.local('live_settings', { p_org: org })).toEqual({ gerant: true, can_change: true })
    await phone.meshDevice!.askLive()
    await main.mesh.round()
    await phone.meshDevice!.round()
    const k = await kept()
    expect(k!.for).toBe(gerant)
    expect(k!.data.margin).toBeNull()                         // no reports.profit for a gérant
    expect(k!.data.sales.total).toBe(271.5)
  })

  it('switched off again: the gérant\'s phone is told, and forgets the figures', async () => {
    await main.local('set_live_gerant', { p_org: org, p_on: false })
    clock += LIVE_EVERY
    await main.mesh.round()
    await phone.meshDevice!.round()
    expect(await kept()).toBeNull()
    expect(await phone.local('live_read', { p_org: org })).toBeNull()
  })
})

describe('a removed phone', () => {
  it('gets nothing more', async () => {
    phone.setUser(owner)
    await exchange()
    expect((await kept())!.for).toBe(owner)
    await main.mesh.remove(phoneId)
    liveSent = 0
    clock += LIVE_EVERY
    await main.mesh.round()
    expect(liveSent).toBe(0)
    expect(await main.local('live_targets', {}, null)).toEqual([])
    await refused(main.local('live_ask', { p_device: phoneId, p_user: owner, p_refresh: true }, null), 'mesh_unknown')
    await phone.meshDevice!.round()
    expect(phone.meshDevice!.removed).toBe(true)
  })
})
