// The price by quantity in the catalogue file: the two quantities from which the demi-gros and the gros price
// apply by themselves come in with the spreadsheet, as the product sheet would keep them.
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { freshDb, makeShop, refused, sale, sql, type Shop } from './helpers'

let db: PGlite
let s: Shop
const steps = async (name: string) => {
  const [r] = await sql(db, 'select demi_gros_from, gros_from from hri.products where org_id = $1 and name = $2', [s.org, name])
  return [r.demi_gros_from === null ? null : Number(r.demi_gros_from), r.gros_from === null ? null : Number(r.gros_from)]
}
const run = (rows: unknown[], dry = false) => s.gerant('import_products', { p_org: s.org, p_rows: rows, p_dry_run: dry })

beforeAll(async () => {
  db = await freshDb()
  s = await makeShop(db)
}, 120_000)

describe('a catalogue file with the price by quantity', () => {
  it('creates a product with its two steps, and the till then drops the price by itself', async () => {
    const r = await run([{ barcode: '6111000000905', name: 'Semoule fine 1 kg', price_detail: '9', price_demi_gros: '8,50', price_gros: '8', stock: '60',
      demi_gros_from: '6', gros_from: '12,5' }])
    expect(r).toMatchObject({ created: 1, updated: 0, errors: 0 })
    expect(r.rows[0]).toMatchObject({ action: 'create', step_ignored: false })
    expect(await steps('Semoule fine 1 kg')).toEqual([6, 12.5])
    const sold = await s.caissier('create_sale', sale(s, [{ product_id: r.rows[0].product_id, qty: 6 }], { payments: [{ method: 'cash', amount: 51 }] }))
    expect(Number(sold.lines[0].unit_price)).toBe(8.5)
  })

  it('updates the steps of a known product, and an empty cell leaves them as they are', async () => {
    await run([{ name: 'Thé vert 200 g', demi_gros_from: '6', gros_from: '20' }])
    expect(await steps('Thé vert 200 g')).toEqual([6, 20])
    // The same product again with only a new retail price: the steps stay.
    await run([{ name: 'Thé vert 200 g', price_detail: '15,50' }])
    expect(await steps('Thé vert 200 g')).toEqual([6, 20])
    // One cell filled, the other empty: only that one changes.
    await run([{ name: 'Thé vert 200 g', gros_from: '24' }])
    expect(await steps('Thé vert 200 g')).toEqual([6, 24])
  })

  it('takes a step away with 0', async () => {
    await run([{ name: 'Thé vert 200 g', demi_gros_from: '0' }])
    expect(await steps('Thé vert 200 g')).toEqual([null, 24])
    await run([{ name: 'Thé vert 200 g', demi_gros_from: '6', gros_from: '0' }])
    expect(await steps('Thé vert 200 g')).toEqual([6, null])
  })

  it('says what is wrong with a step, and imports nothing while a row is wrong', async () => {
    const rows = [
      { name: 'Thé vert 200 g', demi_gros_from: 'six' },
      { name: 'Sucre 1 kg', gros_from: '-3' },
      { name: 'Farine 5 kg', price_detail: '32', price_demi_gros: '31', price_gros: '30', demi_gros_from: '10', gros_from: '4' },
      { name: 'Riz 1 kg', price_detail: '12', price_demi_gros: '11', demi_gros_from: '5' },
    ]
    const dry = await run(rows, true)
    expect(dry).toMatchObject({ created: 1, updated: 0, errors: 3 })
    expect(dry.rows.map((r: any) => r.errors)).toEqual([['bad_step'], ['bad_step'], ['price_steps_order'], []])
    await refused(run(rows), 'import_has_errors')
    expect(await steps('Thé vert 200 g')).toEqual([6, null])
    expect(await sql(db, 'select 1 from hri.products where org_id = $1 and name = $2', [s.org, 'Riz 1 kg'])).toHaveLength(0)
    // A gros step below the demi-gros step the product already has is the same mistake.
    expect((await run([{ name: 'Thé vert 200 g', price_gros: '13,50', gros_from: '4' }], true)).rows[0].errors).toEqual(['price_steps_order'])
  })

  it('does not keep a step whose price is absent, and says so in the preview', async () => {
    // Oil has only a retail price: a step for a price that does not exist means nothing.
    const dry = await run([{ name: 'Huile 1 L', demi_gros_from: '6', gros_from: '12' }], true)
    expect(dry).toMatchObject({ updated: 1, errors: 0 })
    expect(dry.rows[0]).toMatchObject({ action: 'update', step_ignored: true })
    await run([{ name: 'Huile 1 L', demi_gros_from: '6', gros_from: '12' }])
    expect(await steps('Huile 1 L')).toEqual([null, null])
    // The price comes with the step in the same row: it is kept, and nothing is said.
    const ok = await run([{ name: 'Huile 1 L', price_demi_gros: '17,50', demi_gros_from: '6' }])
    expect(ok.rows[0].step_ignored).toBe(false)
    expect(await steps('Huile 1 L')).toEqual([6, null])
  })

  it('reads the same rows as before when the file says nothing about steps', async () => {
    const r = await run([{ name: 'Café 250 g', price_detail: '24' }, { name: 'Sucre 1 kg', price_detail: '8,50' }])
    expect(r).toMatchObject({ created: 1, updated: 1, errors: 0 })
    expect(await steps('Café 250 g')).toEqual([null, null])
    await refused(s.caissier('import_products', { p_org: s.org, p_rows: [{ name: 'Thé vert 200 g', gros_from: '2' }], p_dry_run: false }), 'forbidden')
  })
})
