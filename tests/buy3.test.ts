// Round 3 fixes on buying and stock, checked in the demonstration shop.
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, freshDb } from './helpers'
import { seedDemo, type DemoInfo } from '../src/lib/demoSeed'

let db: PGlite
let demo: DemoInfo
beforeAll(async () => { db = await freshDb(); demo = await seedDemo(db) }, 120000)

describe('what is owed to suppliers', () => {
  it('has parts that add up to the same total as the reports', async () => {
    const owner = as(db, demo.users[0].id)
    const d = await owner('supplier_dues', { p_org: demo.org })
    const rep = await owner('period_report', { p_org: demo.org, p_kind: 'day' })
    const parts = Number(d.invoices.amount) + Number(d.opening.amount) - Number(d.advance)
    expect(parts).toBeCloseTo(Number(d.total), 2)
    expect(Number(d.total)).toBeCloseTo(Number(rep.purchases.owed_suppliers), 2)
    // The unpaid invoices are what the deliveries list shows as left to pay.
    const list = await owner('list_purchases', { p_org: demo.org, p_limit: 200, p_filter: { unpaid: true } })
    const left = (list as any[]).reduce((n, p) => n + Number(p.due_remaining), 0)
    expect(left).toBeCloseTo(Number(d.invoices.amount), 2)
    // The demo carries an old notebook debt and a credit note kept for later: both explain the gap.
    expect(Number(d.opening.amount)).toBeGreaterThan(0)
    expect(Number(d.total)).not.toBeCloseTo(Number(d.invoices.amount), 2)
  })
})

describe('the dashboard stock alerts', () => {
  it('lists every product the counts count, empty ones first', async () => {
    const d = await as(db, demo.users[0].id)('dashboard_summary', { p_org: demo.org })
    const alerts: any[] = d.stock.alerts
    expect(alerts).toHaveLength(Number(d.stock.out) + Number(d.stock.low))
    expect(alerts.length).toBeGreaterThanOrEqual(3)
    const firstLow = alerts.findIndex((a) => Number(a.total) > 0)
    expect(alerts.slice(firstLow).every((a) => Number(a.total) > 0)).toBe(true)
    expect(alerts.slice(0, d.stock.out).every((a) => Number(a.total) <= 0)).toBe(true)
  })
})
