// A shop outside VAT, in the database: the owner's switch, what a ticket, a quote and an invoice then record, and what
// stays as it was (the products' own rates, the papers made before, the other shops).
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { booksAgree, freshDb, makeShop, refused, sale, sql, uuid, type Shop } from './helpers'

let db: PGlite
let s: Shop
let other: Shop
const settings = (o: Shop, p: Record<string, unknown>) => o.owner('update_org_settings', { p_org: o.org, p_settings: p })
const seen = async (o: Shop) => (await o.caissier('my_context')).memberships.find((m: any) => m.org_id === o.org).settings
const sell = (o: Shop) => o.caissier('create_sale', sale(o, [{ product_id: o.products.tea, qty: 2 }, { product_id: o.products.sugar, qty: 1 }], { payments: [{ method: 'cash', amount: 38 }] }))

beforeAll(async () => {
  db = await freshDb()
  s = await makeShop(db)
  other = await makeShop(db)
}, 120_000)

describe('a shop outside VAT', () => {
  let before: any, invoiceBefore: any, quoteBefore: any

  it('changes nothing for a shop that never touches the switch', async () => {
    expect(await seen(s)).toMatchObject({ vat_subject: true, vat_mention: null })
    before = await sell(s)
    expect(before).toMatchObject({ total: 38, vat_subject: true })
    expect(before.vat_total).toBeGreaterThan(0)
    invoiceBefore = await s.caissier('issue_invoice', { p_org: s.org, p_sale_id: before.id, p_customer: { name: 'Café Atlas' } })
    expect(invoiceBefore.seller).toMatchObject({ vat_subject: true, vat_mention: null })
    quoteBefore = await s.gerant('save_quote', { p_org: s.org, p_quote: { client_uuid: uuid(), customer_name: 'Café Atlas', lines: [{ product_id: s.products.tea, qty: 2 }] } })
    expect(Number(quoteBefore.vat_total)).toBeGreaterThan(0)
  })

  it('is switched by the owner only, with a sentence of 160 letters at most', async () => {
    await refused(s.gerant('update_org_settings', { p_org: s.org, p_settings: { vat_subject: false } }), 'forbidden')
    await refused(settings(s, { vat_subject: 'non' }), 'bad_value')
    await refused(settings(s, { vat_mention: 'x'.repeat(161) }), 'bad_value')
    expect(await seen(s)).toMatchObject({ vat_subject: true })
    await settings(s, { vat_subject: false, vat_mention: '  Phrase donnée par mon comptable  ' })
    expect(await seen(s)).toMatchObject({ vat_subject: false, vat_mention: 'Phrase donnée par mon comptable' })
    // Saving another setting leaves the switch where it is.
    await settings(s, { vat_mention: 'Phrase de mon comptable' })
    expect(await seen(s)).toMatchObject({ vat_subject: false, vat_mention: 'Phrase de mon comptable' })
    expect(await seen(other)).toMatchObject({ vat_subject: true })
  })

  it('sells at the same prices with no VAT recorded, on the ticket, its lines and the report', async () => {
    const t = await sell(s)
    expect(t).toMatchObject({ total: 38, vat_total: 0, vat_subject: false })
    const lines = await sql(db, 'select vat_rate from hri.sale_lines where sale_id = $1', [t.id])
    expect(lines.map((l: any) => Number(l.vat_rate))).toEqual([0, 0])
    // The products keep their own rates.
    const [tea] = await sql(db, 'select vat_rate from hri.products where id = $1', [s.products.tea])
    expect(Number(tea.vat_rate)).toBe(20)
    const inv = await s.caissier('issue_invoice', { p_org: s.org, p_sale_id: t.id, p_customer: { name: 'Café Atlas' } })
    expect(inv).toMatchObject({ total_ttc: 38, total_ht: 38, total_vat: 0 })
    expect(inv.seller).toMatchObject({ vat_subject: false, vat_mention: 'Phrase de mon comptable' })
    await booksAgree(s)
  })

  it('quotes with no VAT, and a quote made before follows the switch when it is saved again', async () => {
    const q = await s.gerant('save_quote', { p_org: s.org, p_quote: { client_uuid: uuid(), customer_name: 'Snack Bab', lines: [{ product_id: s.products.tea, qty: 2 }] } })
    expect([Number(q.total), Number(q.vat_total), q.vat_subject, q.seller.vat_mention]).toEqual([30, 0, false, 'Phrase de mon comptable'])
    const same = await s.gerant('get_quote', { p_org: s.org, p_quote: quoteBefore.id })
    expect([same.vat_subject, Number(same.vat_total)]).toEqual([true, Number(quoteBefore.vat_total)])
    const again = await s.gerant('save_quote', { p_org: s.org, p_quote: { id: quoteBefore.id, customer_name: 'Café Atlas', lines: [{ product_id: s.products.tea, qty: 2 }] } })
    expect([again.vat_subject, Number(again.vat_total), Number(again.total)]).toEqual([false, 0, 30])
  })

  it('leaves the papers made before as they were', async () => {
    expect(await s.caissier('get_sale', { p_org: s.org, p_sale_id: before.id })).toMatchObject({ vat_subject: true, vat_total: before.vat_total })
    const inv = await s.caissier('get_invoice', { p_org: s.org, p_sale_id: before.id })
    expect(inv.total_vat).toBe(invoiceBefore.total_vat)
    expect(inv.seller.vat_subject).toBe(true)
  })

  it('records VAT again at the products’ own rates once switched back on', async () => {
    await settings(s, { vat_subject: true, vat_mention: '' })
    expect(await seen(s)).toMatchObject({ vat_subject: true, vat_mention: null })
    expect((await sell(s)).vat_total).toBe(before.vat_total)
  })

  it('keeps the switch and its inner functions out of reach of a visitor', async () => {
    const open = await sql(db, `select p.oid::regprocedure::text as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('hri', 'public') and (p.proname like '%before_tva' or p.proname like 'vat_stamp%' or p.proname in ('my_context', 'update_org_settings'))
        and has_function_privilege('anon', p.oid, 'execute')`)
    expect(open).toEqual([])
  })
})
