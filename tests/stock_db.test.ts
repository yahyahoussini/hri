// Stock & products, the database rules: barcodes, the shop's own codes, losses, counts kept as drafts,
// the import from a spreadsheet and many prices at once, with the rights of the three roles.
import { beforeAll, describe, expect, it } from 'vitest'
import { randomUUID as uuid } from 'node:crypto'
import { freshDb, makeShop, refused, sql, stockOf, type Shop } from './helpers'
import { internalEan13 } from '../src/lib/barcode'

let s: Shop
beforeAll(async () => { s = await makeShop(await freshDb(), { openTill: false }) }, 120_000)

describe('barcodes', () => {
  it('finds a product or its pack by code, and refuses a code another product holds by naming it', async () => {
    expect(await s.caissier('find_barcode', { p_org: s.org, p_code: '6111000000011' })).toMatchObject({ found: true, name: 'Sucre 1 kg', units: 1 })
    expect(await s.caissier('find_barcode', { p_org: s.org, p_code: '6111000000028' })).toMatchObject({ found: true, units: 10, packaging_label: 'Sac ×10' })
    expect(await s.caissier('find_barcode', { p_org: s.org, p_code: '0000' })).toMatchObject({ found: false })
    const e = await refused(s.gerant('upsert_product', { p_org: s.org, p_product: { name: 'Doublon', price_detail: 10, barcodes: ['6111000000011'] } }), 'barcode_taken')
    expect(e.detail.product).toBe('Sucre 1 kg')
    await refused(s.gerant('upsert_product', { p_org: s.org, p_product: { name: 'Bizarre', price_detail: 10, barcodes: ['12 34'] } }), 'bad_barcode')
    await refused(s.caissier('upsert_product', { p_org: s.org, p_product: { name: 'Caisse', price_detail: 10 } }), 'forbidden')
  })

  it('hands out the shop’s own codes, the same as the screens compute, never twice', async () => {
    const [{ a }] = await sql<{ a: string }>(s.db, "select hri.ean13('200000000001') as a")
    expect(a).toBe(internalEan13(1))
    const r = await s.gerant('upsert_product', { p_org: s.org, p_product: { name: 'Olives (vrac)', unit: 'kg', price_detail: 30, make_barcode: true } })
    expect(r.barcode).toMatch(/^20\d{11}$/)
    const next = await s.gerant('next_internal_barcode', { p_org: s.org })
    expect(next.barcode).not.toBe(r.barcode)
    await refused(s.caissier('next_internal_barcode', { p_org: s.org }), 'forbidden')
  })
})

describe('losses', () => {
  it('takes breakage out of the stock once, with its reason in the journal', async () => {
    const id = uuid()
    const loss = { client_uuid: id, warehouse_id: s.warehouse, product_id: s.products.tea, qty: 3, reason: 'breakage', note: 'Carton tombé' }
    const before = await stockOf(s, s.products.tea)
    await s.gerant('record_stock_loss', { p_org: s.org, p_loss: loss })
    expect((await s.gerant('record_stock_loss', { p_org: s.org, p_loss: loss })).repeated).toBe(true)
    expect(await stockOf(s, s.products.tea)).toBe(before - 3)
    const moves = await s.gerant('list_stock_movements', { p_org: s.org, p_product: s.products.tea, p_kind: 'loss' })
    expect(moves).toHaveLength(1)
    expect(moves[0]).toMatchObject({ reason: 'breakage', note: 'Carton tombé' })
    await refused(s.gerant('record_stock_loss', { p_org: s.org, p_loss: { ...loss, client_uuid: uuid(), qty: 1000 } }), 'insufficient_stock')
    await refused(s.gerant('record_stock_loss', { p_org: s.org, p_loss: { ...loss, client_uuid: uuid(), reason: 'gift' } }), 'bad_value')
    await refused(s.caissier('record_stock_loss', { p_org: s.org, p_loss: { ...loss, client_uuid: uuid() } }), 'forbidden')
  })
})

describe('stock counts', () => {
  it('lets a caissier count into a draft kept in the database, and only a manager apply it', async () => {
    const draft = await s.caissier('start_count_draft', { p_org: s.org, p_draft: { id: uuid(), warehouse_id: s.warehouse } })
    await s.caissier('save_count_lines', { p_org: s.org, p_draft: draft.id, p_lines: [{ product_id: s.products.sugar, add: 10 }, { product_id: s.products.sugar, add: 1 }] })
    await s.caissier('save_count_lines', { p_org: s.org, p_draft: draft.id, p_lines: [{ product_id: s.products.oil, counted_qty: 4 }] })
    const sheet = await s.caissier('get_count_draft', { p_org: s.org, p_draft: draft.id })
    const line = (id: string) => sheet.products.find((p: any) => p.id === id)
    expect(Number(line(s.products.sugar).counted_qty)).toBe(11)
    expect(Number(line(s.products.oil).counted_qty)).toBe(4)
    expect(line(s.products.tea).counted_qty).toBeNull()
    expect(line(s.products.sugar).cost_price).toBeNull()
    expect((await s.gerant('list_inventory_counts', { p_org: s.org })).drafts[0]).toMatchObject({ id: draft.id, counted: 2 })

    await refused(s.caissier('apply_count_draft', { p_org: s.org, p_draft: draft.id }), 'forbidden')
    const tea = await stockOf(s, s.products.tea)
    const r = await s.gerant('apply_count_draft', { p_org: s.org, p_draft: draft.id, p_uncounted: 'keep' })
    expect(r.gaps).toBe(2)
    expect(await stockOf(s, s.products.sugar)).toBe(11)
    expect(await stockOf(s, s.products.oil)).toBe(4)
    expect(await stockOf(s, s.products.tea)).toBe(tea)
    expect((await s.gerant('apply_count_draft', { p_org: s.org, p_draft: draft.id })).repeated).toBe(true)
    await refused(s.caissier('save_count_lines', { p_org: s.org, p_draft: draft.id, p_lines: [{ product_id: s.products.tea, counted_qty: 1 }] }), 'count_closed')
    const { history } = await s.gerant('list_inventory_counts', { p_org: s.org })
    expect(history[0]).toMatchObject({ id: r.id, gaps: 2 })
    // The books still agree: what each place holds is the sum of its movements.
    const [{ bad }] = await sql<{ bad: number }>(s.db, `select count(*)::int as bad from hri.stock_levels sl
      where sl.qty <> (select coalesce(sum(qty_delta), 0) from hri.stock_movements m where m.product_id = sl.product_id and m.warehouse_id = sl.warehouse_id)`)
    expect(bad).toBe(0)
  })

  it('throws a count away without touching the stock', async () => {
    const draft = await s.caissier('start_count_draft', { p_org: s.org, p_draft: { warehouse_id: s.warehouse } })
    await s.caissier('save_count_lines', { p_org: s.org, p_draft: draft.id, p_lines: [{ product_id: s.products.tea, counted_qty: 0 }] })
    const tea = await stockOf(s, s.products.tea)
    await s.caissier('discard_count_draft', { p_org: s.org, p_draft: draft.id })
    expect(await stockOf(s, s.products.tea)).toBe(tea)
    await refused(s.gerant('apply_count_draft', { p_org: s.org, p_draft: draft.id }), 'count_closed')
  })
})

describe('import and prices', () => {
  const rows = [
    { barcode: '6111000000011', name: 'Sucre 1 kg', price_detail: '8,50' },
    { name: 'Café 250 g', family: 'Boissons chaudes', price_detail: '24', cost_price: '18', stock: '12', unit: 'pièce' },
    { name: 'Sans prix' },
    { name: 'Mauvaise unité', price_detail: '3', unit: 'carton' },
  ]

  it('previews each row with what is wrong, imports nothing while a row is wrong, and nothing twice', async () => {
    const dry = await s.gerant('import_products', { p_org: s.org, p_rows: rows, p_dry_run: true })
    expect(dry).toMatchObject({ created: 1, updated: 1, errors: 2, families_created: 1 })
    expect(dry.rows.map((r: any) => r.action)).toEqual(['update', 'create', 'error', 'error'])
    expect(dry.rows[2].errors).toEqual(['bad_price'])
    expect(dry.rows[3].errors).toEqual(['bad_unit'])
    await refused(s.gerant('import_products', { p_org: s.org, p_rows: rows, p_dry_run: false }), 'import_has_errors')
    const good = rows.slice(0, 2)
    await s.gerant('import_products', { p_org: s.org, p_rows: good, p_dry_run: false })
    const again = await s.gerant('import_products', { p_org: s.org, p_rows: good, p_dry_run: false })
    expect(again).toMatchObject({ created: 0, updated: 2 })
    const coffee = (await s.gerant('list_products', { p_org: s.org, p_search: 'Café 250 g' }))
    expect(coffee).toHaveLength(1)
    expect(Number(coffee[0].stock_total)).toBe(12)
    expect(Number((await s.gerant('list_products', { p_org: s.org, p_search: '6111000000011' }))[0].price_detail)).toBe(8.5)
    await refused(s.caissier('import_products', { p_org: s.org, p_rows: good }), 'forbidden')
  })

  it('shows every new price first, rounds them, and moves the packs with their product', async () => {
    const change = { product_ids: [s.products.sugar], levels: ['detail', 'gros'], mode: 'percent', value: 10, round: 0.5 }
    const dry = await s.gerant('bulk_price_change', { p_org: s.org, p_change: change, p_dry_run: true })
    const sugar = dry.products[0]
    expect(Number(sugar.new.detail)).toBe(9.5)    // 8.50 + 10 % = 9.35 → 9.50
    expect(Number(sugar.new.gros)).toBe(7.5)      // 7 + 10 % = 7.70 → 7.50
    expect(Number(sugar.packs[0].new.gros)).toBe(75) // 68 + 10 % = 74.80 → 75
    expect(Number((await s.gerant('list_products', { p_org: s.org, p_search: '6111000000011' }))[0].price_detail)).toBe(8.5)
    await s.gerant('bulk_price_change', { p_org: s.org, p_change: change, p_dry_run: false })
    expect(Number((await s.gerant('list_products', { p_org: s.org, p_search: '6111000000011' }))[0].price_detail)).toBe(9.5)
    // A cut that would put the wholesale price above retail is refused as a whole.
    await refused(s.gerant('bulk_price_change', { p_org: s.org, p_change: { ...change, levels: ['detail'], value: -50 }, p_dry_run: false }), 'price_change_blocked')
    await refused(s.gerant('bulk_price_change', { p_org: s.org, p_change: { levels: ['detail'], mode: 'percent', value: 5 } }), 'empty_selection')
    await refused(s.caissier('bulk_price_change', { p_org: s.org, p_change: change }), 'forbidden')
  })
})
