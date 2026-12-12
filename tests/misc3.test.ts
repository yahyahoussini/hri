// Round 3 fixes (misc3) in the database and in plain functions: payments in the journal, Arabic amounts.
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { freshDb, makeShop, sale, sql, uuid, type Shop } from './helpers'

let db: PGlite
let s: Shop
beforeAll(async () => {
  db = await freshDb()
  s = await makeShop(db, { openTill: true })
}, 120_000)

describe('1. a customer payment writes a journal line', () => {
  it('one line per payment, with who, customer, amount, method and receipt; the chain stays intact', async () => {
    const { id } = await s.gerant('upsert_customer', { p_org: s.org, p_customer: { name: 'Hanout Brahim', credit_limit: 5000, opening_balance: 300 } })
    await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 2 }], { customer_id: id }))
    const before = (await sql(db, `select count(*)::int as n from hri.audit_log where org_id = $1 and action = 'customer.payment'`, [s.org]))[0].n
    const p = await s.caissier('record_customer_payment', { p_org: s.org, p_payment: { client_uuid: uuid(), customer_id: id, amount: 120, method: 'cash', register_id: s.register } })
    const rows = await sql(db, `select user_id, entity, entity_id, data from hri.audit_log where org_id = $1 and action = 'customer.payment' order by id`, [s.org])
    expect(rows.length).toBe(before + 1)
    const last = rows.at(-1)
    expect(last.user_id).toBe(s.caissierId)
    expect(last.entity).toBe('customer_payment')
    expect(last.entity_id).toBe(p.payment_id)
    expect(last.data).toMatchObject({ customer: 'Hanout Brahim', customer_id: id, amount: 120, method: 'cash' })
    expect(String(last.data.receipt_no)).toMatch(/\S/)

    // An effet is named as such; a repeated call (same client_uuid) writes nothing more.
    const c = uuid()
    const call = { p_org: s.org, p_payment: { client_uuid: c, customer_id: id, amount: 50, method: 'effet', effet: { number: 'LCN-1', due_date: '2027-02-01' } } }
    await s.caissier('record_customer_payment', call)
    await s.caissier('record_customer_payment', call)
    const after = await sql(db, `select data from hri.audit_log where org_id = $1 and action = 'customer.payment' order by id`, [s.org])
    expect(after.length).toBe(before + 2)
    expect(after.at(-1).data.method).toBe('effet')

    const chain = (await sql(db, 'select hri.audit_check($1) as r', [s.org]))[0].r
    expect(chain).toMatchObject({ ok: true, broken_id: null })
    // The journal the screen reads lists it, newest first.
    const list = await s.owner('list_audit', { p_org: s.org, p_limit: 5 })
    expect(list[0].action).toBe('customer.payment')
  })
})

describe('3. the demonstration shop’s journal', () => {
  it('gives each line the time of its event, lists newest first, and the chain reads intact', async () => {
    const { seedDemo } = await import('../src/lib/demoSeed')
    const ddb = await freshDb()
    const demo = await seedDemo(ddb)
    const owner = demo.users[0]
    const { as } = await import('./helpers')
    const list: Array<{ action: string; created_at: string; data: any }> = await as(ddb, owner.id)('list_audit', { p_org: demo.org, p_limit: 500 })
    const times = list.map((l) => Date.parse(l.created_at))
    for (let i = 1; i < times.length; i++) expect(times[i]).toBeLessThanOrEqual(times[i - 1])
    // Not all stamped with the minute the demo was made: they span weeks.
    expect(times[0] - times.at(-1)!).toBeGreaterThan(20 * 86400000)
    const loss = list.find((l) => l.action === 'stock.loss' && l.data.reason === 'breakage')!
    expect(Date.now() - Date.parse(loss.created_at)).toBeGreaterThan(3 * 86400000)
    expect(list.at(-1)!.action).toBe('org.created')
    expect((await sql(ddb, 'select hri.audit_check($1) as r', [demo.org]))[0].r).toMatchObject({ ok: true })
    await ddb.close()
  }, 200_000)
})

describe('9. the bar that says a report is ready', () => {
  it('names the day: today, yesterday, or an older date, in the three languages', async () => {
    const { readyHead } = await import('../src/screens/reports/Watcher')
    const { translate } = await import('../src/lib/i18n')
    for (const lang of ['fr', 'ar', 'en'] as const) {
      const t = (k: string, v?: Record<string, string | number>) => translate(lang, k, v) ?? k
      const date = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/')
      expect(readyHead('day', '2026-12-12', '2026-12-12', t, date, true)).toBe(t('watch.ready.day'))
      expect(readyHead('day', '2026-12-11', '2026-12-12', t, date, true)).toBe(t('watch.ready_yesterday'))
      expect(readyHead('day', '2026-12-01', '2026-12-12', t, date, false)).toBe(t('watch.ready_on', { date: '01/12/2026' }))
      // Across a month's turn too.
      expect(readyHead('day', '2026-11-30', '2026-12-01', t, date, true)).toBe(t('watch.ready_yesterday'))
      expect(readyHead('week', '2026-12-06', '2026-12-12', t, date, false)).toBe(t('watch.waiting'))
      expect(readyHead('month', '2026-11-30', '2026-12-01', t, date, true)).toBe(t('watch.ready.month'))
    }
    expect(translate('fr', 'watch.ready_yesterday')).toBe('Le rapport d’hier est prêt')
  })
})

describe('10. the example server files in deploy/', () => {
  const read = (f: string) => readFileSync(new URL(`../deploy/${f}`, import.meta.url), 'utf8')
  it('nginx keeps the usual list of types before adding wasm, and leaves /.well-known/ reachable', () => {
    const n = read('nginx.conf')
    const servers = n.split(/^server \{/m).slice(1)
    for (const block of servers.filter((b) => b.includes('types {'))) {
      expect(block.indexOf('include mime.types;')).toBeGreaterThan(-1)
      expect(block.indexOf('include mime.types;')).toBeLessThan(block.indexOf('types {'))
    }
    expect(n).not.toMatch(/location ~ \/\\\. \{/)
    const hidden = [...n.matchAll(/location ~ (\S+) \{ deny all; \}/g)].map((m) => new RegExp(m[1]))
    expect(hidden.length).toBe(2)
    for (const re of hidden) {
      expect(re.test('/.well-known/acme-challenge/abc')).toBe(false)
      expect(re.test('/.env')).toBe(true)
      expect(re.test('/.git/config')).toBe(true)
    }
    expect(n).toContain('/.well-known/acme-challenge/')
  })
  it('Caddy and Apache do not block /.well-known/ either; only example names and addresses', () => {
    expect(read('Caddyfile')).toContain('not path /.well-known/*')
    expect(read('apache.htaccess')).toContain('AddType application/wasm .wasm')
    for (const f of ['nginx.conf', 'Caddyfile', 'apache.htaccess']) {
      const names = [...read(f).matchAll(/\b[a-z0-9-]+\.(?:ma|com|net|org|fr)\b/g)].map((m) => m[0])
      for (const x of names) expect(x).toMatch(/(^|\.)example\.ma$/)
    }
  })
})
