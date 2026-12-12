// The three prices at the counter, as the database keeps them: التقسيط (détail), نصف الجملة (demi-gros) and
// الجملة (gros). A price by quantity that applies by itself and only ever lowers a price, the ticket's level
// chosen at the till, and the right that goes with it, with the three roles.
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { booksAgree, freshDb, makeShop, refused, sale, sql, type Shop } from './helpers'

let db: PGlite
let s: Shop
const TEA = { name: 'Thé vert 200 g', price_detail: 15, price_demi_gros: 14, price_gros: 13.5 }
const SUGAR = { name: 'Sucre 1 kg', price_detail: 8, price_demi_gros: 7.5, price_gros: 7 }
const prices = (r: any) => r.lines.map((l: any) => Number(l.unit_price))
const levels = async (r: any) => Promise.all(r.lines.map(async (l: any) => (await sql(db, 'select price_level from hri.sale_lines where id = $1', [l.id]))[0].price_level))
const cash = (amount: number) => ({ payments: [{ method: 'cash', amount }] })

beforeAll(async () => {
  db = await freshDb()
  s = await makeShop(db)
}, 120_000)

describe('the price by quantity, on the product', () => {
  it('is set by those who manage the catalogue and read back by the list and by the till', async () => {
    await s.gerant('upsert_product', { p_org: s.org, p_product: { id: s.products.tea, ...TEA, demi_gros_from: 6, gros_from: 12 } })
    const list = await s.gerant('list_products', { p_org: s.org })
    expect(list.find((p: any) => p.id === s.products.tea)).toMatchObject({ demi_gros_from: 6, gros_from: 12 })
    expect(list.find((p: any) => p.id === s.products.oil)).toMatchObject({ demi_gros_from: null, gros_from: null })
    const till = await s.caissier('pos_catalog', { p_org: s.org, p_register: s.register })
    expect(till.products.find((p: any) => p.id === s.products.tea).steps).toEqual({ demi_gros: 6, gros: 12 })
    expect(till.products.find((p: any) => p.id === s.products.oil).steps).toEqual({ demi_gros: null, gros: null })
    await refused(s.caissier('upsert_product', { p_org: s.org, p_product: { id: s.products.tea, ...TEA, gros_from: 2 } }), 'forbidden')
  })

  it('refuses steps that make no sense', async () => {
    await refused(s.gerant('upsert_product', { p_org: s.org, p_product: { id: s.products.tea, ...TEA, demi_gros_from: 12, gros_from: 6 } }), 'price_steps_order')
    await refused(s.gerant('upsert_product', { p_org: s.org, p_product: { id: s.products.tea, ...TEA, demi_gros_from: 0 } }), 'bad_quantity')
    await refused(s.gerant('upsert_product', { p_org: s.org, p_product: { id: s.products.tea, ...TEA, gros_from: -3 } }), 'bad_quantity')
  })

  it('stays as it is when a caller says nothing about it, and goes with its price', async () => {
    await s.gerant('upsert_product', { p_org: s.org, p_product: { id: s.products.tea, ...TEA } })
    let [row] = await sql(db, 'select demi_gros_from, gros_from from hri.products where id = $1', [s.products.tea])
    expect([Number(row.demi_gros_from), Number(row.gros_from)]).toEqual([6, 12])
    // The gros price taken away: its step means nothing any more.
    await s.gerant('upsert_product', { p_org: s.org, p_product: { id: s.products.tea, ...TEA, price_gros: null } });
    [row] = await sql(db, 'select demi_gros_from, gros_from from hri.products where id = $1', [s.products.tea])
    expect([Number(row.demi_gros_from), row.gros_from]).toEqual([6, null])
    await s.gerant('upsert_product', { p_org: s.org, p_product: { id: s.products.tea, ...TEA, demi_gros_from: 6, gros_from: 12 } })
  })

  it('writes a changed step in the journal, like a changed price', async () => {
    const before = (await sql(db, `select count(*)::int as n from hri.audit_log where org_id = $1 and action = 'product.price_changed'`, [s.org]))[0].n
    await s.gerant('upsert_product', { p_org: s.org, p_product: { id: s.products.tea, ...TEA, demi_gros_from: 5, gros_from: 12 } })
    const rows = await sql(db, `select data from hri.audit_log where org_id = $1 and action = 'product.price_changed' order by id desc`, [s.org])
    expect(rows.length).toBe(before + 1)
    expect((rows[0] as any).data).toMatchObject({ steps_from: { demi_gros: 6, gros: 12 }, steps_to: { demi_gros: 5, gros: 12 } })
    await s.gerant('upsert_product', { p_org: s.org, p_product: { id: s.products.tea, ...TEA, demi_gros_from: 6, gros_from: 12 } })
  })
})

describe('the price by quantity, at the till', () => {
  it('gives a caissier the lower price by itself, with nobody to ask', async () => {
    const five = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 5 }], cash(75)))
    expect(prices(five)).toEqual([15])
    expect(await levels(five)).toEqual([null])
    const six = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 6 }], cash(84)))
    expect(prices(six)).toEqual([14])
    expect(await levels(six)).toEqual(['demi_gros'])
    const twelve = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 12 }], cash(162)))
    expect(prices(twelve)).toEqual([13.5])
    expect(await levels(twelve)).toEqual(['gros'])
    expect(Number(twelve.total)).toBe(162)
    expect(twelve.price_level).toBe('detail')                                     // the ticket itself stays a retail ticket
    await booksAgree(s)
  })

  it('counts the whole ticket: two lines of one product, units and sacks together', async () => {
    await s.gerant('upsert_product', { p_org: s.org, p_product: { id: s.products.sugar, ...SUGAR, demi_gros_from: 5, gros_from: 20 } })
    // 10 loose and a sack of 10 make 20: the gros price on both, the sack at its own gros price.
    const r = await s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 10 }, { product_id: s.products.sugar, packaging_id: s.packs.sugarSack, qty: 1 }], cash(138)))
    expect(prices(r)).toEqual([7, 68])
    // 4 and 2 on two lines make 6: demi-gros on both. Another product on the ticket is not touched.
    const two = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 4 }, { product_id: s.products.tea, qty: 2 }, { product_id: s.products.oil, qty: 1 }], cash(102)))
    expect(prices(two)).toEqual([14, 14, 18])
  })

  it('never raises a price: a gros customer keeps the gros price on one piece, and a cheap carton stays cheap', async () => {
    const omar = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { customer_id: s.customers.omar, ...cash(13.5) }))
    expect(prices(omar)).toEqual([13.5])
    // A carton of 12 sold 110 at retail, when 12 loose at the gros price would be 114: the carton keeps 110.
    const { id } = await s.gerant('upsert_product', { p_org: s.org, p_product: { name: 'Savon 400 g', price_detail: 10, price_gros: 9.5, gros_from: 12, track_stock: false,
      packagings: [{ label: 'Carton ×12', units: 12, price_detail: 110 }] } })
    const list = await s.gerant('list_products', { p_org: s.org })
    const carton = list.find((p: any) => p.id === id).packagings[0].id
    const r = await s.caissier('create_sale', sale(s, [{ product_id: id, packaging_id: carton, qty: 1 }], cash(110)))
    expect(prices(r)).toEqual([110])
    const loose = await s.caissier('create_sale', sale(s, [{ product_id: id, qty: 12 }], cash(114)))
    expect(prices(loose)).toEqual([9.5])
  })

  it('still asks for a manager when a caissier types another price, and not when the price typed is the earned one', async () => {
    const ok = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 6, unit_price: 14 }], cash(84)))
    expect(prices(ok)).toEqual([14])
    const e = await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 6, unit_price: 13 }], cash(78))), 'approval_required')
    expect(e.detail.permissions).toEqual(['sales.price_override'])
  })
})

describe('the ticket’s level, chosen at the till', () => {
  it('is a right the three roles hold by default', async () => {
    for (const who of [s.owner, s.gerant, s.caissier]) {
      const ctx = await who('my_context')
      expect(ctx.memberships[0].permissions).toContain('sales.price_level')
    }
  })

  it('sells a walk-in at the gros or the demi-gros price in one choice, and the ticket remembers it', async () => {
    const gros = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }, { product_id: s.products.sugar, qty: 2 }, { product_id: s.products.oil, qty: 1 }],
      { price_level: 'gros', ...cash(45.5) }))
    expect(prices(gros)).toEqual([13.5, 7, 18])                                   // oil has one price only
    expect(gros.price_level).toBe('gros')
    expect(await levels(gros)).toEqual([null, null, null])
    const demi = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { price_level: 'demi_gros', ...cash(14) }))
    expect(prices(demi)).toEqual([14])
    // A customer's card says demi-gros; the till can still choose gros for this ticket.
    const fatima = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { customer_id: s.customers.fatima, price_level: 'gros', ...cash(13.5) }))
    expect(prices(fatima)).toEqual([13.5])
    await refused(s.owner('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { price_level: 'cheap' })), 'bad_value')
    await booksAgree(s)
  })

  it('asks a manager’s code once the owner takes the right from the caissiers; the price by quantity stays', async () => {
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'sales.price_level', p_allowed: false })
    const e = await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { price_level: 'gros', ...cash(13.5) })), 'approval_required')
    expect(e.detail.permissions).toEqual(['sales.price_override'])
    const line = await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1, price_level: 'gros' }], cash(13.5))), 'approval_required')
    expect(line.detail.permissions).toEqual(['sales.price_override'])
    // The customer's own level and the product's own steps need nobody.
    const fatima = await s.caissier('create_sale', sale(s, [{ product_id: s.products.oil, qty: 1 }, { product_id: s.products.tea, qty: 12 }], { customer_id: s.customers.fatima, price_level: 'demi_gros', ...cash(180) }))
    expect(prices(fatima)).toEqual([18, 13.5])
    // The gérant keeps the right.
    const g = await s.gerant('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { price_level: 'gros', ...cash(13.5) }))
    expect(prices(g)).toEqual([13.5])
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'sales.price_level', p_allowed: true })
  })
})
