// Several tills and a phone on one shop's data, end to end and without a network: a main till linked to the real
// server program, an annex till and phones, each a real installed program with its own database. The pairing
// (code once, the licence's limit), the copy each device works from, an annex's sales recorded once at the main
// till (stock, credit, ticket C2-…, its till day), the over-ceiling flag, a phone's count landing in Stock ›
// Inventaire, who may do what, and a removed device cut off.
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readConfig } from '../src/lib/config'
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
let annex: LocalShop
let phone: LocalShop
let org: string
let owner: string
let gerant: string
let caissier: string
let wh: string
let sugar: string
let oil: string
let cust: string
let annexId: string
let phoneId: string
let seen: string[] = []
let jar = ''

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

/** The internet between the devices and the server; every body that crosses it is kept, to look at. */
const net = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input))
  seen.push(String(init?.body ?? ''))
  return app.handle(new Request(url, { method: init?.method, headers: init?.headers, body: init?.body as string | undefined }), `198.51.100.${(seen.length % 200) + 1}`)
}) as typeof fetch

const config = () => readConfig({ mode: 'local', storage: 'memory', licencePublicKeys: [publicKey], server: `${URL0}/` })
async function newComputer(): Promise<LocalShop> {
  remember('hri.device', null)                  // each program gets its own computer's code
  const s = await openLocalShop(config())
  s.link!.fetcher = net
  return s
}
const q = <T = any>(s: LocalShop, text: string, params: unknown[] = []) => sql<T>(s.db, text, params)
const num = (v: unknown) => Number(v)

/** The new device types the code while the main till's screen looks for it (every 2 s in the program). */
async function pairWith(dev: LocalShop, kind: 'annex' | 'phone', name: string, code?: string) {
  const p = code ? null : await main.mesh.openPairing()
  return joinShop(dev, code ?? p!.code, kind, name, { sleep: async () => { await main.mesh.pollPairing() } })
}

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
  sugar = (await main.rpc('upsert_product', { p_org: org, p_product: { name: 'Sucre en morceaux 1 kg', price_detail: 9, price_demi_gros: 8.5, price_gros: 8, opening_stock: { warehouse_id: wh, qty: 100 } } })).id
  oil = (await main.rpc('upsert_product', { p_org: org, p_product: { name: 'Huile de table 1 L', price_detail: 18, opening_stock: { warehouse_id: wh, qty: 40 } } })).id
  await main.rpc('upsert_barcode', { p_org: org, p_product: oil, p_barcode: '6111000000017' }).catch(() => null)
  cust = (await main.rpc('upsert_customer', { p_org: org, p_customer: { name: 'Épicerie Atlas', credit_limit: 100 } })).id
  annex = await newComputer()
  phone = await newComputer()
}, 300_000)

afterAll(async () => { await Promise.all([main?.close(), annex?.close(), phone?.close()]) })

describe('pairing', () => {
  it('the main till runs on the seller\'s licence for 3 tills, made for its own computer', () => {
    expect(main.link!.linked).toBe(true)
    expect(main.licenceInUse).toMatchObject({ tills: 3, device: main.device })
    expect(main.mesh.unavailable).toBeNull()
  })

  it('only the owner or a gérant shows a code', async () => {
    main.setUser(caissier)
    await refused(main.mesh.openPairing(), 'mesh_not_allowed')
    await refused(main.mesh.list(), 'mesh_not_allowed')
    main.setUser(gerant)
    const p = await main.mesh.openPairing()
    expect(p.code).toMatch(/^\d\d \d\d \d\d \d\d \d\d$/)
    main.mesh.closePairing()
    main.setUser(owner)
  })

  it('a code typed wrong pairs nothing and is used up', async () => {
    const p = await main.mesh.openPairing()
    const digits = p.code.replace(/ /g, '')
    const wrong = digits.slice(0, 4) + String((Number(digits.slice(4)) + 1) % 1_000_000).padStart(6, '0')
    expect(await pairWith(annex, 'annex', 'Caisse comptoir', wrong)).toEqual({ ok: false, problem: 'wrong_code' })
    // the right code now finds nothing: one code, one try
    expect(await joinShop(annex, p.code, 'annex', 'Caisse comptoir')).toEqual({ ok: false, problem: 'unknown_code' })
    expect((await main.mesh.list()).devices).toHaveLength(0)
    expect(annex.meshDevice).toBeNull()
  })

  it('pairs an annex till: it gets its own till C2, and the server only ever carried sealed bytes', async () => {
    seen = []
    const r = await pairWith(annex, 'annex', 'Caisse comptoir')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    annexId = r.self.id
    expect(r.self).toMatchObject({ role: 'annex', code: 'C2', number: 2, main_device: main.device, shop: 'Hri Nour' })
    expect(main.mesh.lastError).toBeNull()
    await annex.meshDevice!.round()
    expect(annex.meshDevice!.lastError).toBeNull()
    expect(annex.org).toBe(org)
    // the copy: products with three prices, stock, customers, people (PINs only as kept: salted hashes)
    expect(num((await q(annex, `select price_gros from hri.products where id = $1`, [sugar]))[0].price_gros)).toBe(8)
    expect(num((await q(annex, `select qty from hri.stock_levels where product_id = $1`, [sugar]))[0].qty)).toBe(100)
    expect(await q(annex, `select name, credit_limit from hri.customers`)).toEqual([{ name: 'Épicerie Atlas', credit_limit: '100.00' }])
    expect((await annex.people()).map((p) => p.full_name).sort()).toEqual(['Hassan', 'Salma', 'Youssef'])
    // only its own till is open for selling there
    expect(await q(annex, `select code from hri.registers where is_active`)).toEqual([{ code: 'C2' }])
    // the licence: the main till's code, checked against the main till's computer, works on the annex
    expect(annex.licenceInUse).toMatchObject({ device: main.device, tills: 3 })
    expect(annex.hold).toBeNull()
    // nothing readable crossed the server
    const wire = seen.join('\n')
    for (const word of ['Sucre', 'Atlas', 'Salma', 'Youssef', 'Hri Nour', '8.5']) expect(wire).not.toContain(word)
    const kept = JSON.stringify((await pg.query(`select * from platform.mesh_letters`)).rows) + JSON.stringify((await pg.query(`select * from platform.mesh_devices`)).rows)
    for (const word of ['Sucre', 'Atlas', 'Salma', r.self.token, r.self.key]) expect(kept).not.toContain(word)
  })

  it('pairs a phone, then refuses a third device past the licence (3 tills = the main till and two more)', async () => {
    const r = await pairWith(phone, 'phone', '')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    phoneId = r.self.id
    expect(r.self).toMatchObject({ role: 'phone', name: 'Téléphone 1', code: null })
    await phone.meshDevice!.round()
    expect(phone.org).toBe(org)
    expect(await q(phone, `select count(*)::int as n from hri.customers`)).toEqual([{ n: 0 }])          // a phone gets no customers
    const extra = await newComputer()
    try {
      expect(await pairWith(extra, 'phone', 'Téléphone 2')).toEqual({ ok: false, problem: 'limit', max: 2 })
      expect(extra.meshDevice).toBeNull()
    } finally { await extra.close() }
    const list = await main.mesh.list()
    expect(list.room).toEqual({ max: 2, used: 2, tills: 3 })
    expect(list.devices.map((d) => [d.kind, d.name])).toEqual([['annex', 'Caisse comptoir'], ['phone', 'Téléphone 1']])
  })
})

describe('an annex till', () => {
  let session: string
  let reg: string
  const firstSale = uuid()

  it('sells from its copy, as a caissier with a PIN, ticket C2-…; a gérant\'s PIN works there too', async () => {
    expect((await annex.signIn(caissier, '3333')).ok).toBe(true)
    const m = (await annex.rpc<any>('my_context')).memberships[0]
    reg = m.registers[0].id
    expect(m.registers.map((r: any) => r.code)).toEqual(['C2'])
    session = (await annex.rpc('open_cash_session', { p_org: org, p_register: reg, p_opening_float: 100 })).session_id
    const s1 = await annex.rpc('create_sale', { p_org: org, p_sale: { client_uuid: firstSale, register_id: reg, lines: [{ product_id: sugar, qty: 3 }], payments: [{ method: 'cash', amount: 30 }] } })
    expect(s1.ticket_code).toBe('C2-000001')
    // a discount above the cashier's ceiling needs a gérant: her PIN, as the main till keeps it, is checked on the annex
    const sale2 = { client_uuid: uuid(), register_id: reg, discount: 10, lines: [{ product_id: sugar, qty: 10 }], payments: [{ method: 'cash', amount: 80 }] }
    await refused(annex.rpc('create_sale', { p_org: org, p_sale: sale2 }), 'approval_required')
    expect((await annex.rpc('request_approval', { p_org: org, p_approver: gerant, p_pin: '9999', p_permissions: ['sales.discount'], p_for: { act: 'create_sale', discount_pct: 12 } })).ok).toBe(false)
    const ok = await annex.rpc('request_approval', { p_org: org, p_approver: gerant, p_pin: '2222', p_permissions: ['sales.discount'], p_for: { act: 'create_sale', discount_pct: 12 } })
    expect(ok.ok).toBe(true)
    const s2 = await annex.rpc('create_sale', { p_org: org, p_sale: { ...sale2, approval_id: ok.approval_id } })
    expect(s2).toMatchObject({ ticket_code: 'C2-000002', total: 80 })
    // a credit sale inside the customer's ceiling, as the annex sees it
    await annex.rpc('create_sale', { p_org: org, p_sale: { client_uuid: uuid(), register_id: reg, customer_id: cust, lines: [{ product_id: oil, qty: 4 }], payments: [{ method: 'cash', amount: 2 }] } })
    expect(num((await q(annex, `select balance from hri.customers where id = $1`, [cust]))[0].balance)).toBe(70)
  })

  it('does at the annex only what an annex does: the rest is for the main till', async () => {
    await refused(annex.rpc('upsert_product', { p_org: org, p_product: { name: 'Thé vert 200 g', price_detail: 12 } }), 'mesh_main_only')
    await refused(annex.rpc('upsert_customer', { p_org: org, p_customer: { name: 'Hanout Zitoun' } }), 'mesh_main_only')
    await annex.rpc('list_sales', { p_org: org })                                   // reading is fine
  })

  it('keeps its stock and debts right from a copy the main till made before recording its sales', async () => {
    const before = await main.local('mesh_snapshot', { p_org: org, p_device: annexId }, null)
    await annex.meshDevice!.round()                                       // sends its letters; the main till has not looked yet
    expect(annex.meshDevice!.waiting.sales).toBe(3)
    await annex.meshDevice!.apply(before)
    expect(num((await q(annex, `select qty from hri.stock_levels where product_id = $1`, [sugar]))[0].qty)).toBe(87)
    expect(num((await q(annex, `select balance from hri.customers where id = $1`, [cust]))[0].balance)).toBe(70)
  })

  it('is recorded at the main till once, even when sent twice: stock, cash, credit and the ticket numbers', async () => {
    // the main till sells on credit to the same customer meanwhile: 50 of its 100
    const mm = (await main.rpc<any>('my_context')).memberships[0]
    await main.rpc('open_cash_session', { p_org: org, p_register: mm.registers[0].id, p_opening_float: 0 })
    await main.rpc('create_sale', { p_org: org, p_sale: { client_uuid: uuid(), register_id: mm.registers[0].id, customer_id: cust, lines: [{ product_id: oil, qty: 3 }], payments: [{ method: 'cash', amount: 4 }] } })
    // the annex's letters are sent a second time (a lost answer), and the same sale arrives under another number too
    await q(annex, `update hri_local.mesh_outbox set sent_at = null`)
    await annex.meshDevice!.round()
    await main.mesh.round()
    const dup = (await q(main, `select body from hri_local.mesh_inbox where kind = 'sale' order by seq limit 1`))[0].body
    await main.local('mesh_receive', { p_org: org, p_device: annexId, p_letters: [{ seq: 999, kind: 'sale', at: new Date().toISOString(), body: dup }] }, null)
    await main.local('mesh_process', { p_org: org }, null)
    const sales = await q(main, `select ticket_code, total, cashier_id, approved_by from hri.sales s join hri.registers r on r.id = s.register_id where r.code = 'C2' order by ticket_no`)
    expect(sales.map((x) => [x.ticket_code, num(x.total)])).toEqual([['C2-000001', 27], ['C2-000002', 80], ['C2-000003', 72]])
    expect(sales[0].cashier_id).toBe(caissier)
    expect(sales[1].approved_by).toBe(gerant)
    expect(num((await q(main, `select qty from hri.stock_levels where product_id = $1`, [sugar]))[0].qty)).toBe(87)
    expect(num((await q(main, `select qty from hri.stock_levels where product_id = $1`, [oil]))[0].qty)).toBe(33)
    expect(num((await q(main, `select balance from hri.customers where id = $1`, [cust]))[0].balance)).toBe(120)
    // the main till's own tickets go on as before
    expect((await q(main, `select max(ticket_code) as c from hri.sales where ticket_code like 'C1-%'`))[0].c).toBe('C1-000001')
    // the till day C2 is open at the main till with the annex's float, and its cash is there
    const day = (await q(main, `select s.opening_float, s.status from hri.cash_sessions s join hri.registers r on r.id = s.register_id where r.code = 'C2'`))
    expect(day).toEqual([{ opening_float: '100.00', status: 'open' }])
    const list = await main.mesh.list()
    expect(list.devices[0]).toMatchObject({ waiting: 0, failed: [] })
  })

  it('flags for the owner the annex credit sale that took the customer over the ceiling', async () => {
    const list = await main.mesh.list()
    expect(list.flags).toHaveLength(1)
    expect(list.flags[0]).toMatchObject({ kind: 'over_limit', device: 'Caisse comptoir', data: { ticket: 'C2-000003', customer: 'Épicerie Atlas', credit_limit: 100, balance: 120 } })
    main.setUser(caissier)
    await refused(main.mesh.flagSeen(list.flags[0].id), 'mesh_not_allowed')
    main.setUser(owner)
    await main.mesh.flagSeen(list.flags[0].id)
    expect((await main.mesh.list()).flags).toHaveLength(0)
  })

  it('then takes the new copy: its figures are the main till\'s again', async () => {
    await annex.meshDevice!.round()
    expect(annex.meshDevice!.waiting.n).toBe(0)
    expect(num((await q(annex, `select qty from hri.stock_levels where product_id = $1`, [oil]))[0].qty)).toBe(33)
    expect(num((await q(annex, `select balance from hri.customers where id = $1`, [cust]))[0].balance)).toBe(120)
  })

  it('takes cash out and closes its day; the main till does the same with its till C2', async () => {
    annex.setUser(gerant)
    await annex.rpc('cash_in_out', { p_org: org, p_session: session, p_kind: 'cash_out', p_amount: 20, p_note: 'Monnaie pour la caisse 1' })
    annex.setUser(caissier)
    // Counted note by note at the annex, as the till does it, with 100 DH kept for tomorrow.
    await annex.rpc('close_cash_session_counted', { p_org: org, p_session: session, p_note: null,
      p_count: { detail: [{ value: 100, count: 1 }, { value: 50, count: 1 }, { value: 20, count: 2 }], counted: 190, keep: 100 } })
    await annex.meshDevice!.round()
    await main.mesh.round()
    const day = (await q(main, `select s.status, s.counted_cash, s.closed_by, (select sum(amount) from hri.cash_movements m where m.cash_session_id = s.id and m.kind = 'cash_out') as out
      from hri.cash_sessions s join hri.registers r on r.id = s.register_id where r.code = 'C2'`))
    expect(day).toEqual([{ status: 'closed', counted_cash: '190.00', closed_by: caissier, out: '-20.00' }])
    const kept = await q(main, `select s.kept_float, s.count_detail from hri.cash_sessions s join hri.registers r on r.id = s.register_id where r.code = 'C2'`)
    expect(kept[0].kept_float).toBe('100.00')
    expect(kept[0].count_detail).toEqual([{ value: 100, count: 1, amount: 100 }, { value: 50, count: 1, amount: 50 }, { value: 20, count: 2, amount: 40 }])
    expect((await main.mesh.list()).devices[0].failed).toEqual([])
  })
})

describe('a phone', () => {
  it('shows the three prices and the stock of a product, found by name or by its code', async () => {
    await phone.meshDevice!.round()
    expect((await phone.signIn(caissier, '3333')).ok).toBe(true)
    const r = await phone.rpc<any>('phone_lookup', { p_org: org, p_q: 'sucre' })
    expect(r.products).toHaveLength(1)
    expect(r.products[0]).toMatchObject({ name: 'Sucre en morceaux 1 kg', price_detail: 9, price_demi_gros: 8.5, price_gros: 8 })
    expect(r.products[0].stock[wh]).toBe(87)
    await refused(phone.rpc('create_sale', { p_org: org, p_sale: {} }), 'mesh_main_only')
  })

  it('counts for a gérant or the owner only; the count lands in Stock › Inventaire at the main till', async () => {
    await refused(phone.local('mesh_phone_count', { p_org: org, p_id: uuid(), p_lines: [{ product_id: oil, warehouse_id: wh, counted_qty: 30 }] }), 'mesh_not_allowed')
    phone.setUser(gerant)
    await refused(phone.local('mesh_phone_count', { p_org: org, p_id: uuid(), p_lines: [{ product_id: oil, warehouse_id: wh, counted_qty: -1 }] }), 'bad_value')
    const id = uuid()
    await phone.local('mesh_phone_count', { p_org: org, p_id: id, p_lines: [{ product_id: oil, warehouse_id: wh, counted_qty: 30 }, { product_id: sugar, warehouse_id: wh, counted_qty: 85 }] })
    await phone.local('mesh_phone_count', { p_org: org, p_id: id, p_lines: [{ product_id: oil, warehouse_id: wh, counted_qty: 30 }] })     // a double tap: once
    await phone.meshDevice!.round()
    await main.mesh.round()
    const lines = await q(main, `select d.note, d.status, l.product_id, l.counted_qty, l.updated_by from hri.count_drafts d join hri.count_draft_lines l on l.draft_id = d.id order by l.counted_qty`)
    expect(lines.map((l) => [l.note, l.status, l.product_id, num(l.counted_qty), l.updated_by])).toEqual([
      ['Téléphone 1', 'open', oil, 30, gerant], ['Téléphone 1', 'open', sugar, 85, gerant],
    ])
    // nothing moved in the stock: the gérant reviews and applies the count at the main till
    expect(num((await q(main, `select qty from hri.stock_levels where product_id = $1`, [oil]))[0].qty)).toBe(33)
  })
})

describe('removing a device', () => {
  it('cuts it off at once: the server refuses it, and it says so', async () => {
    main.setUser(caissier)
    await refused(main.mesh.remove(phoneId), 'mesh_not_allowed')
    main.setUser(owner)
    await main.mesh.remove(phoneId)
    await phone.meshDevice!.round()
    expect(phone.meshDevice!.removed).toBe(true)
    expect((await main.mesh.list()).devices.map((d) => d.kind)).toEqual(['annex'])
    expect((await main.mesh.list()).room.used).toBe(1)
    // its place is free again, and erasing the phone leaves it ready to join anew
    await phone.forgetDevice()
    expect(phone.org).toBeNull()
    expect(phone.meshDevice).toBeNull()
  })

  it('the annex removed: what it sends is no longer taken, and its till stops counting once its day is closed', async () => {
    await main.mesh.remove(annexId)
    expect((await q(main, `select is_active from hri.registers where code = 'C2'`))[0].is_active).toBe(false)
    await annex.meshDevice!.round()
    expect(annex.meshDevice!.removed).toBe(true)
    await refused(annex.rpc('create_sale', { p_org: org, p_sale: {} }), 'mesh_main_only')
  })
})
