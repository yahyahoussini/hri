// The reports: the figures of a period checked to the dirham against a small day made by hand,
// the shop's own days (not the server's), weeks and months, the reports kept once a period is over
// (catching up, never twice), what is queued for sending, who may see the profit, and what happens
// when the shop did not buy the reports part.
import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { booksAgree, freshDb, makeShop, refused, sale, sql, uuid, type Shop } from './helpers'

let db: PGlite
let zone: string          // a time zone where it is the middle of the day right now
beforeAll(async () => {
  db = await freshDb()
  // "Before closing time" and "after closing time" must both be possible to set up whatever the hour the tests run at.
  for (const z of ['UTC', 'Asia/Tokyo', 'America/Los_Angeles']) {
    const [r] = await sql<{ h: number }>(db, 'select extract(hour from now() at time zone $1)::int as h', [z])
    if (r.h >= 8 && r.h <= 19) { zone = z; break }
  }
  expect(zone).toBeTruthy()
}, 120_000)

// ───────── Small tools ─────────
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const monday = (iso: string) => addDays(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7))
const monthStart = (iso: string) => `${iso.slice(0, 8)}01`
const monthEnd = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10) }
const nextMonth = (iso: string) => addDays(monthEnd(iso), 1)

async function shopIn(tz: string, opts: { openTill?: boolean } = {}): Promise<Shop> {
  const s = await makeShop(db, opts)
  await sql(db, 'update hri.organizations set timezone = $2 where id = $1', [s.org, tz])
  return s
}
const today = async (s: Shop) => (await sql<{ d: string }>(db, 'select hri.shop_today($1)::text as d', [s.org]))[0].d

/** Whatever was written in the last minutes (and not moved yet) is dated to that day and hour on the shop's clock. */
const STAMPED = ['sales', 'sale_returns', 'customer_payments', 'expenses', 'purchases', 'customer_ledger', 'supplier_ledger', 'stock_movements', 'cash_movements']
async function moveTo(s: Shop, day: string, time: string): Promise<void> {
  const at = '($2::date + $3::time) at time zone (select timezone from hri.organizations where id = $1)'
  for (const t of STAMPED) {
    await sql(db, `update hri.${t} set created_at = ${at} where org_id = $1 and created_at > now() - interval '30 minutes'`, [s.org, day, time])
  }
  await sql(db, `update hri.sales set voided_at = ${at} where org_id = $1 and voided_at > now() - interval '30 minutes'`, [s.org, day, time])
  await sql(db, `update hri.cash_sessions set opened_at = ($2::date + time '08:00') at time zone (select timezone from hri.organizations where id = $1),
                        closed_at = ${at} where org_id = $1 and closed_at > now() - interval '30 minutes'`, [s.org, day, time])
}
const cash = (amount: number) => ({ payments: [{ method: 'cash', amount }] })
const closing = (s: Shop, shift: string) =>
  sql(db, `update hri.organizations set closing_time = date_trunc('minute', (now() at time zone timezone)::time + $2::interval) where id = $1`, [s.org, shift])
const apply = (s: Shop, licence: Record<string, unknown>) => sql(db, 'select hri.apply_licence($1, $2::jsonb) as r', [s.org, JSON.stringify(licence)])
const kept = (s: Shop) => sql<any>(db, `select kind, period_start::text, period_end::text, final, made_how from hri.report_archive where org_id = $1 order by period_end, kind`, [s.org])

/** Every report that is due between the first sale and the last closed day. */
function due(first: string, last: string): string[] {
  const out: string[] = []
  for (let d = first; d <= last; d = addDays(d, 1)) out.push(`day ${d} ${d}`)
  for (let m = monday(first); addDays(m, 6) <= last; m = addDays(m, 7)) out.push(`week ${m} ${addDays(m, 6)}`)
  for (let m = monthStart(first); monthEnd(m) <= last; m = nextMonth(m)) out.push(`month ${m} ${monthEnd(m)}`)
  for (let y = Number(first.slice(0, 4)); `${y}-12-31` <= last; y++) out.push(`year ${y}-01-01 ${y}-12-31`)
  return out.sort()
}
const names = (rows: any[]) => rows.map((r) => `${r.kind} ${r.period_start} ${r.period_end}`).sort()

// ───────── One shop, one hand-made day ─────────
let s: Shop
let T: string             // today on the shop's clock
let D: string             // the hand-made day, ten days ago
let supplier: string

describe('the figures of a period', () => {
  beforeAll(async () => {
    s = await shopIn(zone)
    T = await today(s)
    D = addDays(T, -10)

    // Morning: 5 sugars for cash (40), 2 oils for Ahmed, 16 in cash and 20 on his account (36).
    const t1 = await s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 5 }], cash(50)))
    await s.caissier('create_sale', sale(s, [{ product_id: s.products.oil, qty: 2 }], { customer_id: s.customers.ahmed, ...cash(16) }))
    await moveTo(s, D, '09:15')

    // Evening: 4 teas with 6 DH off (54); a ticket rung by mistake and cancelled (8); 2 sugars brought back (16);
    // the delivery man paid from the drawer (25) and a salary paid from the bank (100);
    // 10 sugars delivered (60), 20 paid; Ahmed gives 5; the drawer is counted 3 DH short.
    await s.gerant('create_sale', sale(s, [{ product_id: s.products.tea, qty: 4 }], { discount: 6, ...cash(54) }))
    const wrong = await s.gerant('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 1 }], cash(8)))
    await s.gerant('void_sale', { p_org: s.org, p_sale_id: wrong.id, p_reason: 'Erreur' })
    await s.gerant('create_sale_return', { p_org: s.org, p_return: { client_uuid: uuid(), sale_id: t1.id, register_id: s.register, lines: [{ sale_line_id: t1.lines[0].id, qty: 2 }], refund: 'cash' } })
    await s.gerant('record_expense', { p_org: s.org, p_expense: { amount: 25, category: 'transport', session_id: t1.cash_session_id } })
    await s.owner('record_expense', { p_org: s.org, p_expense: { amount: 100, category: 'salary', note: 'Youssef' } })
    supplier = (await s.gerant('upsert_supplier', { p_org: s.org, p_supplier: { name: 'Grossiste Derb Omar' } })).id
    await s.gerant('receive_purchase', { p_org: s.org, p_purchase: { client_uuid: uuid(), supplier_id: supplier, warehouse_id: s.warehouse, lines: [{ product_id: s.products.sugar, qty: 10, unit_cost: 6 }], paid: 20 } })
    await s.caissier('record_customer_payment', { p_org: s.org, p_payment: { client_uuid: uuid(), customer_id: s.customers.ahmed, amount: 5, method: 'cash', register_id: s.register } })
    const z = await s.gerant('cash_session_summary', { p_org: s.org, p_session: t1.cash_session_id })
    await s.gerant('close_cash_session', { p_org: s.org, p_session: t1.cash_session_id, p_counted_cash: z.expected_cash - 3 })
    await moveTo(s, D, '17:40')

    // The day after: one tea (15), and nothing else until yesterday: one sugar (8).
    await s.caissier('open_cash_session', { p_org: s.org, p_register: s.register, p_opening_float: 100 })
    await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], cash(15)))
    await moveTo(s, addDays(D, 1), '11:00')
    await s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 1 }], cash(8)))
    await moveTo(s, addDays(T, -1), '16:00')
    await booksAgree(s)
  }, 120_000)

  it('adds a day up to the dirham', async () => {
    const r = await s.owner('period_report', { p_org: s.org, p_kind: 'day', p_day: D })
    expect(r).toMatchObject({ kind: 'day', from: D, to: D, days: 1, running: false, today: T, can_see_profit: true, kept: null })
    expect(r.headline).toEqual({
      sales_total: 130, tickets: 3, avg_ticket: 43.33, discounts: 6, returns_total: 16, net_sales: 114,
      credit_given: 20, credit_collected: 5, purchases: 60, charges: 125, salaries: 100,
      cost: 92,            // 5 × 6 + 2 × 15 + 4 × 11, less the 2 sugars back on the shelf
      margin: 22, margin_pct: 19.3, result: -103,
    })
    expect(r.sales.by_method).toEqual({ cash: 110, credit: 20 })
    expect(r.sales.by_family).toEqual([{ name: 'Épicerie', name_ar: 'بقالة', total: 130, lines: 3 }])
    expect(r.sales.top_amount.map((p: any) => [p.name, p.qty, p.total])).toEqual([['Thé vert 200 g', 4, 54], ['Sucre 1 kg', 5, 40], ['Huile 1 L', 2, 36]])
    expect(r.sales.top_qty.map((p: any) => p.name)).toEqual(['Sucre 1 kg', 'Thé vert 200 g', 'Huile 1 L'])
    expect(r.sales.by_cashier).toEqual([{ name: 'Youssef', tickets: 2, total: 76 }, { name: 'Salma', tickets: 1, total: 54 }])
    expect(r.sales.by_hour).toEqual([{ hour: 9, tickets: 2, total: 76 }, { hour: 17, tickets: 1, total: 54 }])
    expect(r.sales.by_day).toEqual([{ date: D, total: 130, tickets: 3 }])
    expect(r.sales.by_month).toEqual([])
    expect(r.control).toEqual({
      returns: { count: 1, total: 16, cash_refunded: 16, debt_reduced: 0 },
      voided: { count: 1, total: 8 },
      discounts: { tickets: 1, total: 6 },
    })
    expect(r.credit).toEqual({ given: 20, collected: 5, owed_end: 15, customers: 1, over_limit: 0, top: [{ name: 'Ahmed (détail)', balance: 15, credit_limit: 500 }] })
    expect(r.purchases).toEqual({ count: 1, received: 60, paid: 20, owed_suppliers: 40 })
    expect(r.charges).toEqual({ total: 125, salaries: 100, other: 25, by_category: [{ category: 'salary', amount: 100, count: 1 }, { category: 'transport', amount: 25, count: 1 }] })
    expect(r.till).toMatchObject({ closed: 1, difference: -3, short: -3, over: 0 })
    expect(r.till.sessions).toEqual([expect.objectContaining({ z_no: 1, register: 'Caisse 1', difference: -3 })])
    expect(r.stock.value).toBe(107 * 6 + 3 * 15 + 50 * 10 + 36 * 11)      // what stood on the shelves that evening
    // The day before had nothing.
    expect(r.previous).toMatchObject({ from: addDays(D, -1), to: addDays(D, -1), sales_total: 0, tickets: 0, margin: 0, result: 0 })
  })

  it('compares with the period just before', async () => {
    const next = await s.owner('period_report', { p_org: s.org, p_kind: 'day', p_day: addDays(D, 1) })
    expect(next.headline).toMatchObject({ sales_total: 15, tickets: 1, cost: 11, margin: 4, result: 4 })
    expect(next.previous).toMatchObject({ from: D, to: D, sales_total: 130, tickets: 3, margin: 22, result: -103, charges: 125 })
    // The shelves that evening: one tea less than the evening before.
    expect(next.stock.value).toBe(107 * 6 + 3 * 15 + 50 * 10 + 35 * 11)
    // Two days together, against the two days before them.
    const two = await s.owner('period_report_range', { p_org: s.org, p_from: D, p_to: addDays(D, 1) })
    expect(two).toMatchObject({ kind: 'range', from: D, to: addDays(D, 1), days: 2 })
    expect(two.headline).toMatchObject({ sales_total: 145, tickets: 4, margin: 26, result: -99 })
    expect(two.previous).toMatchObject({ from: addDays(D, -2), to: addDays(D, -1), sales_total: 0 })
    expect(two.sales.by_day).toEqual([{ date: D, total: 130, tickets: 3 }, { date: addDays(D, 1), total: 15, tickets: 1 }])
  })

  it('runs a week from Monday to Sunday and a month from its first to its last day', async () => {
    const totals: Record<string, number> = { [D]: 130, [addDays(D, 1)]: 15, [addDays(T, -1)]: 8 }
    const sum = (from: string, to: string) => Object.entries(totals).filter(([d]) => d >= from && d <= to).reduce((a, [, v]) => a + v, 0)

    const week = await s.owner('period_report', { p_org: s.org, p_kind: 'week', p_day: D })
    expect(week).toMatchObject({ from: monday(D), to: addDays(monday(D), 6), days: 7 })
    expect(new Date(`${week.from}T00:00:00Z`).getUTCDay()).toBe(1)
    expect(week.headline.sales_total).toBe(sum(week.from, week.to))
    expect(week.sales.by_day).toHaveLength(7)
    expect(week.previous).toMatchObject({ from: addDays(week.from, -7), to: addDays(week.from, -1) })

    const month = await s.owner('period_report', { p_org: s.org, p_kind: 'month', p_day: D })
    expect(month).toMatchObject({ from: monthStart(D), to: monthEnd(D) })
    expect(month.headline.sales_total).toBe(sum(month.from, month.to))
    expect(month.sales.by_day).toHaveLength(month.days)
    // A whole month is compared with the whole month before, whatever their lengths.
    expect(month.previous).toMatchObject({ from: monthStart(addDays(month.from, -1)), to: addDays(month.from, -1) })

    const year = await s.owner('period_report', { p_org: s.org, p_kind: 'year', p_day: D })
    expect(year).toMatchObject({ from: `${D.slice(0, 4)}-01-01`, to: `${D.slice(0, 4)}-12-31` })
    expect(year.headline.sales_total).toBe(sum(year.from, year.to))
    expect(year.sales.by_day).toEqual([])                        // a year is shown month by month
    expect(year.sales.by_month).toHaveLength(12)
    expect(year.sales.by_month.reduce((a: number, m: any) => a + m.total, 0)).toBe(year.headline.sales_total)
    expect(year.previous).toMatchObject({ from: `${Number(D.slice(0, 4)) - 1}-01-01`, to: `${Number(D.slice(0, 4)) - 1}-12-31` })

    // With no day given, the period is the one running now.
    const now = await s.owner('period_report', { p_org: s.org, p_kind: 'day' })
    expect(now).toMatchObject({ from: T, to: T, running: true })
    expect(now.credit.owed_end).toBe(15)
    expect(now.purchases.owed_suppliers).toBe(40)
  })

  it('refuses a period that makes no sense', async () => {
    await refused(s.owner('period_report', { p_org: s.org, p_kind: 'decade', p_day: D }), 'bad_period')
    await refused(s.owner('period_report_range', { p_org: s.org, p_from: D, p_to: addDays(D, -1) }), 'bad_period')
    await refused(s.owner('period_report_range', { p_org: s.org, p_from: addDays(D, -2000), p_to: D }), 'bad_period')
  })

  it('keeps cost, margin and result for those who may see the profit', async () => {
    await refused(s.caissier('period_report', { p_org: s.org, p_kind: 'day', p_day: D }), 'forbidden')
    await refused(s.caissier('period_report_range', { p_org: s.org, p_from: D, p_to: D }), 'forbidden')
    const g = await s.gerant('period_report', { p_org: s.org, p_kind: 'day', p_day: D })
    expect(g.can_see_profit).toBe(false)
    // The gérant sees the charges without the 100 DH of salary, and is told so.
    expect(g.headline).toMatchObject({ sales_total: 130, charges: 25, purchases: 60 })
    expect(g.pay_hidden).toBe(true)
    expect(g.can_see_salaries).toBe(false)
    for (const part of [g.headline, g.previous]) {
      for (const k of ['cost', 'margin', 'margin_pct', 'result', 'salaries']) expect(part).not.toHaveProperty(k)
    }
    expect(g.charges).toEqual({ total: 25, other: 25, by_category: [{ category: 'transport', amount: 25, count: 1 }] })
    expect(JSON.stringify(g)).not.toContain('margin')
    for (const w of ['"salaries"', '"salary"']) expect(JSON.stringify(g)).not.toContain(w)
    // The stock's value goes with the profit, as the margin does, though the gérant sees cost prices.
    expect(g.stock).toEqual({})
    const o = await s.owner('period_report', { p_org: s.org, p_kind: 'day', p_day: D })
    expect(o.stock.value).toBe(1583)
    expect(o.headline).toMatchObject({ charges: 125, salaries: 100, margin: 22, result: -103 })
    expect(o.charges).toMatchObject({ total: 125, salaries: 100, other: 25 })
    expect(o).not.toHaveProperty('pay_hidden')
    expect((await s.gerant('period_report_range', { p_org: s.org, p_from: D, p_to: D })).headline).toMatchObject({ charges: 25 })
    // Once the owner hands over the right, the gérant sees the profit and the stock; salaries still need staff.manage.
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'gerant', p_permission: 'reports.profit', p_allowed: true })
    const g2 = await s.gerant('period_report', { p_org: s.org, p_kind: 'day', p_day: D })
    expect(g2.headline).toMatchObject({ margin: 22, charges: 25 })
    expect(g2.headline).not.toHaveProperty('result')                            // margin − charges would give the salaries away
    expect(g2.stock.value).toBe(1583)
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'gerant', p_permission: 'staff.manage', p_allowed: true })
    expect((await s.gerant('period_report', { p_org: s.org, p_kind: 'day', p_day: D })).headline).toMatchObject({ margin: 22, result: -103, salaries: 100 })
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'gerant', p_permission: 'staff.manage', p_allowed: false })
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'gerant', p_permission: 'reports.profit', p_allowed: false })
    // The dashboard follows the same rule for the stock's value.
    expect((await s.gerant('dashboard_summary', { p_org: s.org })).stock.value).toBeNull()
    expect((await s.owner('dashboard_summary', { p_org: s.org })).stock.value).toBeGreaterThan(0)
  })

  it('gives the dashboard the same profit as the day report, damaged returns included', async () => {
    const t = await s.caissier('create_sale', sale(s, [{ product_id: s.products.sugar, qty: 2 }], cash(16)))
    // One sugar comes back torn and is thrown away: 8 DH handed back, the sugar still cost 6.
    await s.gerant('create_sale_return', { p_org: s.org, p_return: { client_uuid: uuid(), sale_id: t.id, register_id: s.register, lines: [{ sale_line_id: t.lines[0].id, qty: 1, restock: false }], refund: 'cash' } })
    const d = await s.owner('dashboard_summary', { p_org: s.org })
    const r = await s.owner('period_report', { p_org: s.org, p_kind: 'day', p_day: T })
    expect(r.headline).toMatchObject({ sales_total: 16, returns_total: 8, cost: 12, margin: -4 })
    expect(d.today_profit).toBe(-4)
    expect(d.today).toMatchObject({ sales_total: 16, tickets: 1 })
    expect((await s.gerant('dashboard_summary', { p_org: s.org })).today_profit).toBeNull()
  })
})

describe('the shop\'s own days', () => {
  it('cuts the day at the shop\'s midnight, not the server\'s', async () => {
    const far = await shopIn('Pacific/Kiritimati')           // fourteen hours ahead of the server's clock
    const X = addDays(await today(far), -3)
    await far.caissier('create_sale', sale(far, [{ product_id: far.products.sugar, qty: 1 }], cash(8)))
    await moveTo(far, X, '00:30')
    await far.caissier('create_sale', sale(far, [{ product_id: far.products.sugar, qty: 2 }], cash(16)))
    await moveTo(far, X, '23:45')
    // On the server's clock those two tickets fall on two other days.
    const utc = await sql<{ d: string }>(db, `select (created_at at time zone 'UTC')::date::text as d from hri.sales where org_id = $1 order by created_at`, [far.org])
    expect(utc.map((r) => r.d)).toEqual([addDays(X, -1), X])
    const day = (d: string) => far.owner('period_report', { p_org: far.org, p_kind: 'day', p_day: d })
    expect((await day(X)).headline).toMatchObject({ tickets: 2, sales_total: 24 })
    expect((await day(X)).sales.by_hour).toEqual([{ hour: 0, tickets: 1, total: 8 }, { hour: 23, tickets: 1, total: 16 }])
    expect((await day(addDays(X, -1))).headline.tickets).toBe(0)
    expect((await day(addDays(X, 1))).headline.tickets).toBe(0)
    const span = await far.owner('period_report_range', { p_org: far.org, p_from: addDays(X, -1), p_to: addDays(X, 1) })
    expect(span.sales.by_day.map((d: any) => d.tickets)).toEqual([0, 2, 0])
  })

  it('knows the last day whose closing hour has passed', async () => {
    const last = async (now: string, closing: string) =>
      (await sql<{ d: string }>(db, 'select hri.last_due_day($1::timestamp, $2::time)::text as d', [now, closing]))[0].d
    expect(await last('2026-12-12 20:59', '21:00')).toBe('2026-12-11')
    expect(await last('2026-12-12 21:00', '21:00')).toBe('2026-12-12')
    // A shop that closes at one in the morning closes the day before.
    expect(await last('2026-12-12 23:00', '01:00')).toBe('2026-12-11')
    expect(await last('2026-12-13 00:30', '01:00')).toBe('2026-12-11')
    expect(await last('2026-12-13 01:00', '01:00')).toBe('2026-12-12')
  })
})

describe('the reports kept', () => {
  it('catches up on every report that is due, then never keeps one twice', async () => {
    await s.owner('update_org_settings', { p_org: s.org, p_settings: { report_email: 'patron@hri.example', report_whatsapp: '+212 600-000000' } })
    await closing(s, '1 hour')                                   // the shop closes in an hour: today is not due yet
    await refused(s.caissier('close_due_reports', { p_org: s.org }), 'forbidden')
    const first = await s.gerant('close_due_reports', { p_org: s.org })
    const last = addDays(T, -1)
    expect(names(first.archived)).toEqual(due(D, last))
    expect(first.archived.filter((r: any) => r.kind === 'day')).toHaveLength(10)
    expect(first.more).toBe(false)
    // Kept in full, profit included: what a reader sees is decided when they read.
    const [row] = await sql<any>(db, `select figures, final, made_how from hri.report_archive where org_id = $1 and kind = 'day' and period_start = $2`, [s.org, D])
    expect(row).toMatchObject({ final: true, made_how: 'auto' })
    expect(row.figures.headline).toMatchObject({ sales_total: 130, margin: 22, result: -103 })

    // Only a fresh report with something in it is offered for sending.
    const active = [D, addDays(D, 1), last]
    for (const r of first.archived) {
      const fresh = r.period_end >= addDays(last, -1) && active.some((d) => d >= r.period_start && d <= r.period_end)
      expect([r.kind, r.period_start, r.queued]).toEqual([r.kind, r.period_start, fresh ? 2 : 0])
    }
    expect(first.archived.find((r: any) => r.kind === 'day' && r.period_start === last).queued).toBe(2)
    expect(first.archived.find((r: any) => r.kind === 'day' && r.period_start === D).queued).toBe(0)
    expect(first.pending).toBe(first.archived.filter((r: any) => r.queued > 0).length)   // reports waiting, not lines

    const again = await s.owner('close_due_reports', { p_org: s.org })
    expect(again.archived).toEqual([])
    expect(names(await kept(s))).toEqual(due(D, last))

    // The closing hour passes: today's report is due, once.
    await closing(s, '-1 hour')
    const evening = await s.gerant('close_due_reports', { p_org: s.org })
    expect(names(evening.archived)).toEqual(due(D, T).filter((n) => !due(D, last).includes(n)))
    expect(evening.archived.find((r: any) => r.kind === 'day')).toMatchObject({ period_start: T, period_end: T, queued: 2 })
    expect((await s.gerant('close_due_reports', { p_org: s.org })).archived).toEqual([])
    expect(names(await kept(s))).toEqual(due(D, T))
  })

  it('lists the kept reports and opens one, without the profit for the gérant', async () => {
    const all = await s.owner('list_reports', { p_org: s.org })
    expect(all).toHaveLength(due(D, T).length)
    expect(all[0]).toMatchObject({ kind: 'day', period_start: T, made_how: 'auto', final: true, sales_total: 16, tickets: 1, margin: -4 })
    expect(all[0].sending.map((x: any) => [x.channel, x.status])).toEqual([['email', 'pending'], ['whatsapp', 'pending']])
    const days = await s.gerant('list_reports', { p_org: s.org, p_kind: 'day', p_limit: 3 })
    expect(days.map((r: any) => r.period_start)).toEqual([T, addDays(T, -1), addDays(T, -2)])
    expect(days[0]).toMatchObject({ sales_total: 16, margin: null, result: null })
    await refused(s.caissier('list_reports', { p_org: s.org }), 'forbidden')

    const id = all.find((r: any) => r.kind === 'day' && r.period_start === D).id
    const mine = await s.owner('get_report', { p_org: s.org, p_id: id })
    expect(mine).toMatchObject({ kind: 'day', period_start: D, period_end: D, final: true, can_see_profit: true })
    expect(mine.figures.headline).toMatchObject({ sales_total: 130, margin: 22 })
    expect(mine.figures.headline).toMatchObject({ charges: 125, salaries: 100 })
    expect(mine.figures.stock.value).toBe(1583)
    // Kept by the owner, read by the gérant: no margin, no stock value, no salaries.
    const theirs = await s.gerant('get_report', { p_org: s.org, p_id: id })
    expect(theirs.figures.headline.sales_total).toBe(130)
    expect(theirs.figures.headline.charges).toBe(25)
    expect(theirs.figures.stock).toEqual({})
    expect(JSON.stringify(theirs)).not.toContain('margin')
    for (const w of ['"salaries"', '"salary"']) expect(JSON.stringify(theirs)).not.toContain(w)
    await refused(s.owner('get_report', { p_org: s.org, p_id: uuid() }), 'report_not_found')
    await refused(s.caissier('get_report', { p_org: s.org, p_id: id }), 'forbidden')
  })

  it('queues one line per channel and remembers what was sent', async () => {
    const waiting = await s.owner('pending_reports', { p_org: s.org })
    expect(waiting[0]).toMatchObject({ kind: 'day', period_start: T, period_end: T })
    expect(waiting[0].figures.headline).toMatchObject({ sales_total: 16, margin: -4 })
    expect(waiting[0].lines.map((l: any) => [l.channel, l.to, l.status, l.tries])).toEqual([['whatsapp', '+212 600-000000', 'pending', 0], ['email', 'patron@hri.example', 'pending', 0]])
    const theirs = JSON.stringify(await s.gerant('pending_reports', { p_org: s.org }))
    for (const word of ['margin', '"salaries"', '"value"']) expect(theirs).not.toContain(word)
    await refused(s.caissier('pending_reports', { p_org: s.org }), 'forbidden')
    const before = (await s.owner('todo_today', { p_org: s.org })).find((x: any) => x.code === 'report_ready')
    expect(before).toMatchObject({ count: waiting.length, amount: null, screen: 'reports' })
    // The settings count the same reports with the same words.
    expect((await s.owner('report_settings', { p_org: s.org })).waiting).toBe(waiting.length)

    const [wa, mail] = waiting[0].lines
    expect(await s.gerant('mark_report_sent', { p_org: s.org, p_outbox: wa.outbox_id, p_ok: true })).toMatchObject({ ok: true, status: 'sent', tries: 1 })
    // A sending that failed stays in the list, with its reason, to be tried again.
    expect(await s.owner('mark_report_sent', { p_org: s.org, p_outbox: mail.outbox_id, p_ok: false, p_error: 'Pas de réseau' })).toMatchObject({ status: 'failed', tries: 1 })
    const after = await s.owner('pending_reports', { p_org: s.org })
    expect(after[0].lines).toEqual([expect.objectContaining({ channel: 'email', status: 'failed', tries: 1, last_error: 'Pas de réseau' })])
    await s.owner('mark_report_sent', { p_org: s.org, p_outbox: mail.outbox_id, p_ok: true })
    expect((await s.owner('pending_reports', { p_org: s.org })).map((r: any) => r.period_start)).not.toContain(T)
    await refused(s.owner('mark_report_sent', { p_org: s.org, p_outbox: uuid(), p_ok: true }), 'report_not_found')
    await refused(s.caissier('mark_report_sent', { p_org: s.org, p_outbox: mail.outbox_id, p_ok: true }), 'forbidden')
    const log = await sql<any>(db, `select data from hri.audit_log where org_id = $1 and action = 'report.sent' order by id`, [s.org])
    expect(log.map((r) => r.data.channel)).toEqual(['whatsapp', 'email'])
    const opened = await s.owner('get_report', { p_org: s.org, p_id: waiting[0].report_id })
    expect(opened.sending.map((x: any) => [x.channel, x.status])).toEqual([['email', 'sent'], ['whatsapp', 'sent']])
  })

  it('keeps a report by hand, and lets the automatic one replace it when the period was not over', async () => {
    await refused(s.caissier('archive_report', { p_org: s.org, p_kind: 'year', p_day: T }), 'forbidden')
    await refused(s.owner('archive_report', { p_org: s.org, p_kind: 'day', p_day: addDays(T, 1) }), 'bad_period')
    const year = `${T.slice(0, 4)}-01-01`
    if (T.slice(5) !== '12-31') {
      const mine = await s.gerant('archive_report', { p_org: s.org, p_kind: 'year', p_day: T })
      expect(mine).toMatchObject({ kind: 'year', period_start: year, period_end: `${T.slice(0, 4)}-12-31` })
      const [row] = await sql<any>(db, `select final, made_how from hri.report_archive where id = $1`, [mine.id])
      expect(row).toEqual({ final: false, made_how: 'manual' })
      expect((await s.owner('period_report', { p_org: s.org, p_kind: 'year', p_day: T })).kept).toMatchObject({ id: mine.id, made_how: 'manual', final: false })
      // When the year is over, the automatic report takes its place, once.
      const [auto] = await sql<any>(db, `select hri.keep_report($1, 'year', $2, $3, 'auto', true) as id`, [s.org, year, `${T.slice(0, 4)}-12-31`])
      expect(auto.id).toBe(mine.id)
      const [twice] = await sql<any>(db, `select hri.keep_report($1, 'year', $2, $3, 'auto', true) as id`, [s.org, year, `${T.slice(0, 4)}-12-31`])
      expect(twice.id).toBeNull()
    }
    // A finished day can be made again by hand (after a correction, say).
    const redo = await s.owner('archive_report', { p_org: s.org, p_kind: 'day', p_day: D })
    const [row] = await sql<any>(db, `select final, made_how from hri.report_archive where id = $1`, [redo.id])
    expect(row).toEqual({ final: true, made_how: 'manual' })
    expect((await sql<any>(db, `select count(*)::int as n from hri.report_archive where org_id = $1 and kind = 'day' and period_start = $2`, [s.org, D]))[0].n).toBe(1)
    const log = await sql<any>(db, `select data from hri.audit_log where org_id = $1 and action = 'report.archived' order by id desc limit 1`, [s.org])
    expect(log[0].data).toMatchObject({ kind: 'day', from: D, to: D })
  })

  it('catches up a long history a batch at a time', async () => {
    const old = await shopIn(zone)
    const t0 = await today(old)
    await closing(old, '1 hour')
    await old.caissier('create_sale', sale(old, [{ product_id: old.products.sugar, qty: 1 }], cash(8)))
    await moveTo(old, addDays(t0, -500), '10:00')
    let rounds = 0, total = 0, r: any
    do {
      r = await old.owner('close_due_reports', { p_org: old.org })
      expect(r.archived.length).toBeLessThanOrEqual(40)
      total += r.archived.length
      rounds += 1
    } while (r.more && rounds < 30)
    expect(r.more).toBe(false)
    // No further back than 400 days, the newest first.
    const first = addDays(t0, -400)
    expect(total).toBe(due(first, addDays(t0, -1)).length)
    expect(rounds).toBeGreaterThan(10)
    const rows = await kept(old)
    expect(names(rows)).toEqual(due(first, addDays(t0, -1)))
    expect((await old.owner('close_due_reports', { p_org: old.org })).archived).toEqual([])
  }, 240_000)
})

describe('which reports are kept and sent', () => {
  it('follows the owner\'s choices', async () => {
    const c = await shopIn(zone)
    const t0 = await today(c)
    await closing(c, '1 hour')
    await c.owner('update_org_settings', { p_org: c.org, p_settings: { report_whatsapp: '0600000000' } })
    await c.caissier('create_sale', sale(c, [{ product_id: c.products.sugar, qty: 1 }], cash(8)))
    await moveTo(c, addDays(t0, -9), '10:00')
    await c.caissier('create_sale', sale(c, [{ product_id: c.products.sugar, qty: 1 }], cash(8)))
    await moveTo(c, addDays(t0, -1), '10:00')

    expect((await c.gerant('report_settings', { p_org: c.org })).kinds).toEqual(['day', 'week', 'month', 'year'].map((kind) => ({ kind, keep: true, send: true })))
    await refused(c.gerant('set_report_settings', { p_org: c.org, p_kinds: [{ kind: 'week', keep: false, send: true }] }), 'forbidden')
    await refused(c.owner('set_report_settings', { p_org: c.org, p_kinds: [{ kind: 'hour', keep: true, send: true }] }), 'bad_value')
    await c.owner('set_report_settings', { p_org: c.org, p_kinds: [{ kind: 'week', keep: false, send: true }, { kind: 'day', keep: true, send: false }] })
    const set = await c.owner('report_settings', { p_org: c.org })
    expect(set.kinds).toEqual([{ kind: 'day', keep: true, send: false }, { kind: 'week', keep: false, send: true }, { kind: 'month', keep: true, send: true }, { kind: 'year', keep: true, send: true }])

    const r = await c.owner('close_due_reports', { p_org: c.org })
    expect(r.archived.filter((x: any) => x.kind === 'week')).toEqual([])            // weeks are not kept
    expect(r.archived.filter((x: any) => x.kind === 'day')).toHaveLength(9)
    expect(r.archived.filter((x: any) => x.kind === 'day').every((x: any) => x.queued === 0)).toBe(true)   // days are kept, not sent
    expect((await c.owner('report_settings', { p_org: c.org }))).toMatchObject({ kept: r.archived.length, waiting: r.pending })
    const [log] = await sql<any>(db, `select count(*)::int as n from hri.audit_log where org_id = $1 and action = 'report.settings_changed'`, [c.org])
    expect(log.n).toBe(1)
    // Switching weeks back on catches them up.
    await c.owner('set_report_settings', { p_org: c.org, p_kinds: [{ kind: 'week', keep: true, send: true }] })
    const weeks = (await c.owner('close_due_reports', { p_org: c.org })).archived
    expect(names(weeks)).toEqual(due(addDays(t0, -9), addDays(t0, -1)).filter((n) => n.startsWith('week')))
  })

  it('someone tied to one shop does not read the whole business from the archive', async () => {
    const c = await shopIn(zone)
    const t0 = await today(c)
    await closing(c, '1 hour')
    await c.owner('update_org_settings', { p_org: c.org, p_settings: { report_whatsapp: '0600000000' } })
    await c.caissier('create_sale', sale(c, [{ product_id: c.products.sugar, qty: 1 }], cash(8)))
    await moveTo(c, addDays(t0, -1), '10:00')
    await c.owner('close_due_reports', { p_org: c.org })
    await sql(db, `update hri.memberships set store_id = $2 where org_id = $1 and role = 'gerant'`, [c.org, c.store])
    const list = await c.gerant('list_reports', { p_org: c.org, p_kind: 'day' })
    expect(list[0]).toMatchObject({ period_start: addDays(t0, -1), sales_total: null, tickets: null })
    expect((await c.gerant('get_report', { p_org: c.org, p_id: list[0].id })).figures.headline.sales_total).toBe(8)   // their shop's own figures
    expect(await c.gerant('pending_reports', { p_org: c.org })).toEqual([])
    expect((await c.gerant('todo_today', { p_org: c.org })).map((x: any) => x.code)).not.toContain('report_ready')
    expect((await c.gerant('period_report', { p_org: c.org, p_kind: 'day', p_day: addDays(t0, -1) })).headline.sales_total).toBe(8)
  })
})

describe('a shop without the reports part', () => {
  it('answers module_off for the reports while the dashboard still works', async () => {
    const c = await shopIn(zone)
    await closing(c, '-1 hour')
    await c.caissier('create_sale', sale(c, [{ product_id: c.products.sugar, qty: 1 }], cash(8)))
    await apply(c, { id: 'L-R', kind: 'lifetime', modules: ['credit', 'stock', 'purchases', 'charges', 'staff'] })
    for (const call of [
      c.owner('period_report', { p_org: c.org, p_kind: 'day' }),
      c.owner('period_report_range', { p_org: c.org, p_from: '2026-01-01', p_to: '2026-01-31' }),
      c.owner('list_reports', { p_org: c.org }),
      c.owner('pending_reports', { p_org: c.org }),
      c.owner('report_settings', { p_org: c.org }),
      c.owner('set_report_settings', { p_org: c.org, p_kinds: [] }),
      c.owner('archive_report', { p_org: c.org, p_kind: 'day', p_day: '2026-01-01' }),
    ]) {
      expect((await refused(call, 'module_off')).detail).toMatchObject({ module: 'reports' })
    }
    // Nothing is kept, and nobody is refused for asking.
    expect(await c.owner('close_due_reports', { p_org: c.org })).toEqual({ archived: [], more: false, pending: 0 })
    expect(await kept(c)).toEqual([])
    const d = await c.owner('dashboard_summary', { p_org: c.org })
    expect(d.today).toMatchObject({ sales_total: 8, tickets: 1 })
    expect(d.today_profit).toBe(2)
    expect((await c.owner('todo_today', { p_org: c.org })).map((x: any) => x.code)).toEqual(['stock_low'])
    // The part comes back with a new licence, and the reports with it.
    await apply(c, { id: 'L-R2', kind: 'lifetime' })
    // The day's report is kept. (On a Sunday the week's comes with it, on a month's last day the month's.)
    const back = (await c.owner('close_due_reports', { p_org: c.org })).archived as Array<{ kind: string }>
    expect(back.filter((r) => r.kind === 'day')).toHaveLength(1)
  })

  it('keeps nothing once the licence has ended, without an error on every screen', async () => {
    const c = await shopIn(zone)
    await closing(c, '-1 hour')
    await c.caissier('create_sale', sale(c, [{ product_id: c.products.sugar, qty: 1 }], cash(8)))
    await apply(c, { id: 'L-E', kind: 'monthly', until: new Date(Date.now() - 40 * 86400000).toISOString().slice(0, 10) })
    expect((await c.owner('my_context')).memberships[0].licence.state).toBe('ended')
    expect(await c.owner('close_due_reports', { p_org: c.org })).toEqual({ archived: [], more: false, pending: 0 })
    expect((await c.owner('period_report', { p_org: c.org, p_kind: 'day' })).headline.sales_total).toBe(8)      // reading stays open
    await refused(c.owner('archive_report', { p_org: c.org, p_kind: 'day', p_day: await today(c) }), 'licence_ended')
  })
})

describe('what to do today', () => {
  it('lists what the shop itself knows, for the screens the reader may open', async () => {
    const c = await shopIn(zone)
    const t0 = await today(c)
    // Oil is low (5 for a minimum of 6); lentils run out; Ahmed goes over his limit; a cheque is due in three days.
    await c.gerant('adjust_stock', { p_org: c.org, p_warehouse: c.warehouse, p_product: c.products.lentils, p_new_qty: 0, p_note: 'Inventaire' })
    await c.gerant('create_sale', sale(c, [{ product_id: c.products.tea, qty: 35 }], { customer_id: c.customers.ahmed }))            // 525 on credit, limit 500
    await c.gerant('create_sale', sale(c, [{ product_id: c.products.sugar, qty: 10 }], { customer_id: c.customers.omar,
      payments: [{ method: 'cheque', amount: 70, cheque: { bank: 'BP', number: '123456', due_date: addDays(t0, 3) } }] }))
    await sql(db, `insert into hri.cheques (org_id, direction, supplier_id, number, amount, due_date) values ($1, 'issued', null, 'F-1', 900, $2)`, [c.org, t0])
    const owner = await c.owner('todo_today', { p_org: c.org })
    expect(owner).toEqual([
      { code: 'cheques_due', count: 1, amount: 70, screen: 'cash' },                // the cheque the shop wrote itself is not one to deposit
      { code: 'stock_out', count: 1, amount: null, screen: 'stock' },
      { code: 'stock_low', count: 1, amount: null, screen: 'stock' },
      { code: 'over_limit', count: 1, amount: 525, screen: 'customers' },
    ])
    expect((await c.owner('dashboard_summary', { p_org: c.org })).cheques_due).toEqual({ count: 1, amount: 70 })
    expect(await c.gerant('todo_today', { p_org: c.org })).toEqual(owner)
    await refused(c.caissier('todo_today', { p_org: c.org }), 'forbidden')
    // A caissier allowed to open the dashboard only gets the lines of the screens they may open.
    await c.owner('set_role_permission', { p_org: c.org, p_role: 'caissier', p_permission: 'reports.view', p_allowed: true })
    expect((await c.caissier('todo_today', { p_org: c.org })).map((x: any) => x.code)).toEqual(['stock_out', 'stock_low', 'over_limit'])
    // Without the credit part: no cheques, no customers.
    await apply(c, { id: 'L-T', kind: 'lifetime', modules: ['stock'] })
    expect((await c.owner('todo_today', { p_org: c.org })).map((x: any) => x.code)).toEqual(['stock_out', 'stock_low'])
  })

  it('adds the bills, salaries and supplier invoices when those parts are there, and only then', async () => {
    const db2 = await freshDb()
    const c = await makeShop(db2, { openTill: false })
    const codes = async (who = c.owner) => (await who('todo_today', { p_org: c.org })).map((x: any) => x.code)
    expect(await codes()).toEqual(['stock_low'])                         // nothing is due yet
    // Fixed answers in place of the charges, staff and purchases parts, to check the lines one by one.
    await db2.exec(`
      create or replace function hri.charges_due_data(p_org uuid) returns jsonb language sql stable as $f$
        select jsonb_build_object('bills_overdue', jsonb_build_object('count', 2, 'amount', 450),
                                  'bills_week', jsonb_build_object('count', 0, 'amount', 0),
                                  'salaries_due', jsonb_build_object('count', 3, 'amount', 9000)) $f$;
      create or replace function hri.supplier_dues_data(p_org uuid) returns jsonb language sql stable as $f$
        select jsonb_build_object('overdue', jsonb_build_object('count', 1, 'amount', 1200.5),
                                  'week', jsonb_build_object('count', 2, 'amount', 800)) $f$;`)
    expect(await c.owner('todo_today', { p_org: c.org })).toEqual([
      { code: 'stock_low', count: 1, amount: null, screen: 'stock' },
      { code: 'bills_overdue', count: 2, amount: 450, screen: 'charges' },      // nothing this week: no line for it
      { code: 'salaries_due', count: 3, amount: 9000, screen: 'staff' },
      { code: 'supplier_overdue', count: 1, amount: 1200.5, screen: 'purchases' },
      { code: 'supplier_week', count: 2, amount: 800, screen: 'purchases' },
    ])
    // The gérant pays bills and suppliers, not salaries.
    expect(await codes(c.gerant)).toEqual(['stock_low', 'bills_overdue', 'supplier_overdue', 'supplier_week'])
    // A part the shop did not buy says nothing, even though its function is there.
    await sql(db2, 'select hri.apply_licence($1, $2::jsonb)', [c.org, JSON.stringify({ id: 'L-P', kind: 'lifetime', modules: ['stock', 'staff', 'reports'] })])
    expect(await codes()).toEqual(['stock_low', 'salaries_due'])
    await sql(db2, 'select hri.apply_licence($1, $2::jsonb)', [c.org, JSON.stringify({ id: 'L-Q', kind: 'lifetime', modules: ['purchases'] })])
    expect(await codes()).toEqual(['stock_low', 'supplier_overdue', 'supplier_week'])
    await db2.close()
  }, 120_000)
})
