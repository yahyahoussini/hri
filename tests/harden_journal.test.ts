// The journal of sensitive actions as a chain: each line sealed with the one before it, by the database.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { heal } from '../src/lib/guard/heal'
import { freshDb, makeShop, refused, sale, sql, type Shop } from './helpers'

let db: PGlite
let s: Shop
let other: Shop

const check = async (org = s.org) => (await sql<{ r: any }>(db, 'select hri.audit_check($1) as r', [org]))[0].r
const lines = async (org = s.org) => sql<{ id: number; seal: string | null }>(db, 'select id, seal from hri.audit_log where org_id = $1 order by id', [org])
const write = (org: string, action: string, data: unknown = null) => sql(db, `select hri.audit($1, $2, 'organization', $1, $3)`, [org, action, JSON.stringify(data)])

beforeAll(async () => {
  db = await freshDb()
  s = await makeShop(db, { openTill: true })
  other = await makeShop(db)
  for (let i = 0; i < 6; i++) await write(s.org, 'team.test_line', { n: i })
}, 120_000)
afterAll(async () => { await db.close() })

describe('the chain', () => {
  it('seals every new line, shop by shop, and the whole chain checks', async () => {
    const all = await lines()
    expect(all.length).toBeGreaterThan(6)
    expect(all.every((l) => /^[0-9a-f]{64}$/.test(l.seal ?? ''))).toBe(true)
    expect(new Set(all.map((l) => l.seal)).size).toBe(all.length)
    expect(await check()).toMatchObject({ ok: true, lines: all.length, broken_id: null })
    expect(await check(other.org)).toMatchObject({ ok: true })
    // Another shop's lines do not take part in this shop's chain.
    await write(other.org, 'team.test_line')
    expect(await check()).toMatchObject({ ok: true, lines: all.length })
  })

  it('gives the chain’s end as a short code that changes with each new line', async () => {
    const a = (await check()).last_code
    expect(a).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}$/)
    expect((await sql(db, 'select hri.audit_last_code($1) as c', [s.org]))[0].c).toBe(a)
    await write(s.org, 'team.test_line', { n: 99 })
    expect((await check()).last_code).not.toBe(a)
  })

  it('ignores a seal given by whoever writes the line', async () => {
    await sql(db, `insert into hri.audit_log (org_id, action, seal) values ($1, 'team.test_line', 'made-up')`, [s.org])
    const last = (await lines()).at(-1)!
    expect(last.seal).not.toBe('made-up')
    expect(await check()).toMatchObject({ ok: true })
  })

  it('shows a line changed by hand, and where', async () => {
    const target = (await lines())[3]
    const before = (await sql(db, 'select data, created_at from hri.audit_log where id = $1', [target.id]))[0]
    await sql(db, `update hri.audit_log set data = '{"n": 1000}' where id = $1`, [target.id])
    expect(await check()).toMatchObject({ ok: false, broken_id: target.id })
    await sql(db, 'update hri.audit_log set data = $2 where id = $1', [target.id, JSON.stringify(before.data)])
    expect(await check()).toMatchObject({ ok: true })
    // A date moved is a change too.
    await sql(db, `update hri.audit_log set created_at = created_at - interval '1 day' where id = $1`, [target.id])
    expect(await check()).toMatchObject({ ok: false, broken_id: target.id })
    await sql(db, 'update hri.audit_log set created_at = $2 where id = $1', [target.id, before.created_at])
    expect(await check()).toMatchObject({ ok: true })
  })

  it('shows a line removed from the middle, at the line that followed it', async () => {
    const all = await lines()
    await sql(db, 'delete from hri.audit_log where id = $1', [all[4].id])
    expect(await check()).toMatchObject({ ok: false, broken_id: all[5].id })
  })

  it('shows a line slipped in with the sealing switched off', async () => {
    await sql(db, 'select hri.audit_reseal($1)', [s.org])      // the test's own repair of the line removed above
    expect(await check()).toMatchObject({ ok: true })
    await sql(db, 'alter table hri.audit_log disable trigger audit_seal')
    await write(s.org, 'team.test_line', { slipped: true })
    await sql(db, 'alter table hri.audit_log enable trigger audit_seal')
    const last = (await lines()).at(-1)!
    expect(await check()).toMatchObject({ ok: false, broken_id: last.id })
    await sql(db, 'delete from hri.audit_log where id = $1', [last.id])
    expect(await check()).toMatchObject({ ok: true })
  })

  it('the self-healing puts the sealing back when it is dropped', async () => {
    await sql(db, 'drop trigger audit_seal on hri.audit_log')
    const r = await heal(db)
    expect(r.repaired).toContain('hri.audit_log:audit_seal')
    await write(s.org, 'team.test_line')
    expect(await check()).toMatchObject({ ok: true })
  })

  it('gives the lines written before the chain existed their seals, in the migration', async () => {
    await sql(db, 'update hri.audit_log set seal = null')
    expect(await check()).toMatchObject({ ok: false })
    const file = readFileSync(join(__dirname, '../supabase/migrations/20261212000860_seal.sql'), 'utf8')
    const backfill = [...file.matchAll(/do \$\$[\s\S]*?end \$\$;/g)].map((m) => m[0]).find((b) => b.includes('audit_reseal'))!
    await db.exec(backfill)
    expect(await check()).toMatchObject({ ok: true })
    expect(await check(other.org)).toMatchObject({ ok: true })
  })
})

describe('who may read it', () => {
  it('the owner reads the chain’s state; a caissier is refused; the helpers are out of reach', async () => {
    expect(await s.owner('audit_chain', { p_org: s.org })).toMatchObject({ ok: true, last_code: expect.stringMatching(/^[0-9A-F]{4}-[0-9A-F]{4}$/) })
    await refused(s.caissier('audit_chain', { p_org: s.org }), 'forbidden')
    await expect(sql(db, `set role authenticated; select hri.audit_reseal('${s.org}')`)).rejects.toThrow()
    await sql(db, 'reset role')
  })
})

describe('speed', () => {
  it('a sale is not slowed by the sealing', async () => {
    const one = () => s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'cash', amount: 15 }] }))
    const run = async (n: number) => { const t0 = performance.now(); for (let i = 0; i < n; i++) await one(); return (performance.now() - t0) / n }
    await run(5)                                                      // warm up
    await sql(db, 'alter table hri.audit_log disable trigger audit_seal')
    const without = await run(30)
    await sql(db, 'alter table hri.audit_log enable trigger audit_seal')
    const withSeal = await run(30)
    await sql(db, 'select hri.audit_reseal($1)', [s.org])
    // A line of the journal on its own.
    const t0 = performance.now()
    for (let i = 0; i < 200; i++) await write(s.org, 'team.test_line', { i })
    const perLine = (performance.now() - t0) / 200
    process.stdout.write(`[speed] sale without seal ${without.toFixed(2)} ms, with seal ${withSeal.toFixed(2)} ms; one journal line ${perLine.toFixed(2)} ms\n`)
    expect(withSeal).toBeLessThan(without * 1.5 + 5)
    expect(perLine).toBeLessThan(20)
    const t1 = performance.now()
    expect(await check()).toMatchObject({ ok: true })
    process.stdout.write(`[speed] checking ${(await check()).lines} lines: ${(performance.now() - t1).toFixed(1)} ms\n`)
  })
})

describe('the demonstration shop', () => {
  it('moves its dates on purpose, and is whole again once sealed after (the line asked of the integrator)', async () => {
    const { seedDemo } = await import('../src/lib/demoSeed')
    const demo = await freshDb()
    try {
      const { org } = await seedDemo(demo)
      await sql(demo, 'select hri.audit_reseal($1)', [org])
      expect((await sql<{ r: any }>(demo, 'select hri.audit_check($1) as r', [org]))[0].r).toMatchObject({ ok: true })
    } finally {
      await demo.close()
    }
  }, 300_000)
})
