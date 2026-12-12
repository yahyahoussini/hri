// The demo's data is made through the API like any real day's work, so it has
// to pass the same book-keeping checks.
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, freshDb, sql } from './helpers'
import { seedDemo, type DemoInfo } from '../src/lib/demoSeed'

let db: PGlite
let demo: DemoInfo
beforeAll(async () => {
  db = await freshDb()
  demo = await seedDemo(db)
})

describe('the demo shop', () => {
  it('has an owner, a gérant and two caissiers, each with their own view', async () => {
    const [owner, gerant, caissier] = demo.users
    const team = await as(db, owner.id)('list_team', { p_org: demo.org })
    expect(team.members.map((m: any) => m.role)).toEqual(['owner', 'gerant', 'caissier', 'caissier'])
    expect(team.invitations).toHaveLength(1)
    const d = await as(db, owner.id)('dashboard_summary', { p_org: demo.org })
    expect(d.days).toHaveLength(7)
    expect(d.days.every((x: any) => x.total > 0)).toBe(true)
    expect(d.today_profit).toBeGreaterThan(0)
    expect(d.stock).toMatchObject({ out: 1 })
    expect(d.debts.over_limit).toBe(1)
    expect(d.cheques_due.count).toBe(2)
    expect(d.open_sessions).toHaveLength(1)
    // The gérant sees the same day without the profit; the caissier has no dashboard at all.
    expect((await as(db, gerant.id)('dashboard_summary', { p_org: demo.org })).today_profit).toBeNull()
    await expect(as(db, caissier.id)('dashboard_summary', { p_org: demo.org })).rejects.toThrow('hri:forbidden')
    const sessions = await as(db, gerant.id)('list_cash_sessions', { p_org: demo.org })
    expect(sessions).toHaveLength(7)
    expect(sessions.filter((s: any) => s.status === 'closed').map((s: any) => s.z_no).sort()).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('keeps its books in agreement', async () => {
    const customers = await sql(db, `
      select c.name, c.balance::float as balance, c.opening_due::float as opening_due,
             (select coalesce(sum(due_remaining), 0) from hri.sales s where s.customer_id = c.id and s.status = 'completed')::float as due,
             (select coalesce(sum(amount), 0) from hri.customer_ledger l where l.customer_id = c.id)::float as ledger
        from hri.customers c`)
    expect(customers.length).toBe(6)
    for (const c of customers) {
      expect(c.balance, c.name).toBeCloseTo(c.opening_due + c.due, 2)
      expect(c.balance, c.name).toBeCloseTo(c.ledger, 2)
    }
    const stock = await sql(db, `
      select p.name, sl.qty::float as qty,
             (select coalesce(sum(qty_delta), 0) from hri.stock_movements m where m.product_id = sl.product_id and m.warehouse_id = sl.warehouse_id)::float as moved
        from hri.stock_levels sl join hri.products p on p.id = sl.product_id`)
    for (const s of stock) expect(s.qty, s.name).toBeCloseTo(s.moved, 3)
    const [{ gaps }] = await sql(db, `
      select count(*)::int as gaps from (
        select ticket_no - lag(ticket_no) over (partition by register_id order by ticket_no) as step from hri.sales) x where step is not null and step <> 1`)
    expect(gaps).toBe(0)
  })

  it('gives the past days shop hours, whatever the hour the demo is opened at', async () => {
    const days = await sql(db, `
      select cs.z_no, to_char(cs.opened_at at time zone o.timezone, 'HH24:MI') as opened,
             (select count(*) from hri.sales s where s.cash_session_id = cs.id and (s.created_at < cs.opened_at or s.created_at > cs.closed_at))::int as outside,
             (select count(distinct date_trunc('minute', s.created_at)) from hri.sales s where s.cash_session_id = cs.id)::int as minutes,
             (select count(*) from hri.sales s join hri.customer_ledger l on l.customer_id = s.customer_id and l.kind = 'sale' and l.created_at = s.created_at
               where s.cash_session_id = cs.id)::int as on_credit_same_hour,
             (select count(*) from hri.sales s where s.cash_session_id = cs.id and s.credit_amount > 0)::int as on_credit
        from hri.cash_sessions cs join hri.organizations o on o.id = cs.org_id where cs.status = 'closed' order by cs.z_no`)
    expect(days).toHaveLength(6)
    for (const d of days) {
      expect(d.opened, `Z${d.z_no}`).toBe('08:30')
      expect(d.outside, `Z${d.z_no}`).toBe(0)
      expect(d.minutes, `Z${d.z_no}`).toBeGreaterThan(3)
      expect(d.on_credit_same_hour, `Z${d.z_no}`).toBe(d.on_credit)   // a ticket and its line in the credit book carry the same hour
    }
  })

  it('lists stock movements newest first and dates every debt', async () => {
    const gerant = as(db, demo.users[1].id)
    const moves = await gerant('list_stock_movements', { p_org: demo.org, p_limit: 500 })
    const times = moves.map((m: any) => Date.parse(m.created_at))
    expect(times).toEqual([...times].sort((x, y) => y - x))
    const customers = await gerant('list_customers', { p_org: demo.org })
    for (const c of customers) expect(Boolean(c.oldest_due_at), c.name).toBe(c.balance > 0)
  })
})
