// Stock & products, the faults found in a real browser, at the database: a count shows the product's own code
// (not its pack's), a second count cannot start over an open one, the overview tells a product low on the
// selling floor while the depot holds it, and a caissier is handed no cost, value or margin anywhere.
import { beforeAll, describe, expect, it } from 'vitest'
import { randomUUID as uuid } from 'node:crypto'
import { freshDb, makeShop, refused, type Shop } from './helpers'

let s: Shop
beforeAll(async () => { s = await makeShop(await freshDb(), { openTill: false }) }, 120_000)

describe('the count sheet', () => {
  it('lists the product’s own code first, the pack’s after it with what it holds', async () => {
    const draft = await s.caissier('start_count_draft', { p_org: s.org, p_draft: { id: uuid(), warehouse_id: s.warehouse } })
    const sheet = await s.caissier('get_count_draft', { p_org: s.org, p_draft: draft.id })
    const sugar = sheet.products.find((p: any) => p.id === s.products.sugar)
    expect(sugar.barcode).toBe('6111000000011')
    expect(sugar.codes).toEqual([{ barcode: '6111000000011', units: 1 }, { barcode: '6111000000028', units: 10 }])
    // A product whose only code is a pack's has no own code to show.
    expect(sheet.products.find((p: any) => p.id === s.products.oil).barcode).toBeNull()
    await s.caissier('discard_count_draft', { p_org: s.org, p_draft: draft.id })
  })
})

describe('one count at a time over the same products', () => {
  it('refuses a count that overlaps an open one, naming it, and lets two families be counted at once', async () => {
    const fam = (await s.gerant('upsert_family', { p_org: s.org, p_family: { name: 'Boissons' } })).id
    const other = (await s.gerant('list_families', { p_org: s.org })).find((f: any) => f.id !== fam).id
    const all = await s.caissier('start_count_draft', { p_org: s.org, p_draft: { id: uuid(), warehouse_id: s.warehouse } })
    // Every product is open: neither every product again nor one family may start in the same place.
    let e = await refused(s.gerant('start_count_draft', { p_org: s.org, p_draft: { id: uuid(), warehouse_id: s.warehouse } }), 'count_already_open')
    expect(e.detail.id).toBe(all.id)
    e = await refused(s.gerant('start_count_draft', { p_org: s.org, p_draft: { id: uuid(), warehouse_id: s.warehouse, family_id: fam } }), 'count_already_open')
    expect(e.detail.id).toBe(all.id)
    // Another place is free; the same id sent twice is still one count.
    const depotId = uuid()
    await s.gerant('start_count_draft', { p_org: s.org, p_draft: { id: depotId, warehouse_id: s.depot } })
    expect(await s.gerant('start_count_draft', { p_org: s.org, p_draft: { id: depotId, warehouse_id: s.depot } })).toMatchObject({ id: depotId, repeated: true })
    await s.gerant('discard_count_draft', { p_org: s.org, p_draft: all.id })

    // Two different families side by side are fine; every product over them is not; the same family twice is not.
    const a = await s.caissier('start_count_draft', { p_org: s.org, p_draft: { id: uuid(), warehouse_id: s.warehouse, family_id: fam } })
    const b = await s.caissier('start_count_draft', { p_org: s.org, p_draft: { id: uuid(), warehouse_id: s.warehouse, family_id: other } })
    e = await refused(s.caissier('start_count_draft', { p_org: s.org, p_draft: { id: uuid(), warehouse_id: s.warehouse, family_id: fam } }), 'count_already_open')
    expect(e.detail).toMatchObject({ id: a.id, family: 'Boissons' })
    await refused(s.caissier('start_count_draft', { p_org: s.org, p_draft: { id: uuid(), warehouse_id: s.warehouse } }), 'count_already_open')
    // Once applied or thrown away, the place is free again.
    await s.caissier('discard_count_draft', { p_org: s.org, p_draft: a.id })
    await s.caissier('discard_count_draft', { p_org: s.org, p_draft: b.id })
    await s.gerant('discard_count_draft', { p_org: s.org, p_draft: depotId })
    const again = await s.caissier('start_count_draft', { p_org: s.org, p_draft: { id: uuid(), warehouse_id: s.warehouse } })
    await s.caissier('discard_count_draft', { p_org: s.org, p_draft: again.id })
  })
})

describe('stock low where it is sold', () => {
  it('says the selling floor is low while the depot holds the rest, as the till sees it', async () => {
    // Sugar: 100 on the floor, alert at 20. Most of it goes to the depot: the till has 15 left.
    await s.gerant('transfer_stock', { p_org: s.org, p_transfer: { from_warehouse_id: s.warehouse, to_warehouse_id: s.depot, lines: [{ product_id: s.products.sugar, qty: 85 }] } })
    const till = await s.caissier('pos_catalog', { p_org: s.org, p_register: s.register })
    expect(Number(till.products.find((p: any) => p.id === s.products.sugar).stock)).toBe(15)
    let o = await s.caissier('stock_overview', { p_org: s.org })
    expect(o.warehouses.find((w: any) => w.id === s.warehouse).selling).toBe(true)
    expect(o.warehouses.find((w: any) => w.id === s.depot).selling).toBe(false)
    let sugar = o.products.find((p: any) => p.id === s.products.sugar)
    expect(sugar).toMatchObject({ level: 'ok', shop_level: 'low' })
    expect([Number(sugar.shop_qty), Number(sugar.other_qty)]).toEqual([15, 85])
    // Among the products listed as low.
    const low = await s.caissier('stock_overview', { p_org: s.org, p_low_only: true })
    expect(low.products.map((p: any) => p.id)).toContain(s.products.sugar)
    // Tea, plenty on the floor: nothing to say.
    expect(o.products.find((p: any) => p.id === s.products.tea).shop_level).toBeNull()

    // The floor empty, the depot full: empty where it is sold.
    await s.gerant('transfer_stock', { p_org: s.org, p_transfer: { from_warehouse_id: s.warehouse, to_warehouse_id: s.depot, lines: [{ product_id: s.products.sugar, qty: 15 }] } })
    o = await s.gerant('stock_overview', { p_org: s.org })
    sugar = o.products.find((p: any) => p.id === s.products.sugar)
    expect(sugar).toMatchObject({ level: 'ok', shop_level: 'out' })
    // Brought back: fine again.
    await s.gerant('transfer_stock', { p_org: s.org, p_transfer: { from_warehouse_id: s.depot, to_warehouse_id: s.warehouse, lines: [{ product_id: s.products.sugar, qty: 100 }] } })
    o = await s.gerant('stock_overview', { p_org: s.org })
    expect(o.products.find((p: any) => p.id === s.products.sugar)).toMatchObject({ level: 'ok', shop_level: null })
  })
})

/** Every key that speaks of a cost, a value or a margin, anywhere in an answer, with a value that is not empty. */
function money(x: unknown, path = ''): string[] {
  if (Array.isArray(x)) return x.flatMap((v, i) => money(v, `${path}[${i}]`))
  if (x && typeof x === 'object') {
    return Object.entries(x as Record<string, unknown>).flatMap(([k, v]) =>
      (/cost|value|margin/i.test(k) && v !== null && v !== undefined ? [`${path}.${k}`] : []).concat(money(v, `${path}.${k}`)))
  }
  return []
}

describe('a caissier sees no cost, value or margin', () => {
  it('in every answer the stock screen asks for', async () => {
    // Something in every list: a loss, a count applied, a count open.
    await s.gerant('record_stock_loss', { p_org: s.org, p_loss: { client_uuid: uuid(), warehouse_id: s.warehouse, product_id: s.products.tea, qty: 1, reason: 'breakage' } })
    const done = await s.caissier('start_count_draft', { p_org: s.org, p_draft: { id: uuid(), warehouse_id: s.warehouse } })
    await s.caissier('save_count_lines', { p_org: s.org, p_draft: done.id, p_lines: [{ product_id: s.products.tea, counted_qty: 30 }] })
    const applied = await s.gerant('apply_count_draft', { p_org: s.org, p_draft: done.id })
    const open = await s.caissier('start_count_draft', { p_org: s.org, p_draft: { id: uuid(), warehouse_id: s.warehouse } })
    await s.caissier('save_count_lines', { p_org: s.org, p_draft: open.id, p_lines: [{ product_id: s.products.tea, counted_qty: 29 }] })

    const calls: Array<[string, Record<string, unknown>]> = [
      ['stock_overview', {}], ['stock_overview', { p_low_only: true }],
      ['list_products', {}], ['list_products', { p_include_inactive: true }],
      ['list_stock_movements', { p_limit: 500 }], ['list_stock_movements', { p_product: s.products.tea }],
      ['list_inventory_counts', {}], ['get_inventory_count', { p_count: applied.id }], ['get_count_draft', { p_draft: open.id }],
      ['find_barcode', { p_code: '6111000000028' }], ['received_today', {}], ['list_families', {}],
    ]
    for (const [fn, args] of calls) {
      const mine = await s.caissier(fn, { p_org: s.org, ...args })
      expect(money(mine), `${fn} as caissier`).toEqual([])
      // The same answers do carry them for whoever may see costs: the check above is not empty by accident.
      if (['stock_overview', 'list_products', 'get_count_draft', 'get_inventory_count', 'list_inventory_counts'].includes(fn)) {
        expect(money(await s.owner(fn, { p_org: s.org, ...args })).length, `${fn} as owner`).toBeGreaterThan(0)
      }
    }
    await s.caissier('discard_count_draft', { p_org: s.org, p_draft: open.id })
  })
})

describe('the import and the packs', () => {
  it('refuses a row carrying a pack’s barcode instead of putting the pack on the unit', async () => {
    const rows = [{ barcode: '6111000000028', name: 'Sucre sac de 10', price_detail: '68' }]
    const dry = await s.gerant('import_products', { p_org: s.org, p_rows: rows, p_dry_run: true })
    expect(dry).toMatchObject({ errors: 1, created: 0, updated: 0 })
    expect(dry.rows[0].errors).toContain('pack_barcode')
    await refused(s.gerant('import_products', { p_org: s.org, p_rows: rows, p_dry_run: false }), 'import_has_errors')
    const sugar = (await s.gerant('list_products', { p_org: s.org })).find((p: any) => p.id === s.products.sugar)
    expect(sugar.name).toBe('Sucre 1 kg')
    // The product's own code still updates it.
    const ok = await s.gerant('import_products', { p_org: s.org, p_rows: [{ barcode: '6111000000011', name: 'Sucre 1 kg', price_detail: '8' }], p_dry_run: true })
    expect(ok).toMatchObject({ errors: 0, updated: 1 })
  })
})
