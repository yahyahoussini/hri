// The sales of a period by price level, as the database counts them: a line at the level it was sold at (its
// own, earned by the quantity or chosen on the line; otherwise the ticket's), to the dirham, and what each
// level cost only for those who may see the profit.
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { booksAgree, freshDb, makeShop, sale, sql, type Shop } from './helpers'

let db: PGlite
let s: Shop
const cash = (amount: number) => ({ payments: [{ method: 'cash', amount }] })
const today = async () => (await sql<{ d: string }>(db, 'select hri.shop_today($1)::text as d', [s.org]))[0].d

beforeAll(async () => {
  db = await freshDb()
  s = await makeShop(db)
  // Tea: 15 détail, 14 demi-gros from 6, 13,50 gros from 12. It costs 11; sugar costs 6, oil 15.
  await s.gerant('upsert_product', { p_org: s.org, p_product: { id: s.products.tea, name: 'Thé vert 200 g', price_detail: 15, price_demi_gros: 14, price_gros: 13.5, demi_gros_from: 6, gros_from: 12 } })
  // 1. A neighbour: a sugar and an oil, détail.
  await s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 1 }, { product_id: s.products.oil, qty: 1 }], cash(26)))
  // 2. Six teas: the demi-gros price by itself.
  await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 6 }], cash(84)))
  // 3. A shopkeeper with no card: the whole ticket at the gros price, chosen at the till.
  await s.gerant('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 10 }, { product_id: s.products.tea, qty: 2 }], { price_level: 'gros', ...cash(97) }))
  // 4. One ticket, two prices: a sugar at détail and twelve teas that earn the gros price.
  await s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 1 }, { product_id: s.products.tea, qty: 12 }], cash(170)))
  // 5. A customer whose card says gros.
  await s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 1 }], { customer_id: s.customers.omar, ...cash(7) }))
}, 120_000)

describe('the sales of a period by price level', () => {
  it('counts each line at the level it was sold at, to the dirham', async () => {
    const r = await s.owner('period_report', { p_org: s.org, p_kind: 'day', p_day: await today() })
    expect(r.sales.by_level).toEqual([
      { level: 'detail', total: 34, lines: 3, tickets: 2, cost: 27 },        // 8 + 18 + 8, bought 6 + 15 + 6
      { level: 'demi_gros', total: 84, lines: 1, tickets: 1, cost: 66 },     // 6 × 14, bought 6 × 11
      { level: 'gros', total: 266, lines: 4, tickets: 3, cost: 220 },        // 70 + 27 + 162 + 7, bought 60 + 22 + 132 + 6
    ])
    // The three levels add up to the sales of the day, and their costs to the cost of what was sold.
    expect(r.sales.by_level.reduce((n: number, x: any) => n + x.total, 0)).toBe(r.headline.sales_total)
    expect(r.sales.by_level.reduce((n: number, x: any) => n + x.cost, 0)).toBe(r.headline.cost)
    await booksAgree(s)
  })

  it('keeps what each level cost from a reader who may not see the profit', async () => {
    const r = await s.gerant('period_report', { p_org: s.org, p_kind: 'day', p_day: await today() })
    expect(r.can_see_profit).toBe(false)
    expect(r.sales.by_level).toEqual([
      { level: 'detail', total: 34, lines: 3, tickets: 2 },
      { level: 'demi_gros', total: 84, lines: 1, tickets: 1 },
      { level: 'gros', total: 266, lines: 4, tickets: 3 },
    ])
    expect(JSON.stringify(r.sales.by_level)).not.toContain('cost')
  })

  it('always answers the three levels, in their order, and leaves a cancelled ticket out', async () => {
    const day = await today()
    const before = (await s.owner('period_report_range', { p_org: s.org, p_from: '2020-01-01', p_to: '2020-01-31' })).sales.by_level
    expect(before).toEqual([
      { level: 'detail', total: 0, lines: 0, tickets: 0, cost: 0 },
      { level: 'demi_gros', total: 0, lines: 0, tickets: 0, cost: 0 },
      { level: 'gros', total: 0, lines: 0, tickets: 0, cost: 0 },
    ])
    const extra = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 6 }], cash(84)))
    expect((await s.owner('period_report', { p_org: s.org, p_kind: 'day', p_day: day })).sales.by_level[1]).toMatchObject({ total: 168, tickets: 2 })
    await sql(db, `update hri.sales set status = 'voided', voided_at = now() where id = $1`, [extra.id])
    expect((await s.owner('period_report', { p_org: s.org, p_kind: 'day', p_day: day })).sales.by_level[1]).toMatchObject({ total: 84, tickets: 1 })
  })

  it('reads a report kept before the levels were counted without failing', async () => {
    const [old] = await sql<{ r: any }>(db, `select hri.report_seen('{"headline":{"cost":1,"margin":2},"sales":{"by_family":[]}}'::jsonb, false, false) as r`)
    expect(old.r.sales).toEqual({ by_family: [] })
    const [full] = await sql<{ r: any }>(db, `select hri.report_seen('{"headline":{"cost":1},"sales":{"by_level":[{"level":"gros","total":5,"cost":4}]}}'::jsonb, true, true) as r`)
    expect(full.r.sales.by_level).toEqual([{ level: 'gros', total: 5, cost: 4 }])
  })
})
