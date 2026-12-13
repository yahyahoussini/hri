// The shop program and the seller's server together, without a network: a real shop (its own database, its
// own licence checks) talks to the real server program through its link. The seller approves the computer,
// the first code arrives signed, the day's totals show in the seller's follow-up, a payment renews the
// licence by itself, a report is mailed with nobody there, a sealed backup is filed, a cut link stays cut
// until the seller says otherwise, and a stopped licence stops the shop.
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readConfig } from '../src/lib/config'
import { openLocalShop, type LocalShop } from '../src/lib/local/shop'
import { remember } from '../src/lib/local/vault'
import { migrate } from '../backoffice/src/lib/store'
import { makeKey } from '../backoffice/src/lib/signing'
import { ROUNDS, SALT, hashOf, setDay } from '../backoffice/testing/helpers'
import { createApp, type App } from '../server/app'
import { sandboxPay } from '../server/pay'
import type { Mail } from '../server/mail'
import type { WaMessage } from '../server/whatsapp'
import { refused, sql, uuid } from './helpers'

const URL0 = 'https://office.example.ma'
const HOME = '203.0.113.10'
const ELSEWHERE = '198.51.100.7'
const PASS = 'la phrase de signature du vendeur'
const SETUP = 'code-de-mise-en-route-1234'
const PIN = '4826'

const casablanca = (at = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca' }).format(at)
const TODAY = casablanca()
const STARTED = casablanca(new Date(Date.now() - 2 * 86_400_000))

let pg: PGlite
let app: App
let shop: LocalShop
let publicKey: string
let client: string
let ref: string
let jar = ''
let down = false
const calls: string[] = []
const mails: Mail[] = []
const whats: WaMessage[] = []
const pay = sandboxPay('secret-de-test-assez-long', URL0)

/** The seller at his own address, in his back office. */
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

/** What stands in for the internet between the shop and the server. */
const net = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (down) throw new TypeError('network down')
  const url = new URL(String(input))
  calls.push(`${init?.method ?? 'GET'} ${url.pathname.split('/').slice(0, 4).join('/')}`)
  return app.handle(new Request(url, { method: init?.method, headers: init?.headers, body: init?.body as string | undefined }), ELSEWHERE)
}) as typeof fetch

const link = () => shop.link!
const supervision = () => bo('bo_supervision')
const rows = <T = any>(text: string, params: unknown[] = []) => pg.query<T>(text, params).then((r) => r.rows)

beforeAll(async () => {
  setDay(TODAY)
  pg = new PGlite()
  await pg.waitReady
  await migrate(pg)
  app = createApp({
    pg, pay, now: () => Date.now(),
    mailer: { send: async (m) => { mails.push(m) } },
    whatsapp: { name: 'essai', send: async (m) => { whats.push(m); return { id: 'wamid.1' } } },
    settings: { publicUrl: URL0, setupCode: SETUP, adminIps: [HOME], signingPassphrase: PASS },
    files: async () => null,
  })
  await bo('bo_setup_owner', { p_name: 'Le vendeur', p_email: 'vendeur@hri.example', p_salt: SALT, p_iterations: ROUNDS, p_hash: hashOf('a'), p_setup_code: SETUP })
  const key = await makeKey(PASS)
  publicKey = key.publicKey
  await bo('bo_key_save', { p_public_key: publicKey, p_sealed: key.sealed, p_is_demo: false })
  client = (await bo('bo_client_save', { p_client: { shop_name: 'Hri Al Baraka', city: 'Salé', email: 'patron@hri.example' },
    p_contract: { kind: 'monthly', price: 250, started_on: STARTED, grace_days: 5, tills: 1, modules: ['credit', 'stock', 'backup', 'reports'] } })).id
  ref = (await rows<{ ref: string }>(`select ref from platform.clients where id = $1`, [client]))[0].ref

  remember('hri.clock', null)
  shop = await openLocalShop(readConfig({ mode: 'local', storage: 'memory', licencePublicKeys: [publicKey], server: `${URL0}/` }))
  link().fetcher = net
  await shop.createShop({ name: 'Hri Al Baraka', city: 'Salé', phone: '', owner: 'Hassan', pin: PIN })
  await shop.signIn(shop.userId!, PIN)
}, 300_000)

afterAll(async () => { await shop?.close() })

describe('a shop and the seller\'s server', () => {
  it('reads the server\'s address from the settings, and only a plain one', () => {
    expect(shop.config.server).toBe(URL0)
    expect(readConfig({ mode: 'local', server: 'https://user:secret@office.example.ma' }).server).toBeNull()
    expect(readConfig({ mode: 'local', server: 'javascript:alert(1)' }).server).toBeNull()
    expect(readConfig({ mode: 'local', server: 'https://office.example.ma/?x=1' }).server).toBeNull()
    expect(readConfig({ mode: 'local' }).server).toBeNull()
  })

  it('says nothing to the server until the owner has typed the seller\'s reference', async () => {
    const f = await link().visit()
    expect(f.state).toBe('no_ref')
    expect(calls).toEqual([])
    expect(await rows(`select 1 from platform.shop_links`)).toHaveLength(0)
  })

  it('waits for the seller\'s word when he does not know this computer yet', async () => {
    await refused(link().setRef('abc'), 'bad_value')
    // a reference nobody has: the answer is the same "wait", and the seller is asked nothing
    expect((await link().setRef('ZZZZ9999')).state).toBe('waiting')
    expect((await supervision()).requests).toHaveLength(0)
    const f = await link().setRef(ref)
    expect(f.state).toBe('waiting')
    expect(shop.licenceInUse).toBeNull()
    const sup = await supervision()
    expect(sup.requests).toHaveLength(1)
    expect(sup.requests[0]).toMatchObject({ shop_name: 'Hri Al Baraka', device: shop.device, why: 'new_device' })
    // waiting again changes nothing and asks nothing twice
    expect((await link().visit()).state).toBe('waiting')
    expect((await supervision()).requests).toHaveLength(1)
  })

  it('is linked once the seller approves, and its first code arrives signed', async () => {
    const sup = await supervision()
    await bo('bo_link_approve', { p_id: sup.requests[0].id })
    await app.tick()
    expect(await rows(`select 1 from platform.licences where client_id = $1`, [client])).toHaveLength(1)
    const f = await link().visit()
    expect(f).toMatchObject({ state: 'linked', problem: null, shop_name: 'Hri Al Baraka', watch: true, reports: true, backup: true })
    expect(f.contract).toMatchObject({ kind: 'monthly', state: 'active', price: 250, currency: 'MAD', can_pay: true })
    expect(f.last_ok).not.toBeNull()
    expect(shop.licenceInUse).toMatchObject({ kind: 'monthly', device: shop.device, until: f.contract!.paid_until })
    expect(shop.summary!.shop).toMatchObject({ state: 'ok', licence_kind: 'monthly', backup_part: true })
    expect(shop.summary!.licence).toMatchObject({ licence: { client: 'Hri Al Baraka' } })
    // the code is in the journal as arrived from the server, not typed by a person
    const seen = await sql<{ data: any }>(shop.db, `select data from hri.audit_log where action = 'licence.applied' order by id desc limit 1`)
    expect(seen).toHaveLength(1)
    // once the shop runs on it, the server does not send it again
    const before = shop.summary!.licence!.applied_at
    await link().visit()
    expect(shop.summary!.licence!.applied_at).toBe(before)
  })

  it('shows the seller the day\'s totals, and nothing that names a product, a customer or a person', async () => {
    const m = (await shop.rpc<any>('my_context')).memberships[0]
    const product = (await shop.rpc<{ id: string }>('upsert_product', { p_org: shop.org, p_product: { name: 'Sucre Cosumar 1 kg', price_detail: 8, opening_stock: { warehouse_id: m.warehouses[0].id, qty: 1000 } } })).id
    await shop.rpc('open_cash_session', { p_org: shop.org, p_register: m.registers[0].id, p_opening_float: 200 })
    await shop.rpc('create_sale', { p_org: shop.org, p_sale: { client_uuid: uuid(), register_id: m.registers[0].id, lines: [{ product_id: product, qty: 2 }], payments: [{ method: 'cash', amount: 16 }] } })
    await link().visit()
    const sup = await supervision()
    expect(sup.totals).toMatchObject({ linked: 1, online: 1, sales_today: 16, tickets_today: 1 })
    const kept = JSON.stringify(await rows(`select figures from platform.shop_days where client_id = $1 union all select figures from platform.shop_now where client_id = $1`, [client]))
    expect(kept).toContain('sales_total')
    for (const word of ['Sucre', 'Cosumar', 'Hassan', PIN]) expect(kept).not.toContain(word)
    const sent = await shop.local<{ day: string; figures: Record<string, unknown> }>('figures', { p_org: shop.org }, null)
    expect(sent.day).toBe(TODAY)
    expect(Object.keys(sent.figures).sort()).toEqual(['cash_open', 'credit_collected', 'credit_given', 'customers_owe', 'last_sale_at', 'sales_total', 'stock_low', 'stock_out', 'tickets'])
  })

  it('sends no totals once the seller stops watching this shop', async () => {
    await bo('bo_shop_options', { p_client: client, p_options: { watch: false } })
    await link().visit() // learns it
    expect(link().facts.watch).toBe(false)
    await link().visit()
    expect(await rows(`select 1 from platform.shop_days where client_id = $1`, [client])).toHaveLength(0)
    await bo('bo_shop_options', { p_client: client, p_options: { watch: true } })
    await link().visit()
    expect((await supervision()).totals).toMatchObject({ sales_today: 16, tickets_today: 1 })
  })

  it('pays the next month online, and the renewed code follows by itself', async () => {
    const until = shop.licenceInUse!.until!
    const asked = await link().askToPay(1)
    expect(asked).toMatchObject({ amount: 250, currency: 'MAD', periods: 1 })
    expect(asked.from! > until && asked.until! > asked.from!).toBe(true)
    expect(asked.url).toBe(`${URL0}/pay/sandbox/${asked.id}`)
    expect(link().facts.pay).toMatchObject({ id: asked.id })
    const hook = await app.handle(new Request(`${URL0}/pay/hook/sandbox`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: asked.id, amount: 250, sig: await pay.sign(asked.id, 250), token: 'sbx_ok_carte1' }) }), ELSEWHERE)
    expect(hook.status).toBe(200)
    await app.tick()
    const f = await link().visit()
    expect(f.pay).toBeNull()
    expect(f.contract!.paid_until! > until).toBe(true)
    expect(shop.licenceInUse!.until).toBe(f.contract!.paid_until)
    expect(shop.summary!.shop!.state).toBe('ok')
    expect(await rows(`select 1 from platform.payments where client_id = $1`, [client])).toHaveLength(1)
  })

  it('has the day\'s report mailed to the owner with nobody at the keyboard', async () => {
    await shop.rpc('update_org_settings', { p_org: shop.org, p_settings: { report_email: 'patron@hri.example' } })
    // A closing hour before 06:00 ends the day before (a shop that closes after midnight), so "closed two minutes
    // ago" makes today's report due only once it is past 06:00 in the shop. When these tests run in the small hours,
    // the shop is given a time zone where the same date is in the middle of its day.
    await sql(shop.db, `update hri.organizations set timezone = 'Asia/Tokyo' where id = $1 and extract(hour from now() at time zone timezone) < 7`, [shop.org])
    await sql(shop.db, `update hri.organizations set closing_time = date_trunc('minute', (now() at time zone timezone)::time - interval '2 minutes') where id = $1`, [shop.org])
    await link().visit()
    const day = mails.find((x) => x.to === 'patron@hri.example')
    expect(day).toBeTruthy()
    expect(`${day!.subject}\n${day!.text}`).toContain('Hri Al Baraka')
    expect(day!.text).toContain('16')
    const lines = await sql<{ status: string }>(shop.db, `select status from hri.report_outbox where org_id = $1 and channel = 'email'`, [shop.org])
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.every((x) => x.status === 'sent')).toBe(true)
    // the next visits do not mail it again
    const n = mails.length
    await link().visit()
    expect(mails).toHaveLength(n)
    expect((await bo('bo_shop_watch', { p_client: client })).reports.some((x: any) => x.kind === 'day')).toBe(true)
  })

  it('hands the same report for WhatsApp once the seller switches it on for this client', async () => {
    // off for this client: nothing left by WhatsApp, and the shop was not asked for anything more
    expect(link().facts.reports_wa).toBe(false)
    expect(whats).toHaveLength(0)
    await bo('bo_shop_options', { p_client: client, p_options: { report_whatsapp: true, wa_number: '06 11 22 33 44' } })
    const f = await link().visit()
    expect(f.reports_wa).toBe(true)
    // the owner typed no WhatsApp number in the shop: the day's report goes to the number the seller holds
    const n = whats.length
    expect(n).toBeGreaterThanOrEqual(1)
    expect(whats.every((w) => w.to === '212611223344' && w.shop === 'Hri Al Baraka' && w.lang === 'fr')).toBe(true)
    expect(whats[0].brief).toMatch(/^Ventes \S.* · Tickets \d+/)
    expect(whats[0].brief).not.toMatch(/[\n\t]/)
    // handed once: the next visits send nothing more, and the shop remembers which ones went
    await link().visit()
    expect(whats).toHaveLength(n)
    const handed = await sql<{ value: string[] }>(shop.db, `select value from hri_local.meta where key = 'reports_handed'`)
    expect(handed[0].value).toHaveLength(n)
    expect(await sql(shop.db, `select 1 from hri.report_outbox where org_id = $1 and channel = 'whatsapp'`, [shop.org])).toHaveLength(0)
  })

  it('sends by WhatsApp to the number the owner typed in the shop, and marks the report sent there', async () => {
    await shop.rpc('update_org_settings', { p_org: shop.org, p_settings: { report_whatsapp: '0622334455' } })
    await bo('bo_shop_options', { p_client: client, p_options: { wa_number: '' } })
    const year = await shop.rpc<{ id: string }>('archive_report', { p_org: shop.org, p_kind: 'year', p_day: TODAY })
    await sql(shop.db, `select hri.queue_report($1, $2, 'year')`, [shop.org, year.id])
    const before = whats.length
    await link().visit()
    const line = await sql<{ status: string }>(shop.db, `select status from hri.report_outbox where report_id = $1 and channel = 'whatsapp'`, [year.id])
    expect(line).toEqual([{ status: 'sent' }])
    const mine = whats.slice(before)
    expect(mine.every((w) => w.to === '212622334455')).toBe(true)
    // (on the last day of a year, the year's report has already left with the day's)
    if (TODAY.slice(5) !== '12-31') expect(mine).toHaveLength(1)
    const kept = (await bo('bo_shop_watch', { p_client: client })).reports.find((x: any) => x.kind === 'year')
    expect(kept.wa_at).toBeTruthy()
    expect((await bo('bo_shop_watch', { p_client: client })).wa).toEqual({ number: '212622334455', from: 'shop' })
    // switched off again, a new report stays in the shop for the owner's own tap
    await bo('bo_shop_options', { p_client: client, p_options: { report_whatsapp: false } })
    const month = await shop.rpc<{ id: string }>('archive_report', { p_org: shop.org, p_kind: 'month', p_day: TODAY })
    await sql(shop.db, `select hri.queue_report($1, $2, 'month')`, [shop.org, month.id])
    const count = whats.length
    const off = await link().visit()
    expect(off.reports_wa).toBe(false)
    expect(whats).toHaveLength(count)
    expect(await sql<{ status: string }>(shop.db, `select status from hri.report_outbox where report_id = $1 and channel = 'whatsapp'`, [month.id])).toEqual([{ status: 'pending' }])
  })

  it('files a sealed backup at the seller\'s, and never an open one', async () => {
    expect(await shop.autoBackupDue()).toBe(true)
    const open = await shop.autoBackup('asked', net)
    expect(open).toMatchObject({ server: 'needs_passphrase' })
    expect(await rows(`select 1 from platform.backups where client_id = $1`, [client])).toHaveLength(0)
    await shop.setBackupPassphrase('une phrase assez longue')
    const sealed = await shop.autoBackup('asked', net)
    expect(sealed).toMatchObject({ server: 'sent' })
    const filed = await rows<{ file_name: string; sealed: boolean; content: string }>(`select b.file_name, b.sealed, f.content from platform.backups b join platform.backup_files f on f.backup_id = b.id where b.client_id = $1`, [client])
    expect(filed).toHaveLength(1)
    expect(filed[0]).toMatchObject({ file_name: sealed!.name, sealed: true })
    expect(JSON.parse(filed[0].content).data.box).toBe('hri-box-1')
    expect(filed[0].content).not.toContain('une phrase assez longue')
  })

  it('keeps its secret out of the database, so no backup carries it', async () => {
    const kept = await shop.vault.get<{ server: string; secret: string }>('server:link')
    expect(kept!.server).toBe(URL0)
    expect(kept!.secret).toMatch(/^[0-9a-f]{64}$/)
    expect(await sql(shop.db, `select 1 from hri_local.meta where value::text like '%' || $1 || '%'`, [kept!.secret])).toHaveLength(0)
    expect(JSON.stringify(link().facts)).not.toContain(kept!.secret)
    const there = await rows<{ token_hash: string }>(`select token_hash from platform.shop_links where client_id = $1 and revoked_at is null`, [client])
    expect(there).toHaveLength(1)
    expect(there[0].token_hash).not.toBe(kept!.secret)
  })

  it('goes on working when the server cannot be reached', async () => {
    down = true
    const f = await link().visit()
    expect(f).toMatchObject({ state: 'linked', problem: 'unreachable' })
    await expect(link().askToPay(1)).rejects.toMatchObject({ code: 'link_unreachable' })
    const m = (await shop.rpc<any>('my_context')).memberships[0]
    expect(m.org_id ?? shop.org).toBeTruthy()
    down = false
    expect((await link().visit()).problem).toBeNull()
  })

  it('lets only the owner start a payment, change the reference or ask the seller again', async () => {
    const owner = shop.userId!
    const cashier = (await shop.local<{ user_id: string }>('add_person', { p_org: shop.org, p_name: 'Youssef', p_role: 'caissier', p_pin: '3333' })).user_id
    await shop.signIn(cashier, '3333')
    await refused(link().askToPay(1), 'forbidden')
    await refused(link().askAgain(), 'forbidden')
    await refused(link().setRef('ABCD1234'), 'forbidden')
    expect(link().facts.state).toBe('linked')
    expect(shop.setup.client_ref).toBe(ref)
    await shop.signIn(owner, PIN)
  })

  it('stays cut once the seller cuts the link, until he approves it again', async () => {
    const id = (await rows<{ id: string }>(`select id from platform.shop_links where client_id = $1 and revoked_at is null`, [client]))[0].id
    await bo('bo_link_revoke', { p_id: id })
    const f = await link().visit()
    expect(f.state).toBe('refused')
    expect(f).toMatchObject({ watch: false, reports: false, backup: false, pay: null })
    // the shop itself goes on: its licence is on this computer
    expect(shop.summary!.shop!.state).toBe('ok')
    expect(await link().backupDoor()).toBeNull()
    // a refused computer does not knock again by itself
    const n = calls.length
    await link().visit()
    expect(calls).toHaveLength(n)
    const old = (await shop.vault.get<{ secret: string }>('server:link'))!.secret
    const again = await link().askAgain()
    expect(again.state).toBe('waiting')
    expect((await shop.vault.get<{ secret: string }>('server:link'))!.secret).not.toBe(old)
    const sup = await supervision()
    expect(sup.requests).toHaveLength(1)
    expect(sup.requests[0]).toMatchObject({ device: shop.device, why: 'again' })
    await bo('bo_link_approve', { p_id: sup.requests[0].id })
    expect((await link().visit()).state).toBe('linked')
  })

  it('stops the shop when the seller stops its licence', async () => {
    const live = (await rows<{ id: string }>(`select id from platform.licences where client_id = $1 and replaced_by is null`, [client]))[0].id
    expect(shop.licenceInUse!.id).toBe(live)
    await bo('bo_licence_stop', { p_id: live, p_reason: 'unpaid' })
    expect((await app.tick()).list).toBe(true)
    await link().visit()
    expect(shop.summary!.stopped).toMatchObject({ licence_id: live })
    expect(shop.summary!.shop!.state).toBe('suspended')
  })
})
