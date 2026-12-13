// Offers in the database: the price list by level (who may see which level, what is on it), and quotes
// (DV-2026-0001 per shop and per year, prices kept as quoted, statuses, the date that ends a quote, the
// sale of a quote once only through the till's own sale, and the rights of the three roles).
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { booksAgree, freshDb, makeShop, refused, sql, stockOf, uuid, type Shop } from './helpers'

let db: PGlite
let s: Shop
let other: Shop
let year: number
let today: string
const TEA = { name: 'Thé vert 200 g', price_detail: 15, price_demi_gros: 14, price_gros: 13.5, cost_price: 11, vat_rate: 20 }
const newQuote = (lines: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) =>
  ({ p_org: s.org, p_quote: { client_uuid: uuid(), customer_id: s.customers.fatima, lines, ...extra } })
const daysFrom = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

beforeAll(async () => {
  db = await freshDb()
  s = await makeShop(db)
  other = await makeShop(db)
  const [r] = await sql(db, 'select hri.shop_today($1)::text as d', [s.org])
  today = r.d
  year = Number(today.slice(0, 4))
  await s.gerant('upsert_product', { p_org: s.org, p_product: { id: s.products.tea, ...TEA, demi_gros_from: 6, gros_from: 12 } })
}, 120_000)

describe('the price list', () => {
  it('gives the détail list to everyone, with the cheaper steps and the packs', async () => {
    const list = await s.caissier('price_list', { p_org: s.org, p_options: { level: 'detail' } })
    expect(list.level).toBe('detail')
    expect(list.org.name).toMatch(/^Hri Test/)
    const tea = list.products.find((p: any) => p.id === s.products.tea)
    expect(Number(tea.price)).toBe(15)
    expect(tea.from).toBeNull()
    expect(tea.steps.map((x: any) => [x.level, Number(x.from), Number(x.price)])).toEqual([['demi_gros', 6, 14], ['gros', 12, 13.5]])
    const sugar = list.products.find((p: any) => p.id === s.products.sugar)
    // The sack has no détail price of its own: ten times the unit's.
    expect(sugar.packs.map((k: any) => [k.label, Number(k.units), Number(k.price)])).toEqual([['Sac ×10', 10, 80]])
  })

  it('gives the gros list with the gros price, the quantity it applies from, and the pack at its gros price', async () => {
    const list = await s.gerant('price_list', { p_org: s.org, p_options: { level: 'gros' } })
    const tea = list.products.find((p: any) => p.id === s.products.tea)
    expect([Number(tea.price), Number(tea.from), tea.steps]).toEqual([13.5, 12, []])
    const sugar = list.products.find((p: any) => p.id === s.products.sugar)
    expect([Number(sugar.price), sugar.packs.map((k: any) => Number(k.price))]).toEqual([7, [68]])
    // Oil has only a retail price: every level falls back to it.
    expect(Number(list.products.find((p: any) => p.id === s.products.oil).price)).toBe(18)
  })

  it('keeps the demi-gros and gros lists for those who hold the right', async () => {
    await refused(s.caissier('price_list', { p_org: s.org, p_options: { level: 'gros' } }), 'forbidden')
    await refused(s.caissier('price_list', { p_org: s.org, p_options: { level: 'demi_gros' } }), 'forbidden')
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'catalog.price_lists', p_allowed: true })
    const list = await s.caissier('price_list', { p_org: s.org, p_options: { level: 'gros' } })
    expect(list.products.length).toBeGreaterThan(0)
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'catalog.price_lists', p_allowed: false })
    await refused(s.owner('price_list', { p_org: s.org, p_options: { level: 'wholesale' } }), 'bad_value')
    await refused(other.owner('price_list', { p_org: s.org, p_options: { level: 'detail' } }), 'not_a_member')
  })

  it('narrows to some families and to the products in stock', async () => {
    const fam = (await s.gerant('upsert_family', { p_org: s.org, p_family: { name: 'Hygiène' } })).id
    const soap = (await s.gerant('upsert_product', { p_org: s.org, p_product: { name: 'Savon', family_id: fam, price_detail: 5 } })).id
    const all = await s.owner('price_list', { p_org: s.org, p_options: { level: 'detail' } })
    expect(all.products.map((p: any) => p.id)).toContain(soap)
    const only = await s.owner('price_list', { p_org: s.org, p_options: { level: 'detail', family_ids: [fam] } })
    expect(only.products.map((p: any) => p.id)).toEqual([soap])
    // The soap has no stock: left out when only what is in stock is asked for.
    expect(all.products.find((p: any) => p.id === soap).in_stock).toBe(false)
    const inStock = await s.owner('price_list', { p_org: s.org, p_options: { level: 'detail', in_stock: true } })
    expect(inStock.products.map((p: any) => p.id)).not.toContain(soap)
    expect(inStock.products.map((p: any) => p.id)).toContain(s.products.tea)
  })
})

describe('quotes: numbers, prices and totals', () => {
  it('numbers quotes per shop and per year, from 0001, and a retry makes no second quote', async () => {
    // Last year's counter has nothing to do with this year's numbers.
    await sql(db, 'insert into hri.quote_counters (org_id, year, last_no) values ($1, $2, 57)', [s.org, year - 1])
    const args = newQuote([{ product_id: s.products.tea, qty: 2 }])
    const a = await s.gerant('save_quote', args)
    expect(a.number).toBe(`DV-${year}-0001`)
    const again = await s.gerant('save_quote', args)
    expect([again.id, again.duplicate]).toEqual([a.id, true])
    const b = await s.owner('save_quote', newQuote([{ product_id: s.products.oil, qty: 1 }]))
    expect(b.number).toBe(`DV-${year}-0002`)
    // Another shop starts its own count.
    const c = await other.gerant('save_quote', { p_org: other.org, p_quote: { client_uuid: uuid(), customer_name: 'Hanout Test', lines: [{ product_id: other.products.tea, qty: 1 }] } })
    expect(c.number).toBe(`DV-${year}-0001`)
    expect(a).toMatchObject({ status: 'draft', state: 'draft', valid_until: daysFrom(today, 15) })
  })

  it('prices each line at its own level, with the price by quantity, a discount and the VAT inside', async () => {
    const q = await s.gerant('save_quote', newQuote([
      { product_id: s.products.tea, qty: 4, price_level: 'detail' },                                   // 4 + 8 = 12 teas: gros by quantity
      { product_id: s.products.tea, qty: 8, price_level: 'demi_gros' },
      { product_id: s.products.sugar, packaging_id: s.packs.sugarSack, qty: 2, price_level: 'gros' },
      { product_id: s.products.oil, qty: 3, price_level: 'detail' },
    ], { discount: 10, note: 'Livraison jeudi' }))
    expect(q.lines.map((l: any) => [l.price_level, Number(l.unit_price), Number(l.line_total)])).toEqual([
      ['gros', 13.5, 54], ['gros', 13.5, 108], ['gros', 68, 136], ['detail', 18, 54]])
    expect([Number(q.subtotal), Number(q.discount), Number(q.total)]).toEqual([352, 10, 342])
    expect(q.lines[2].label).toBe('Sucre 1 kg · Sac ×10')
    // The VAT inside, by rate, adds up to the quote's VAT; the totals agree.
    const vat = q.vat.reduce((n: number, v: any) => n + Number(v.vat), 0)
    expect(Math.round(vat * 100) / 100).toBe(Number(q.vat_total))
    expect(Number(q.total_ht) + Number(q.vat_total)).toBeCloseTo(342, 2)
    expect(q.has_vat).toBe(true)
    expect(q.customer).toMatchObject({ id: s.customers.fatima, name: 'Fatima (demi-gros)' })
    expect(q.note).toBe('Livraison jeudi')
  })

  it('keeps the prices quoted when the product prices change, and when a line stays the same', async () => {
    const q = await s.gerant('save_quote', newQuote([{ product_id: s.products.oil, qty: 2 }, { product_id: s.products.sugar, qty: 3 }]))
    await s.gerant('upsert_product', { p_org: s.org, p_product: { id: s.products.oil, name: 'Huile 1 L', price_detail: 21, cost_price: 15, vat_rate: 10 } })
    const read = await s.caissier('get_quote', { p_org: s.org, p_quote: q.id })
    expect(read.lines.map((l: any) => Number(l.unit_price))).toEqual([18, 8])
    expect(Number(read.total)).toBe(60)
    // A quantity changed: the line keeps its price. A new line takes today's.
    const changed = await s.gerant('save_quote', { p_org: s.org, p_quote: { id: q.id, customer_id: s.customers.fatima,
      lines: [{ product_id: s.products.oil, qty: 5 }, { product_id: s.products.tea, qty: 1 }] } })
    expect(changed.number).toBe(q.number)
    expect(changed.lines.map((l: any) => Number(l.unit_price))).toEqual([18, 15])
    // Asked for today's prices: the oil at 21.
    const fresh = await s.gerant('save_quote', { p_org: s.org, p_quote: { id: q.id, customer_id: s.customers.fatima, reprice: true,
      lines: [{ product_id: s.products.oil, qty: 5 }] } })
    expect(fresh.lines.map((l: any) => Number(l.unit_price))).toEqual([21])
    await s.gerant('upsert_product', { p_org: s.org, p_product: { id: s.products.oil, name: 'Huile 1 L', price_detail: 18, cost_price: 15, vat_rate: 10 } })
  })

  it('refuses what makes no quote, in words the screen can say', async () => {
    await refused(s.gerant('save_quote', newQuote([])), 'empty_quote')
    await refused(s.gerant('save_quote', newQuote([{ product_id: s.products.tea, qty: 0 }])), 'bad_quantity')
    await refused(s.gerant('save_quote', newQuote([{ product_id: s.products.tea, qty: 1.5 }])), 'bad_quantity')
    await refused(s.gerant('save_quote', newQuote([{ product_id: uuid(), qty: 1 }])), 'product_not_found')
    await refused(s.gerant('save_quote', newQuote([{ product_id: s.products.tea, qty: 1 }], { discount: 999 })), 'bad_discount')
    await refused(s.gerant('save_quote', newQuote([{ product_id: s.products.tea, qty: 1 }], { valid_until: daysFrom(today, -1) })), 'quote_date_past')
    await refused(s.gerant('save_quote', { p_org: s.org, p_quote: { client_uuid: uuid(), customer_name: ' ', lines: [{ product_id: s.products.tea, qty: 1 }] } }), 'quote_customer_required')
    await refused(s.gerant('save_quote', newQuote([{ product_id: other.products.tea, qty: 1 }])), 'product_not_found')
  })

  it('takes a customer typed in, with a phone, and loose goods by weight', async () => {
    const q = await s.gerant('save_quote', { p_org: s.org, p_quote: { client_uuid: uuid(), customer_name: 'Snack Bab Doukkala', customer_phone: '0661 00 11 22',
      lines: [{ product_id: s.products.lentils, qty: 2.5, price_level: 'demi_gros' }] } })
    expect(q.customer).toMatchObject({ id: null, name: 'Snack Bab Doukkala', phone: '0661 00 11 22' })
    expect([Number(q.lines[0].qty), Number(q.lines[0].unit_price), Number(q.total)]).toEqual([2.5, 13, 32.5])
  })
})

describe('quotes: rights and statuses', () => {
  it('lets owner and gérant make and move quotes; a caissier only reads them', async () => {
    await refused(s.caissier('save_quote', newQuote([{ product_id: s.products.tea, qty: 1 }])), 'forbidden')
    const q = await s.gerant('save_quote', newQuote([{ product_id: s.products.tea, qty: 1 }]))
    await refused(s.caissier('set_quote_status', { p_org: s.org, p_quote: q.id, p_status: 'sent' }), 'forbidden')
    expect((await s.caissier('list_quotes', { p_org: s.org })).some((r: any) => r.id === q.id)).toBe(true)
    const sent = await s.gerant('set_quote_status', { p_org: s.org, p_quote: q.id, p_status: 'sent' })
    expect([sent.status, sent.state, !!sent.sent_at]).toEqual(['sent', 'sent', true])
    const refusedQ = await s.owner('set_quote_status', { p_org: s.org, p_quote: q.id, p_status: 'refused' })
    expect(refusedQ.state).toBe('refused')
    await refused(s.owner('set_quote_status', { p_org: s.org, p_quote: q.id, p_status: 'won' }), 'bad_value')
    await refused(other.owner('get_quote', { p_org: s.org, p_quote: q.id }), 'not_a_member')
    await refused(other.owner('get_quote', { p_org: other.org, p_quote: q.id }), 'quote_not_found')
    // The journal keeps who made and moved it.
    const lines = await sql(db, `select action from hri.audit_log where org_id = $1 and entity_id = $2 order by id`, [s.org, q.id])
    expect(lines.map((r: any) => r.action)).toEqual(['quote.created', 'quote.status', 'quote.status'])
  })

  it('shows a quote past its date as expired, refuses to accept it until its date moves, and lists the ones waiting', async () => {
    const q = await s.gerant('save_quote', newQuote([{ product_id: s.products.tea, qty: 1 }]))
    await s.gerant('set_quote_status', { p_org: s.org, p_quote: q.id, p_status: 'sent' })
    let waiting = await s.gerant('list_quotes', { p_org: s.org, p_filter: { state: 'waiting' } })
    expect(waiting.map((r: any) => r.id)).toContain(q.id)
    await sql(db, 'update hri.quotes set valid_until = $2::date where id = $1', [q.id, daysFrom(today, -1)])
    const read = await s.gerant('get_quote', { p_org: s.org, p_quote: q.id })
    expect([read.status, read.state]).toEqual(['sent', 'expired'])
    waiting = await s.gerant('list_quotes', { p_org: s.org, p_filter: { state: 'waiting' } })
    expect(waiting.map((r: any) => r.id)).not.toContain(q.id)
    expect((await s.gerant('list_quotes', { p_org: s.org, p_filter: { state: 'expired' } })).map((r: any) => r.id)).toContain(q.id)
    const e = await refused(s.gerant('set_quote_status', { p_org: s.org, p_quote: q.id, p_status: 'accepted' }), 'quote_expired')
    expect(e.detail).toMatchObject({ number: q.number })
    await refused(s.gerant('quote_for_till', { p_org: s.org, p_quote: q.id }), 'quote_expired')
    // A new date opens it again.
    await s.gerant('save_quote', { p_org: s.org, p_quote: { id: q.id, customer_id: s.customers.fatima, valid_until: daysFrom(today, 3), lines: [{ product_id: s.products.tea, qty: 1 }] } })
    const ok = await s.gerant('set_quote_status', { p_org: s.org, p_quote: q.id, p_status: 'accepted' })
    expect(ok.state).toBe('accepted')
    // An accepted quote stays accepted past its date: the customer said yes in time.
    await sql(db, 'update hri.quotes set valid_until = $2::date where id = $1', [q.id, daysFrom(today, -5)])
    expect((await s.gerant('get_quote', { p_org: s.org, p_quote: q.id })).state).toBe('accepted')
  })

  it('puts a changed accepted quote back to "sent", and a changed refused one back to draft', async () => {
    const q = await s.gerant('save_quote', newQuote([{ product_id: s.products.tea, qty: 1 }]))
    await s.gerant('set_quote_status', { p_org: s.org, p_quote: q.id, p_status: 'accepted' })
    const back = await s.gerant('save_quote', { p_org: s.org, p_quote: { id: q.id, customer_id: s.customers.fatima, lines: [{ product_id: s.products.tea, qty: 2 }] } })
    expect(back.status).toBe('sent')
    await s.gerant('set_quote_status', { p_org: s.org, p_quote: q.id, p_status: 'refused' })
    const draft = await s.gerant('save_quote', { p_org: s.org, p_quote: { id: q.id, customer_id: s.customers.fatima, lines: [{ product_id: s.products.tea, qty: 3 }] } })
    expect(draft.status).toBe('draft')
  })
})

describe('quotes: the sale', () => {
  const payload = (q: any, extra: Record<string, unknown> = {}) => ({
    client_uuid: uuid(), register_id: s.register, customer_id: q.customer.id,
    lines: q.lines.map((l: any) => ({ product_id: l.product_id, packaging_id: l.packaging_id, qty: Number(l.qty), price_level: l.price_level })),
    payments: [], ...extra,
  })

  it('lets a caissier sell an accepted quote only, and only with the right', async () => {
    const q = await s.gerant('save_quote', newQuote([{ product_id: s.products.tea, qty: 12, price_level: 'detail' }, { product_id: s.products.sugar, qty: 2, price_level: 'demi_gros' }]))
    await refused(s.caissier('quote_for_till', { p_org: s.org, p_quote: q.id }), 'quote_not_accepted')
    await refused(s.caissier('sell_quote', { p_org: s.org, p_quote: q.id, p_sale: payload(q) }), 'quote_not_accepted')
    await s.gerant('set_quote_status', { p_org: s.org, p_quote: q.id, p_status: 'accepted' })
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'quotes.sell', p_allowed: false })
    await refused(s.caissier('quote_for_till', { p_org: s.org, p_quote: q.id }), 'forbidden')
    await refused(s.caissier('sell_quote', { p_org: s.org, p_quote: q.id, p_sale: payload(q) }), 'forbidden')
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'quotes.sell', p_allowed: true })

    const till = await s.caissier('quote_for_till', { p_org: s.org, p_quote: q.id })
    expect(till.lines.map((l: any) => [l.price_level, Number(l.unit_price), Number(l.today_price), l.available])).toEqual([
      ['gros', 13.5, 13.5, true], ['demi_gros', 7.5, 7.5, true]])
    expect(till.customer.price_level).toBe('demi_gros')

    const tea = await stockOf(s, s.products.tea)
    const sold = await s.caissier('sell_quote', { p_org: s.org, p_quote: q.id, p_sale: payload(q, { payments: [{ method: 'cash', amount: 200 }] }) })
    expect([Number(sold.total), sold.quote]).toEqual([Number(q.total), q.number])
    expect(sold.note).toContain(q.number)
    // Stock and cash went through the till's own sale.
    expect(await stockOf(s, s.products.tea)).toBe(tea - 12)
    const after = await s.caissier('get_quote', { p_org: s.org, p_quote: q.id })
    expect([after.status, after.state, after.sale.code]).toEqual(['accepted', 'sold', sold.ticket_code])
    await booksAgree(s)
  })

  it('sells a quote once only; the same sale sent again gets the same ticket', async () => {
    const q = await s.gerant('save_quote', newQuote([{ product_id: s.products.oil, qty: 1 }]))
    await s.gerant('set_quote_status', { p_org: s.org, p_quote: q.id, p_status: 'accepted' })
    const p = payload(q, { payments: [{ method: 'cash', amount: 18 }] })
    const first = await s.caissier('sell_quote', { p_org: s.org, p_quote: q.id, p_sale: p })
    const retry = await s.caissier('sell_quote', { p_org: s.org, p_quote: q.id, p_sale: p })
    expect([retry.id, retry.duplicate]).toEqual([first.id, true])
    const e = await refused(s.gerant('sell_quote', { p_org: s.org, p_quote: q.id, p_sale: payload(q, { payments: [{ method: 'cash', amount: 18 }] }) }), 'quote_already_sold')
    expect(e.detail).toMatchObject({ number: q.number, ticket: first.ticket_code })
    await refused(s.caissier('quote_for_till', { p_org: s.org, p_quote: q.id }), 'quote_already_sold')
    await refused(s.gerant('set_quote_status', { p_org: s.org, p_quote: q.id, p_status: 'sent' }), 'quote_already_sold')
    await refused(s.gerant('save_quote', { p_org: s.org, p_quote: { id: q.id, customer_id: s.customers.fatima, lines: [{ product_id: s.products.oil, qty: 2 }] } }), 'quote_already_sold')
    const n = await sql(db, `select count(*)::int as n from hri.sales where org_id = $1 and note like $2`, [s.org, `%${q.number}%`])
    expect(n[0].n).toBe(1)
  })

  it('keeps the quoted price at the till as a price change, which a caissier gets approved', async () => {
    const q = await s.gerant('save_quote', newQuote([{ product_id: s.products.oil, qty: 2 }]))
    await s.gerant('set_quote_status', { p_org: s.org, p_quote: q.id, p_status: 'accepted' })
    await s.gerant('upsert_product', { p_org: s.org, p_product: { id: s.products.oil, name: 'Huile 1 L', price_detail: 20, cost_price: 15, vat_rate: 10 } })
    const till = await s.caissier('quote_for_till', { p_org: s.org, p_quote: q.id })
    expect([Number(till.lines[0].unit_price), Number(till.lines[0].today_price)]).toEqual([18, 20])
    const keep = (approval_id?: string) => payload(q, { lines: [{ product_id: s.products.oil, qty: 2, price_level: 'detail', unit_price: 18 }],
      payments: [{ method: 'cash', amount: 36 }], approval_id })
    const e = await refused(s.caissier('sell_quote', { p_org: s.org, p_quote: q.id, p_sale: keep() }), 'approval_required')
    expect(e.detail.permissions).toEqual(['sales.price_override'])
    // Nothing moved: the quote is not sold.
    expect((await s.caissier('get_quote', { p_org: s.org, p_quote: q.id })).state).toBe('accepted')
    const ok = await s.caissier('request_approval', { p_org: s.org, p_approver: s.gerantId, p_pin: '2222', p_permissions: e.detail.permissions, p_for: e.detail.for })
    const sold = await s.caissier('sell_quote', { p_org: s.org, p_quote: q.id, p_sale: keep(ok.approval_id) })
    expect(Number(sold.total)).toBe(36)
    await s.gerant('upsert_product', { p_org: s.org, p_product: { id: s.products.oil, name: 'Huile 1 L', price_detail: 18, cost_price: 15, vat_rate: 10 } })
  })

  it('lets the gérant sell a sent quote at the counter, but nobody a refused or an expired one', async () => {
    const q = await s.gerant('save_quote', newQuote([{ product_id: s.products.tea, qty: 1 }]))
    await s.gerant('set_quote_status', { p_org: s.org, p_quote: q.id, p_status: 'sent' })
    const sold = await s.gerant('sell_quote', { p_org: s.org, p_quote: q.id, p_sale: payload(q, { payments: [{ method: 'cash', amount: 15 }] }) })
    expect((await s.gerant('get_quote', { p_org: s.org, p_quote: q.id })).sale.code).toBe(sold.ticket_code)

    const r = await s.gerant('save_quote', newQuote([{ product_id: s.products.tea, qty: 1 }]))
    await s.gerant('set_quote_status', { p_org: s.org, p_quote: r.id, p_status: 'refused' })
    await refused(s.owner('sell_quote', { p_org: s.org, p_quote: r.id, p_sale: payload(r) }), 'quote_refused')

    const x = await s.gerant('save_quote', newQuote([{ product_id: s.products.tea, qty: 1 }]))
    await sql(db, 'update hri.quotes set valid_until = $2::date where id = $1', [x.id, daysFrom(today, -2)])
    await refused(s.owner('sell_quote', { p_org: s.org, p_quote: x.id, p_sale: payload(x) }), 'quote_expired')
  })
})
