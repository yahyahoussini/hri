// Promotions by date and loyalty points, as the database applies them. The moment of each sale is frozen
// (hri.sale_at), so every check holds whatever the day and the hour the tests run.
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { booksAgree, freshDb, makeShop, refused, sale, sql, uuid, type Shop } from './helpers'

let db: PGlite
let s: Shop
let sardines: string
const TZ = 'Africa/Casablanca'
const cash = (amount: number) => ({ payments: [{ method: 'cash', amount }] })
const prices = (r: any) => r.lines.map((l: any) => Number(l.unit_price))

/** Freezes the moment of the next sales: a local time of the shop, like '2030-03-04 19:00'. */
async function at(local: string | null) {
  if (local === null) await sql(db, `select set_config('hri.sale_at', '', false)`)
  else await sql(db, `select set_config('hri.sale_at', ($1::timestamp at time zone '${TZ}')::text, false)`, [local])
}
async function replay(on: boolean) {
  await sql(db, `select set_config('hri.sale_replay', $1, false)`, [on ? 'on' : ''])
}
async function points(customer: string): Promise<number> {
  return (await sql(db, 'select points from hri.customers where id = $1', [customer]))[0].points
}

// March 2030: the 4th is a Monday, the 9th a Saturday.
const TEA_PROMO = { name: 'Thé -10 % en soirée', starts_on: '2030-03-01', ends_on: '2030-03-10', from_time: '18:00', to_time: '21:00',
  days: [1, 2, 3, 4, 5], scope: 'products', kind: 'percent', value: 10 }
let teaPromo: string
let threeForTwo: string

beforeAll(async () => {
  db = await freshDb()
  s = await makeShop(db)
  sardines = (await s.gerant('upsert_product', { p_org: s.org, p_product: { name: 'Sardines 125 g', price_detail: 6, price_demi_gros: 5.5,
    cost_price: 3, vat_rate: 20, opening_stock: { warehouse_id: s.warehouse, qty: 200 } } })).id
}, 120_000)

afterEach(async () => { await at(null); await replay(false) })

describe('promotions: who and what', () => {
  it('are made by the owner and the gérant, not by a caissier', async () => {
    await refused(s.caissier('list_promotions', { p_org: s.org }), 'forbidden')
    await refused(s.caissier('save_promotion', { p_org: s.org, p_promo: { ...TEA_PROMO, product_ids: [s.products.tea] } }), 'forbidden')
    teaPromo = (await s.gerant('save_promotion', { p_org: s.org, p_promo: { ...TEA_PROMO, product_ids: [s.products.tea] } })).id
    const list = await s.gerant('list_promotions', { p_org: s.org })
    expect(list[0]).toMatchObject({ id: teaPromo, kind: 'percent', from_time: '18:00', to_time: '21:00', days: [1, 2, 3, 4, 5], levels: ['detail'] })
    expect(list[0].products.map((p: any) => p.name)).toEqual(['Thé vert 200 g'])
  })

  it('refuses what makes no sense', async () => {
    const p = (x: object) => s.gerant('save_promotion', { p_org: s.org, p_promo: { ...TEA_PROMO, product_ids: [s.products.tea], ...x } })
    await refused(p({ ends_on: '2030-02-01' }), 'promo_bad_dates')
    await refused(p({ starts_on: 'demain' }), 'promo_bad_dates')
    await refused(p({ to_time: '17:00' }), 'promo_bad_hours')
    await refused(p({ to_time: null }), 'promo_bad_hours')
    await refused(p({ days: [0, 8] }), 'promo_bad_days')
    await refused(p({ value: 95 }), 'promo_bad_value')
    await refused(p({ product_ids: [] }), 'promo_no_product')
    await refused(p({ name: ' ' }), 'name_required')
    await refused(p({ kind: 'x_for_y', buy_qty: 3, pay_qty: 2, product_ids: [s.products.tea, s.products.sugar] }), 'promo_one_product')
    await refused(p({ kind: 'x_for_y', buy_qty: 3, pay_qty: 2, product_ids: [s.products.lentils] }), 'promo_one_product')
    await refused(p({ kind: 'x_for_y', buy_qty: 2, pay_qty: 2 }), 'promo_bad_x_for_y')
    await refused(p({ kind: 'price', value: 16 }), 'promo_bad_value')
    await refused(p({ scope: 'all', kind: 'price', value: 12 }), 'promo_one_product')
  })

  it('under the cost: said before saving, and saved only by the owner who says so', async () => {
    // Oil costs 15 and sells 18: 3 for 2 puts it at 12.
    const oil = { name: 'Huile 3 pour 2', starts_on: '2030-03-01', ends_on: '2030-03-31', scope: 'products', product_ids: [s.products.oil], kind: 'x_for_y', buy_qty: 3, pay_qty: 2 }
    const dry = await s.gerant('save_promotion', { p_org: s.org, p_promo: { ...oil, dry_run: true } })
    expect(dry.effect).toMatchObject({ count: 1, under: 1 })
    expect(dry.owner_only).toBe(true)
    expect(dry.effect.items[0]).toMatchObject({ before: 18, after: 12, under_cost: true, cost: 15 })
    await refused(s.gerant('save_promotion', { p_org: s.org, p_promo: { ...oil, confirm_below_cost: true } }), 'promo_below_cost_owner')
    await refused(s.owner('save_promotion', { p_org: s.org, p_promo: oil }), 'promo_below_cost')
    const ok = await s.owner('save_promotion', { p_org: s.org, p_promo: { ...oil, confirm_below_cost: true } })
    expect(ok.below_cost).toBe(true)
    // Never used, it can go for good.
    await s.owner('delete_promotion', { p_org: s.org, p_id: ok.id })
    // Sardines cost 3 and sell 6: 3 for 2 stays above the cost, the gérant saves it.
    threeForTwo = (await s.gerant('save_promotion', { p_org: s.org, p_promo: { name: 'Sardines 3 pour 2', starts_on: '2030-03-01', ends_on: '2030-03-31',
      scope: 'products', product_ids: [sardines], kind: 'x_for_y', buy_qty: 3, pay_qty: 2 } })).id
  })
})

describe('the price of a line, at the moment of the sale', () => {
  it('follows the dates, the hours and the days, whatever the clock says', async () => {
    const tea = [{ product_id: s.products.tea, qty: 1 }]
    await at('2030-03-04 19:00')                                     // Monday evening
    expect(prices(await s.caissier('create_sale', sale(s, tea, cash(13.5))))).toEqual([13.5])
    await at('2030-03-04 20:59')
    expect(prices(await s.caissier('create_sale', sale(s, tea, cash(13.5))))).toEqual([13.5])
    await at('2030-03-04 21:00')                                     // the end hour is not included
    expect(prices(await s.caissier('create_sale', sale(s, tea, cash(15))))).toEqual([15])
    await at('2030-03-04 17:59')
    expect(prices(await s.caissier('create_sale', sale(s, tea, cash(15))))).toEqual([15])
    await at('2030-03-09 19:00')                                     // a Saturday
    expect(prices(await s.caissier('create_sale', sale(s, tea, cash(15))))).toEqual([15])
    await at('2030-03-11 19:00')                                     // over (a Monday)
    expect(prices(await s.caissier('create_sale', sale(s, tea, cash(15))))).toEqual([15])
    await at('2030-02-25 19:00')                                     // not yet (a Monday)
    expect(prices(await s.caissier('create_sale', sale(s, tea, cash(15))))).toEqual([15])
  })

  it('shows on the ticket, with what it took off', async () => {
    await at('2030-03-05 18:30')
    const r = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 2 }, { product_id: s.products.oil, qty: 1 }], cash(45)))
    expect(r.lines[0]).toMatchObject({ promo_id: teaPromo, promo_name: 'Thé -10 % en soirée', promo_kind: 'percent' })
    expect(Number(r.lines[0].promo_saving)).toBe(3)
    expect(Number(r.lines[0].list_price)).toBe(15)
    expect(r.lines[1].promo_id).toBeNull()
    expect(Number(r.promo_saving)).toBe(3)
    expect(Number(r.total)).toBe(45)
  })

  it('holds to its price levels: détail only, unless it says more', async () => {
    await at('2030-03-04 19:00')
    const f = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { customer_id: s.customers.fatima, ...cash(14) }))
    expect(prices(f)).toEqual([14])
    expect(f.lines[0].promo_id).toBeNull()
    await s.gerant('save_promotion', { p_org: s.org, p_promo: { id: teaPromo, ...TEA_PROMO, product_ids: [s.products.tea], levels: ['detail', 'demi_gros'] } })
    const g = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { customer_id: s.customers.fatima, ...cash(12.6) }))
    expect(prices(g)).toEqual([12.6])
    await s.gerant('save_promotion', { p_org: s.org, p_promo: { id: teaPromo, ...TEA_PROMO, product_ids: [s.products.tea] } })
  })

  it('works out 3 for 2 on the line: every third one is free', async () => {
    await at('2030-03-20 10:00')
    const two = await s.caissier('create_sale', sale(s, [{ product_id: sardines, qty: 2 }], cash(12)))
    expect(Number(two.total)).toBe(12)
    expect(two.lines[0].promo_id).toBeNull()
    const three = await s.caissier('create_sale', sale(s, [{ product_id: sardines, qty: 3 }], cash(12)))
    expect(Number(three.total)).toBe(12)
    expect(three.lines[0]).toMatchObject({ promo_id: threeForTwo, promo_kind: 'x_for_y', buy_qty: 3, pay_qty: 2 })
    expect(Number(three.lines[0].unit_price)).toBe(6)
    expect(Number(three.lines[0].promo_free)).toBe(6)
    const seven = await s.caissier('create_sale', sale(s, [{ product_id: sardines, qty: 7 }], cash(30)))
    expect(Number(seven.total)).toBe(30)                              // 7 × 6 = 42, two free: 30
    expect(Number(seven.lines[0].promo_saving)).toBe(12)
    await booksAgree(s)
  })

  it('never stacks two reductions: the cheapest legal price wins', async () => {
    await s.gerant('upsert_product', { p_org: s.org, p_product: { id: s.products.tea, name: 'Thé vert 200 g', price_detail: 15, price_demi_gros: 14,
      price_gros: 13.5, demi_gros_from: 6, gros_from: 12 } })
    await at('2030-03-04 19:00')
    // 6 teas earn the demi-gros price (14); the promotion gives 13.5 at the détail price: 13.5, not 14 × 0.9.
    const six = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 6 }], cash(81)))
    expect(prices(six)).toEqual([13.5])
    expect(six.lines[0].promo_id).toBe(teaPromo)
    // 12 earn the gros price (13.5), as low as the promotion: 13.5, never 13.5 × 0.9.
    const twelve = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 12 }], cash(162)))
    expect(prices(twelve)).toEqual([13.5])
    // A wholesale customer keeps his own price; the promotion (détail only) does not lower it further.
    const omar = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { customer_id: s.customers.omar, ...cash(13.5) }))
    expect(prices(omar)).toEqual([13.5])
    expect(omar.lines[0].promo_id).toBeNull()
    await s.gerant('upsert_product', { p_org: s.org, p_product: { id: s.products.tea, name: 'Thé vert 200 g', price_detail: 15, price_demi_gros: 14,
      price_gros: 13.5, demi_gros_from: null, gros_from: null } })
  })

  it('keeps the promotion over a higher price typed by hand, and a lower one is a price change', async () => {
    await at('2030-03-04 19:00')
    const t = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1, unit_price: 14 }], cash(13.5)))
    expect(prices(t)).toEqual([13.5])
    expect(t.lines[0].promo_id).toBe(teaPromo)
    const e = await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1, unit_price: 12 }], cash(12))), 'approval_required')
    expect(e.detail.permissions).toEqual(['sales.price_override'])
    const g = await s.gerant('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1, unit_price: 12 }], cash(12)))
    expect(prices(g)).toEqual([12])
    expect(g.lines[0].promo_id).toBeNull()                            // one reduction only: the price typed
    expect(Number(g.lines[0].promo_saving)).toBe(0)
  })

  it('refuses a till price that does not match the promotion of the moment', async () => {
    await at('2030-03-04 22:00')                                     // the promotion is over for the evening
    const e = await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1, unit_price: 13.5 }], cash(13.5))), 'approval_required')
    expect(e.detail.permissions).toEqual(['sales.price_override'])
    await at('2030-03-20 10:00')
    // 3 for 2 makes 12 for three: a till asking 9 (3 × 3) is a price change …
    await refused(s.caissier('create_sale', sale(s, [{ product_id: sardines, qty: 3, unit_price: 3 }], cash(9))), 'approval_required')
    // … while 4 each (12 in all) is what the promotion gives anyway: the promotion stays, nothing to approve.
    const same = await s.caissier('create_sale', sale(s, [{ product_id: sardines, qty: 3, unit_price: 4 }], cash(12)))
    expect(Number(same.total)).toBe(12)
    expect(same.lines[0].promo_id).toBe(threeForTwo)
  })

  it('a stopped promotion stops at once; tickets already sold keep theirs', async () => {
    await at('2030-03-06 19:00')
    await refused(s.caissier('stop_promotion', { p_org: s.org, p_id: teaPromo }), 'forbidden')
    // A promotion that sold cannot be taken away for good: the reports keep its name.
    await refused(s.gerant('delete_promotion', { p_org: s.org, p_id: teaPromo }), 'promo_used')
    const copy = await s.gerant('save_promotion', { p_org: s.org, p_promo: { ...TEA_PROMO, name: 'Copie', product_ids: [s.products.oil] } })
    await s.gerant('stop_promotion', { p_org: s.org, p_id: copy.id })
    expect(prices(await s.caissier('create_sale', sale(s, [{ product_id: s.products.oil, qty: 1 }], cash(18))))).toEqual([18])
    const list = await s.gerant('list_promotions', { p_org: s.org })
    expect(list.find((p: any) => p.id === copy.id).state).toBe('stopped')
    expect(list.find((p: any) => p.id === teaPromo).used.tickets).toBeGreaterThan(3)
  })
})

describe('an annex sale recorded later at the main till', () => {
  it('keeps the price the annex charged while the promotion was on, though it is over now', async () => {
    const stopped = (await s.gerant('save_promotion', { p_org: s.org, p_promo: { name: 'Huile 16', starts_on: '2030-04-01', ends_on: '2030-04-02',
      scope: 'products', product_ids: [s.products.oil], kind: 'price', value: 16 } })).id
    await s.gerant('stop_promotion', { p_org: s.org, p_id: stopped })
    // Stopped before the moment of the sale: the till's price is refused …
    await at('2030-04-01 10:00')
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.oil, qty: 1, unit_price: 16, promo_id: stopped }], cash(16))), 'approval_required')
    // … the sale made at the annex while it was on keeps it, though it is stopped and over now.
    await sql(db, `update hri.promotions set stopped_at = '2030-04-01 12:00+00' where id = $1`, [stopped])
    await replay(true)
    const r = await s.caissier('create_sale', sale(s, [{ product_id: s.products.oil, qty: 1, unit_price: 16, promo_id: stopped }], cash(16)))
    expect(prices(r)).toEqual([16])
    expect(r.lines[0].promo_id).toBe(stopped)
    expect(Number(r.lines[0].promo_saving)).toBe(2)
  })

  it('keeps an annex 3 for 2; a free part the promotion did not give at that moment is a price change', async () => {
    await at('2030-03-31 20:00')
    await replay(true)
    const r = await s.caissier('create_sale', sale(s, [{ product_id: sardines, qty: 3, unit_price: 6, promo_id: threeForTwo, promo_free: 6 }], cash(12)))
    expect(Number(r.total)).toBe(12)
    expect(r.lines[0].promo_id).toBe(threeForTwo)
    await at('2030-04-15 20:00')
    await refused(s.caissier('create_sale', sale(s, [{ product_id: sardines, qty: 3, unit_price: 6, promo_id: threeForTwo, promo_free: 6 }], cash(12))), 'approval_required')
  })

  it('cannot be asked for from the API', async () => {
    // Without the program's own setting, a till's price is checked against the moment of the sale.
    await at('2030-03-04 22:00')
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1, unit_price: 13.5, promo_id: teaPromo }], cash(13.5))), 'approval_required')
  })
})

describe('loyalty points', () => {
  it('are off by default; the owner alone sets them', async () => {
    expect((await s.caissier('loyalty_settings', { p_org: s.org })).enabled).toBe(false)
    await s.owner('adjust_points', { p_org: s.org, p_customer: s.customers.ahmed, p_points: 10, p_note: 'Carte papier' })
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 1 }], { customer_id: s.customers.ahmed, points_used: 10, ...cash(8) })), 'loyalty_off')
    await refused(s.gerant('set_loyalty', { p_org: s.org, p_settings: { enabled: true, dh_per_point: 10, point_value: 0.1, min_use: 50 } }), 'forbidden')
    await refused(s.owner('set_loyalty', { p_org: s.org, p_settings: { enabled: true, dh_per_point: 0, point_value: 0.1, min_use: 50 } }), 'loyalty_bad_value')
    const on = await s.owner('set_loyalty', { p_org: s.org, p_settings: { enabled: true, dh_per_point: 10, point_value: 0.1, min_use: 50 } })
    expect(on).toMatchObject({ enabled: true, min_use: 50 })
    await refused(s.gerant('adjust_points', { p_org: s.org, p_customer: s.customers.ahmed, p_points: 10, p_note: 'Cadeau' }), 'forbidden')
    await refused(s.owner('adjust_points', { p_org: s.org, p_customer: s.customers.ahmed, p_points: 10, p_note: '' }), 'reason_required')
  })

  it('are earned on what is paid for at the détail price, not on credit', async () => {
    await at('2030-05-06 10:00')
    const before = await points(s.customers.ahmed)
    const r = await s.caissier('create_sale', sale(s, [{ product_id: sardines, qty: 9 }], { customer_id: s.customers.ahmed, ...cash(54) }))
    expect(r.points_earned).toBe(5)                                   // 54 DH: 5 points
    expect(r.points_balance).toBe(before + 5)
    // 54 DH, 24 paid and 30 on credit: 24 DH earn 2 points.
    const c = await s.gerant('create_sale', sale(s, [{ product_id: sardines, qty: 9 }], { customer_id: s.customers.ahmed, ...cash(24) }))
    expect(c.points_earned).toBe(2)
    // A demi-gros customer buys at the wholesale price: nothing.
    const f = await s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 20 }], { customer_id: s.customers.fatima, ...cash(150) }))
    expect(f.points_earned).toBe(0)
    // A walk-in has no card.
    expect((await s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 20 }], cash(160)))).points_earned).toBe(0)
    await booksAgree(s)
  })

  it('are used at the payment, as money off, within the rules', async () => {
    await at('2030-05-06 10:00')
    await s.owner('adjust_points', { p_org: s.org, p_customer: s.customers.ahmed, p_points: 200, p_note: 'Bienvenue' })
    const had = await points(s.customers.ahmed)
    const buy = (n: number, pay: number) => s.caissier('create_sale', sale(s, [{ product_id: sardines, qty: 9 }], { customer_id: s.customers.ahmed, points_used: n, ...cash(pay) }))
    await refused(buy(30, 54), 'points_below_minimum')
    await refused(buy(had + 1, 54), 'points_not_enough')
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 1 }], { points_used: 100, ...cash(8) })), 'points_need_customer')
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 1 }], { customer_id: s.customers.ahmed, points_used: 100, ...cash(8) })), 'points_too_many')
    const r = await buy(120, 42)
    expect(r).toMatchObject({ points_used: 120 })
    expect(Number(r.points_value)).toBe(12)
    expect(Number(r.total)).toBe(42)                                   // 54 − 12
    expect(Number(r.discount_total)).toBe(0)                           // not a cashier's discount: no code needed
    expect(r.points_earned).toBe(4)                                    // earned on the 42 paid
    expect(r.points_balance).toBe(had - 120 + 4)
    const lines = await sql(db, 'select sum(net_total) as n from hri.sale_lines where sale_id = $1', [r.id])
    expect(Number(lines[0].n)).toBe(42)
    await booksAgree(s)
  })

  it('come back with a void and with a return', async () => {
    await at('2030-05-06 10:00')
    const start = await points(s.customers.ahmed)
    const r = await s.gerant('create_sale', sale(s, [{ product_id: sardines, qty: 6 }, { product_id: s.products.sugar, qty: 5 }],
      { customer_id: s.customers.ahmed, points_used: 100, ...cash(66) }))
    expect(r.points_earned).toBe(6)
    expect(await points(s.customers.ahmed)).toBe(start - 100 + 6)
    // Part of the ticket back: as much of the points.
    await s.gerant('create_sale_return', { p_org: s.org, p_return: { client_uuid: uuid(), sale_id: r.id, register_id: s.register,
      lines: [{ sale_line_id: r.lines[0].id, qty: 6 }], refund: 'cash' } })
    const [back] = await sql(db, 'select points_back_used, points_back_earned from hri.sales where id = $1', [r.id])
    expect(back.points_back_used).toBe(47)                             // 36 of 76: 47 of the 100 used
    expect(back.points_back_earned).toBe(3)
    expect(await points(s.customers.ahmed)).toBe(start - 100 + 6 + 47 - 3)
    // The rest back: every point as before the ticket.
    await s.gerant('create_sale_return', { p_org: s.org, p_return: { client_uuid: uuid(), sale_id: r.id, register_id: s.register,
      lines: [{ sale_line_id: r.lines[1].id, qty: 5 }], refund: 'cash' } })
    expect(await points(s.customers.ahmed)).toBe(start)
    // A voided ticket: the same.
    const v = await s.gerant('create_sale', sale(s, [{ product_id: sardines, qty: 3 }], { customer_id: s.customers.ahmed, points_used: 50, ...cash(13) }))
    expect(await points(s.customers.ahmed)).toBe(start - 50 + 1)
    await s.gerant('void_sale', { p_org: s.org, p_sale_id: v.id, p_reason: 'Erreur' })
    expect(await points(s.customers.ahmed)).toBe(start)
    const card = await s.caissier('customer_points', { p_org: s.org, p_customer: s.customers.ahmed })
    expect(card.points).toBe(start)
    expect(card.history.map((h: any) => h.kind).slice(0, 4)).toEqual(['void', 'earn', 'use', 'return'])
    expect(card.history.reduce((a: number, h: any) => a + h.points, 0)).toBe(start)
    expect(card.history[0].balance_after).toBe(start)
    await booksAgree(s)
  })

  it('a walk-in gets a card from a phone number, at the till', async () => {
    const a = await s.caissier('loyalty_card', { p_org: s.org, p_phone: '06 12 34 56 78' })
    expect(a).toMatchObject({ new: true, phone: '0612345678', price_level: 'detail', points: 0 })
    const b = await s.caissier('loyalty_card', { p_org: s.org, p_phone: '0612345678', p_name: 'Autre' })
    expect(b).toMatchObject({ id: a.id, new: false })
    // The customer already known by that number.
    expect((await s.caissier('loyalty_card', { p_org: s.org, p_phone: '0600000001' })).id).toBe(s.customers.ahmed)
    await refused(s.caissier('loyalty_card', { p_org: s.org, p_phone: '12' }), 'bad_phone')
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'sales.loyalty_card', p_allowed: false })
    await refused(s.caissier('loyalty_card', { p_org: s.org, p_phone: '0612345679' }), 'forbidden')
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'sales.loyalty_card', p_allowed: true })
  })
})

describe('the till and the report', () => {
  it('the till gets the promotions and the loyalty settings', async () => {
    const t = await s.caissier('till_promos', { p_org: s.org })
    expect(t.timezone).toBe(TZ)
    expect(t.loyalty).toMatchObject({ enabled: true, min_use: 50, can_card: true })
    expect(t.promotions.map((p: any) => p.id)).toContain(teaPromo)
  })

  it('the sales report says what the promotions and the points gave away, promotion by promotion', async () => {
    const rep = await s.owner('period_report', { p_org: s.org, p_kind: 'day' })
    const pr = rep.sales.promos
    expect(Number(pr.saving)).toBeGreaterThan(0)
    const tea = pr.by_promo.find((x: any) => x.id === teaPromo)
    expect(tea.name).toBe('Thé -10 % en soirée')
    expect(Number(tea.saving)).toBeGreaterThan(0)
    expect(pr.by_promo.reduce((a: number, x: any) => a + Number(x.saving), 0)).toBeCloseTo(Number(pr.saving), 2)
    expect(Number(pr.points.worth)).toBeGreaterThan(0)
  })
})
