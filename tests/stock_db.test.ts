import { beforeAll, describe, expect, it } from 'vitest'
import { freshDb, makeShop, refused, sql, type Shop } from './helpers'

let s: Shop
beforeAll(async () => { s = await makeShop(await freshDb(), { openTill: false }) }, 120_000)

describe('smoke', () => {
  it('loads', async () => {
    const r = await s.gerant('find_barcode', { p_org: s.org, p_code: '6111000000011' })
    expect(r.found).toBe(true)
    const e = await refused(s.gerant('upsert_product', { p_org: s.org, p_product: { name: 'Doublon', price_detail: 10, barcodes: ['6111000000011'] } }), 'barcode_taken')
    expect(e.detail.product).toBe('Sucre 1 kg')
    const c = await s.gerant('next_internal_barcode', { p_org: s.org })
    console.log(c, await sql(s.db, "select hri.ean13('400638133393') as a, hri.to_num('1 250,5') as b"))
  })
})
