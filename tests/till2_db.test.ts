// The till at a real hri's counter, as the database keeps it: the article "divers" (a line with no product
// and no stock) and its right, a price level per line, the day's "divers" in the closing figures, a small
// expense from the till through the manager's code — with the three roles.
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { booksAgree, freshDb, makeShop, refused, sale, sql, stockOf, uuid, type Shop } from './helpers'

let db: PGlite
let s: Shop

beforeAll(async () => {
  db = await freshDb()
  s = await makeShop(db)
}, 120_000)

const misc = (name: string, price: number, qty = 1, code?: string) => ({ misc: { name, price, ...(code ? { code } : {}) }, qty })
const sessionOf = async () => (await sql(db, `select id from hri.cash_sessions where register_id = $1 and status = 'open'`, [s.register]))[0].id
const cashOf = async () => Number((await sql(db, `select coalesce(sum(amount), 0) as c from hri.cash_movements where cash_session_id = $1`, [await sessionOf()]))[0].c)

describe('the article "divers"', () => {
  it('is sold by the three roles by default, with no product and no stock movement, and keeps the scanned code', async () => {
    const moves = (await sql(db, 'select count(*)::int as n from hri.stock_movements where org_id = $1', [s.org]))[0].n
    const sugar = await stockOf(s, s.products.sugar)
    for (const who of [s.owner, s.gerant, s.caissier]) {
      const r = await who('create_sale', sale(s, [misc('Divers', 12.5, 2, '6110000099991'), { product_id: s.products.sugar, qty: 1 }],
        { payments: [{ method: 'cash', amount: 33 }] }))
      expect(Number(r.total)).toBe(33)
      const l = r.lines.find((x: any) => x.product_id === null)
      expect(l).toMatchObject({ label: 'Divers', qty: 2, unit_price: 12.5, line_total: 25 })
      expect(Number(l.vat_rate)).toBe(20)                                          // the shop's default rate
      const [row] = await sql(db, 'select misc_code from hri.sale_lines where id = $1', [l.id])
      expect(row.misc_code).toBe('6110000099991')
    }
    expect(await stockOf(s, s.products.sugar)).toBe(sugar - 3)
    expect((await sql(db, 'select count(*)::int as n from hri.stock_movements where org_id = $1', [s.org]))[0].n).toBe(moves + 3)
    await booksAgree(s)
  })

  it('refuses a "divers" line with no name or no price', async () => {
    await refused(s.caissier('create_sale', sale(s, [misc('  ', 5)], { payments: [{ method: 'cash', amount: 5 }] })), 'name_required')
    await refused(s.caissier('create_sale', sale(s, [misc('Bougies', 0)], { payments: [] })), 'bad_price')
  })

  it('belongs to a role only while the owner leaves it: without it, a manager’s code is asked', async () => {
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'sales.misc_line', p_allowed: false })
    const e = await refused(s.caissier('create_sale', sale(s, [misc('Bougies', 4)], { payments: [{ method: 'cash', amount: 4 }] })), 'approval_required')
    expect(e.detail.permissions).toEqual(['sales.misc_line'])
    expect((await s.gerant('create_sale', sale(s, [misc('Bougies', 4)], { payments: [{ method: 'cash', amount: 4 }] }))).total).toBe(4)
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'sales.misc_line', p_allowed: true })
    const ctx = await s.caissier('my_context')
    expect(ctx.memberships[0].permissions).toContain('sales.misc_line')
  })

  it('can come back: the money goes back, no stock moves', async () => {
    const r = await s.caissier('create_sale', sale(s, [misc('Sachets', 3, 4)], { payments: [{ method: 'cash', amount: 12 }] }))
    const before = await cashOf()
    const back = await s.gerant('create_sale_return', { p_org: s.org, p_return: {
      client_uuid: uuid(), sale_id: r.id, register_id: s.register, lines: [{ sale_line_id: r.lines[0].id, qty: 2 }], refund: 'cash' } })
    expect(Number(back.total)).toBe(6)
    expect(await cashOf()).toBe(before - 6)
    const [rl] = await sql(db, 'select product_id, qty from hri.sale_return_lines where return_id = $1', [back.return_id])
    expect(rl.product_id).toBeNull()
    await booksAgree(s)
  })

  it('is counted in the till day’s closing figures', async () => {
    const sess = await sessionOf()
    const sum = await s.caissier('till_misc_summary', { p_org: s.org, p_session: sess })
    // 3 sales of 2 × 12,50, 1 of 4, 1 of 4 × 3 with 2 brought back (6 left)
    expect(sum.lines).toBe(5)
    expect(Number(sum.total)).toBe(75 + 4 + 6)
    expect(sum.items[0]).toMatchObject({ label: 'Divers', code: '6110000099991' })
    expect((await s.owner('till_misc_summary', { p_org: s.org, p_session: sess })).lines).toBe(5)
  })

  it('waits on hold with the ticket and comes back as it was', async () => {
    const h = await s.caissier('hold_ticket', { p_org: s.org, p_ticket: { client_uuid: uuid(), register_id: s.register, total: 10,
      lines: [misc('Allumettes', 2.5, 4, 'ABC-1'), { product_id: s.products.sugar, qty: 1, price_level: 'gros' }] } })
    const back = await s.caissier('take_held_ticket', { p_org: s.org, p_id: h.id })
    expect(back.lines[0]).toMatchObject({ product_id: null, qty: 4, misc: { name: 'Allumettes', price: 2.5, code: 'ABC-1' } })
    expect(back.lines[1]).toMatchObject({ product_id: s.products.sugar, price_level: 'gros' })
  })
})

describe('a price level per line', () => {
  it('gives a walk-in the gros price on one line, for those who set price levels', async () => {
    for (const who of [s.owner, s.gerant]) {
      const r = await who('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 2, price_level: 'gros' }, { product_id: s.products.tea, qty: 1 }],
        { payments: [{ method: 'cash', amount: 29 }] }))
      expect(r.lines.map((l: any) => Number(l.unit_price))).toEqual([7, 15])
      expect(Number(r.lines[0].list_price)).toBe(7)
      const [row] = await sql(db, 'select price_level from hri.sale_lines where id = $1', [r.lines[0].id])
      expect(row.price_level).toBe('gros')
    }
  })

  it('asks a manager’s code from a caissier who may not choose levels, and keeps the customer’s level elsewhere', async () => {
    // Since the levels migration the caissier holds sales.price_level by default; the owner takes it away here.
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'sales.price_level', p_allowed: false })
    const e = await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 2, price_level: 'gros' }],
      { payments: [{ method: 'cash', amount: 14 }] })), 'approval_required')
    expect(e.detail.permissions).toEqual(['sales.price_override'])
    // The customer's own level needs nobody.
    const r = await s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 1, price_level: 'demi_gros' }],
      { customer_id: s.customers.fatima, payments: [{ method: 'cash', amount: 7.5 }] }))
    expect(Number(r.lines[0].unit_price)).toBe(7.5)
    await refused(s.owner('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 1, price_level: 'cheap' }], { payments: [] })), 'bad_value')
  })
})

describe('the till’s catalogue, read again in part', () => {
  it('gives the same product as the whole catalogue, with stock and cost only for those who may see them', async () => {
    for (const [who, cost] of [[s.owner, true], [s.gerant, true], [s.caissier, false]] as const) {
      const all = await who('pos_catalog', { p_org: s.org, p_register: s.register })
      const part = await who('pos_catalog_items', { p_org: s.org, p_register: s.register, p_ids: [s.products.sugar, s.products.tea] })
      expect(part.products).toHaveLength(2)
      expect(part.gone).toEqual([])
      expect(part.products[0]).toEqual(all.products.find((p: any) => p.id === part.products[0].id))
      expect('cost' in part.products[0]).toBe(cost)
    }
  })

  it('names a product no longer sold, and refuses a list too long', async () => {
    const id = (await s.gerant('upsert_product', { p_org: s.org, p_product: { name: 'Retiré bientôt', price_detail: 3 } })).id
    await s.gerant('upsert_product', { p_org: s.org, p_product: { id, name: 'Retiré bientôt', price_detail: 3, is_active: false } })
    const part = await s.caissier('pos_catalog_items', { p_org: s.org, p_register: s.register, p_ids: [id, s.products.oil] })
    expect(part.products.map((p: any) => p.id)).toEqual([s.products.oil])
    expect(part.gone).toEqual([id])
    await refused(s.caissier('pos_catalog_items', { p_org: s.org, p_register: s.register, p_ids: Array.from({ length: 201 }, () => uuid()) }), 'bad_value')
  })
})

describe('a small expense from the till', () => {
  const pay = (who: typeof s.owner, amount: number, extra: Record<string, unknown> = {}, approval?: string) => (async () =>
    who('till_expense', { p_org: s.org, p_session: await sessionOf(), p_expense: { category: 'supplies', amount, note: 'Pain pour l’équipe', client_uuid: uuid(), ...extra }, p_approval_id: approval ?? null }))()

  it('asks a caissier for a manager’s code, tied to this till and this sum, like a cash-out', async () => {
    const e = await refused(pay(s.caissier, 12), 'approval_required')
    expect(e.detail.permissions.sort()).toEqual(['cash.manage', 'expenses.manage'])
    const [{ code }] = await sql(db, 'select code from hri.registers where id = $1', [s.register])
    expect(e.detail.for).toEqual({ act: 'cash_out', target: code, amount: 12 })
    const small = await s.caissier('request_approval', { p_org: s.org, p_approver: s.gerantId, p_pin: '2222', p_permissions: ['cash.manage', 'expenses.manage'], p_for: { act: 'cash_out', target: code, amount: 5 } })
    await refused(pay(s.caissier, 12, {}, small.approval_id), 'approval_invalid')
    const ok = await s.caissier('request_approval', { p_org: s.org, p_approver: s.gerantId, p_pin: '2222', p_permissions: ['cash.manage', 'expenses.manage'], p_for: { act: 'cash_out', target: code, amount: 12 } })
    const before = await cashOf()
    const r = await pay(s.caissier, 12, {}, ok.approval_id)
    expect(await cashOf()).toBe(before - 12)
    // It lands with the charges, as the gérant's expense form writes them.
    const list = await s.gerant('list_expenses', { p_org: s.org })
    const row = (list.items ?? list.rows ?? list.expenses ?? list).find?.((x: any) => x.id === r.id)
    expect(row).toMatchObject({ category: 'supplies', method: 'cash_till' })
    expect(Number(row.amount)).toBe(12)
    const [log] = await sql(db, `select data from hri.audit_log where org_id = $1 and action = 'expense.recorded' and entity_id = $2`, [s.org, r.id])
    expect(log.data.approved_by).toBe(s.gerantId)
  })

  it('needs no code for a gérant or the owner, never pays a salary, and saves once', async () => {
    for (const who of [s.gerant, s.owner]) expect((await pay(who, 20, { category: 'transport' })).id).toBeTruthy()
    await refused(pay(s.gerant, 20, { category: 'salary' }), 'bad_category')
    await refused(pay(s.gerant, 0), 'bad_amount')
    await refused(pay(s.gerant, 5, { note: '' }), 'reason_required')
    const id = uuid()
    const a = await pay(s.gerant, 7, { client_uuid: id })
    const b = await pay(s.gerant, 7, { client_uuid: id })
    expect(b).toMatchObject({ id: a.id, duplicate: true })
  })
})
