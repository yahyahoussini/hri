// The demo shop shows the orders to suppliers (Achats › Commandes): two suppliers with products to order, an order
// sent to the Grossiste by WhatsApp and waiting for its goods, a draft for Distribution Atlas, the usual suppliers on
// the products, and the dashboard's "À commander". The demo is made of whole past days, so this holds whatever the
// weekday or the hour the test runs at.
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, freshDb, sql } from './helpers'
import { seedDemo, type DemoInfo } from '../src/lib/demoSeed'

let db: PGlite
let demo: DemoInfo
let gerant: ReturnType<typeof as>
beforeAll(async () => {
  db = await freshDb()
  demo = await seedDemo(db)
  gerant = as(db, demo.users[1].id)
}, 180_000)

describe('the demo’s orders to suppliers', () => {
  it('has two suppliers with products to order, at least one of them under its alert level', async () => {
    const o = await gerant('reorder_overview', { p_org: demo.org })
    const named = (name: string) => o.suppliers.find((x: any) => x.name === name)
    const central = named('Grossiste Central Derb Omar')
    const atlas = named('Distribution Atlas')
    expect(Number(central.suggested), 'Grossiste: products to order').toBeGreaterThan(0)
    expect(Number(atlas.suggested), 'Atlas: products to order').toBeGreaterThan(0)
    expect(o.alert_suppliers, 'the dashboard’s "À commander"').toBeGreaterThan(0)
    // Every suggested line has a quantity, whole packs when it has a pack, and an amount at its last price.
    for (const sup of [central, atlas]) {
      const r = await gerant('reorder_suggest', { p_org: demo.org, p_supplier: sup.id })
      const lines = (r.lines as any[]).filter((l) => l.suggested)
      expect(lines.length, sup.name).toBe(Number(sup.suggested))
      for (const l of lines) {
        expect(Number(l.qty), l.name).toBeGreaterThan(0)
        if (l.pack) expect(Number(l.qty), l.name).toBe(Number(l.packs) * Number(l.pack.units))
        expect(Number(l.amount), l.name).toBeCloseTo(Number(l.qty) * Number(l.unit_cost), 2)
      }
    }
  })

  it('has one order sent by WhatsApp and waiting, and one draft', async () => {
    const list = await gerant('list_supplier_orders', { p_org: demo.org })
    expect(list.map((x: any) => [x.supplier_name, x.status]).sort()).toEqual([['Distribution Atlas', 'draft'], ['Grossiste Central Derb Omar', 'sent']])
    const year = Number((await sql(db, `select extract(year from hri.shop_today($1))::int as y`, [demo.org]))[0].y)
    expect(list.map((x: any) => x.number).sort()).toEqual([`BC-${year}-0001`, `BC-${year}-0002`])
    const sent = await gerant('get_supplier_order', { p_org: demo.org, p_order: list.find((x: any) => x.status === 'sent').id })
    expect(sent).toMatchObject({ sent_via: 'whatsapp', missing_lines: sent.lines.length })
    expect(sent.lines.map((l: any) => l.name).sort()).toEqual(['Farine 5 kg', 'Sucre pain 2 kg', 'Thé vert 200 g'])
    expect(sent.lines.find((l: any) => l.name === 'Thé vert 200 g').supplier_ref).toBe('GC-TH200')
    expect(sent.shop.name).toBe('Hri Al Baraka')
    // What it brings counts as already ordered.
    const r = await gerant('reorder_suggest', { p_org: demo.org, p_supplier: sent.supplier.id })
    for (const l of sent.lines) expect(Number((r.lines as any[]).find((x) => x.product_id === l.product_id).on_order), l.name).toBe(Number(l.qty))
  })
})
