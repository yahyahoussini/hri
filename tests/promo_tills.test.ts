// Promotions and points on an annex till: the copy the main till sends carries them, the annex prices a line as
// the main till does, and the main till recording the annex's sale later keeps the price and the promotion the
// annex gave, though the promotion is over by then. Two databases, each loaded as the installed program loads it
// (the shared migrations, then the local files), talking through the very letters the program sends.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { callAs } from '../src/lib/pgrpc'
import { freshDb, makeShop, sql, uuid, type Shop } from './helpers'

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const TZ = 'Africa/Casablanca'

async function installed(): Promise<PGlite> {
  const db = await freshDb()
  for (const f of readdirSync(join(root, 'db')).filter((x) => /^local_1\d\d_.*\.sql$/.test(x)).sort()) await db.exec(readFileSync(join(root, 'db', f), 'utf8'))
  return db
}
/** Runs one of the program's own functions (schema hri_local) as the person signed in. */
async function local(db: PGlite, user: string | null, text: string, params: unknown[] = []) {
  await sql(db, `select set_config('request.jwt.claims', $1, false)`, [user ? JSON.stringify({ sub: user }) : ''])
  return (await sql(db, text, params))[0]
}

let main: PGlite
let annex: PGlite
let s: Shop
let device: string
let register: string
let sardines: string
let teaPromo: string
let threeForTwo: string
/** Freezes the moment the next sales are priced at: a local time of the shop, or back to the clock. */
async function at(db: PGlite, local: string | null) {
  if (local === null) await sql(db, `select set_config('hri.sale_at', '', false)`)
  else await sql(db, `select set_config('hri.sale_at', ($1::timestamp at time zone '${TZ}')::text, false)`, [local])
}

/** The annex puts what it did in its outbox; its sales are dated `when` (a sale made back then). */
async function collect(when: string) {
  await local(annex, null, 'select hri_local.mesh_collect($1)', [s.org])
  await sql(annex, `update hri_local.mesh_outbox set body = jsonb_set(body, '{at}', to_jsonb(($1::timestamp at time zone '${TZ}'))), made_at = ($1::timestamp at time zone '${TZ}')
                     where kind = 'sale' and (body->>'at')::timestamptz > now() - interval '1 day'`, [when])
}

beforeAll(async () => {
  main = await installed()
  annex = await installed()
  s = await makeShop(main)
  await sql(main, 'update hri.organizations set max_registers = 3 where id = $1', [s.org])
  sardines = (await s.gerant('upsert_product', { p_org: s.org, p_product: { name: 'Sardines 125 g', price_detail: 6, cost_price: 3,
    opening_stock: { warehouse_id: s.warehouse, qty: 100 } } })).id
  // Early January: the evening tea at -10 %, and sardines 3 for 2. Both over long before the test runs.
  teaPromo = (await s.gerant('save_promotion', { p_org: s.org, p_promo: { name: 'Thé du soir', starts_on: '2026-01-01', ends_on: '2026-01-10',
    from_time: '18:00', to_time: '21:00', scope: 'products', product_ids: [s.products.tea], kind: 'percent', value: 10 } })).id
  threeForTwo = (await s.gerant('save_promotion', { p_org: s.org, p_promo: { name: 'Sardines 3 pour 2', starts_on: '2026-01-01', ends_on: '2026-01-10',
    scope: 'products', product_ids: [sardines], kind: 'x_for_y', buy_qty: 3, pay_qty: 2 } })).id
  await s.owner('set_loyalty', { p_org: s.org, p_settings: { enabled: true, dh_per_point: 10, point_value: 0.1, min_use: 50 } })
  await s.owner('adjust_points', { p_org: s.org, p_customer: s.customers.ahmed, p_points: 200, p_note: 'Carte papier' })
  const added = await local(main, s.ownerId, `select hri_local.mesh_add($1, $2, 'annex', 'Caisse comptoir') as r`, [s.org, uuid()])
  device = added.r.id
  register = added.r.register_id
}, 180_000)

describe('an annex till', () => {
  it('gets the promotions, the loyalty settings and the cards\' points with its copy', async () => {
    const snap = (await local(main, null, 'select hri_local.mesh_snapshot($1, $2) as r', [s.org, device])).r
    expect(snap.promo.promotions.map((p: any) => p.id).sort()).toEqual([teaPromo, threeForTwo].sort())
    expect(snap.promo.loyalty).toMatchObject({ enabled: true, min_use: 50 })
    await local(annex, null, 'select hri_local.mesh_apply($1)', [snap])
    expect((await sql(annex, 'select count(*)::int as n from hri.promotions'))[0].n).toBe(2)
    expect((await sql(annex, 'select points from hri.customers where id = $1', [s.customers.ahmed]))[0].points).toBe(200)
    expect((await sql(annex, 'select enabled from hri.loyalty'))[0].enabled).toBe(true)
  })

  it('sells at the promotion of its moment, with the points used, and the main till records it as it was', async () => {
    const sell = (args: Record<string, unknown>) => callAs(annex, s.caissierId, 'authenticated', 'create_sale', args)
    await callAs(annex, s.caissierId, 'authenticated', 'open_cash_session', { p_org: s.org, p_register: register, p_opening_float: 0 })
    await at(annex, '2026-01-05 19:30')                                 // a Monday evening, while both promotions ran
    const r: any = await sell({ p_org: s.org, p_sale: { client_uuid: uuid(), register_id: register, customer_id: s.customers.ahmed, points_used: 100,
      lines: [{ product_id: s.products.tea, qty: 2 }, { product_id: sardines, qty: 3 }], payments: [{ method: 'cash', amount: 29 }] } })
    expect(r.lines.map((l: any) => [Number(l.unit_price), Number(l.promo_free), l.promo_id])).toEqual([[13.5, 0, teaPromo], [6, 6, threeForTwo]])
    expect(Number(r.total)).toBe(29)                                      // 27 + 12 − 10 (100 points)
    expect(r.points_earned).toBe(2)
    await at(annex, null)
    // The sale belongs to that evening at the annex: its letter says so.
    await collect('2026-01-05 19:30')

    // Before the main till has it, a new copy keeps the annex's own sale on the card.
    const fresh = (await local(main, null, 'select hri_local.mesh_snapshot($1, $2) as r', [s.org, device])).r
    await local(annex, null, 'select hri_local.mesh_apply($1)', [fresh])
    expect((await sql(annex, 'select points from hri.customers where id = $1', [s.customers.ahmed]))[0].points).toBe(200 - 100 + 2)

    // The letter carries the price, the promotion and the free part of each line, and the points used.
    const letters = (await local(annex, null, 'select hri_local.mesh_pending() as r')).r.letters
    const letter = letters.find((l: any) => l.kind === 'sale')
    expect(letter.body.sale.points_used).toBe(100)
    expect(letter.body.sale.lines[1]).toMatchObject({ promo_id: threeForTwo, promo_free: 6, unit_price: 6 })

    // Months later, the main till records it: both promotions are over, the annex's prices stand.
    await local(main, null, 'select hri_local.mesh_receive($1, $2, $3)', [s.org, device, JSON.stringify(letters)])
    const done = (await local(main, null, 'select hri_local.mesh_process($1) as r', [s.org])).r
    expect(done).toMatchObject({ done: letters.length, failed: 0 })
    const [kept] = await sql(main, 'select id, total, approved_by, points_used, points_earned, created_at from hri.sales where client_uuid = $1', [letter.body.sale.client_uuid])
    expect(Number(kept.total)).toBe(29)
    expect(kept.approved_by).toBeNull()                                   // nothing to approve: the prices were those of that evening
    expect(kept.points_used).toBe(100)
    const lines = await sql(main, 'select unit_price, promo_id, promo_free, promo_saving from hri.sale_lines where sale_id = $1 order by line_no', [kept.id])
    expect(lines.map((l: any) => [Number(l.unit_price), l.promo_id, Number(l.promo_free), Number(l.promo_saving)]))
      .toEqual([[13.5, teaPromo, 0, 3], [6, threeForTwo, 6, 6]])
    expect((await sql(main, 'select points from hri.customers where id = $1', [s.customers.ahmed]))[0].points).toBe(200 - 100 + kept.points_earned)
    const ledger = await sql(main, `select kind, created_at from hri.points_ledger where sale_id = $1 order by id`, [kept.id])
    expect(ledger.map((x: any) => x.kind)).toEqual(['use', 'earn'])
    expect(ledger.every((x: any) => new Date(x.created_at).getTime() === new Date(kept.created_at).getTime())).toBe(true)
    // The report of that day counts what the promotions gave.
    const rep = await s.owner('period_report_range', { p_org: s.org, p_from: '2026-01-05', p_to: '2026-01-05' })
    expect(Number(rep.sales.promos.saving)).toBe(9)
    expect(rep.sales.promos.by_promo.map((x: any) => [x.name, Number(x.saving)])).toEqual([['Sardines 3 pour 2', 6], ['Thé du soir', 3]])
    expect(rep.sales.promos.points).toMatchObject({ used: 100, tickets: 1 })
  })

  it('a price the promotion did not give at that moment is recorded as a price change', async () => {
    await at(annex, '2026-01-05 22:00')                                  // after the tea's hours
    const r: any = await callAs(annex, s.gerantId, 'authenticated', 'create_sale', { p_org: s.org, p_sale: { client_uuid: uuid(), register_id: register,
      lines: [{ product_id: s.products.tea, qty: 1, unit_price: 13.5 }], payments: [{ method: 'cash', amount: 13.5 }] } })
    await at(annex, null)
    expect(r.lines[0].promo_id).toBeNull()
    await collect('2026-01-05 22:00')
    const letters = (await local(annex, null, 'select hri_local.mesh_pending() as r')).r.letters
    await local(main, null, 'select hri_local.mesh_receive($1, $2, $3)', [s.org, device, JSON.stringify(letters)])
    expect((await local(main, null, 'select hri_local.mesh_process($1) as r', [s.org])).r).toMatchObject({ failed: 0 })
    const [{ client_uuid }] = await sql(annex, 'select client_uuid from hri.sales where id = $1', [r.id])
    const [mine] = await sql(main, `select s.id, s.total, s.approved_by, l.promo_id from hri.sales s join hri.sale_lines l on l.sale_id = s.id
                                     where s.client_uuid = $1`, [client_uuid])
    expect(Number(mine.total)).toBe(13.5)
    expect(mine.promo_id).toBeNull()
    // A gérant may change a price: nothing to approve, but the journal keeps it as a price change.
    expect(mine.approved_by).toBeNull()
    const journal = await sql(main, `select data from hri.audit_log where action = 'sale.exception' and entity_id = $1`, [mine.id])
    expect(journal[0].data.needs).toContain('sales.price_override')
  })
})
