// The demo's tickets of today are spread over the morning, so "Par heure" shows the day's
// hours and each ticket shows its own time, while the books still agree.
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { freshDb, sql } from './helpers'
import { seedDemo } from '../src/lib/demoSeed'

let db: PGlite
beforeAll(async () => {
  db = await freshDb()
  await seedDemo(db)
}, 180_000)

describe('the demo shop today', () => {
  it('spreads today’s tickets over the shop’s hours so far, in order, never in the future', async () => {
    const [d] = await sql(db, `
      select extract(hour from now() at time zone o.timezone)::int as hour,
             (select count(*) from hri.sales s where s.cash_session_id = cs.id)::int as tickets,
             (select count(distinct date_trunc('minute', s.created_at)) from hri.sales s where s.cash_session_id = cs.id)::int as minutes,
             (select count(*) from hri.sales s where s.cash_session_id = cs.id and (s.created_at < cs.opened_at or s.created_at > now()))::int as outside,
             (select count(*) from hri.sales s where s.cash_session_id = cs.id
                and s.created_at < date_trunc('day', now() at time zone o.timezone) at time zone o.timezone)::int as before_midnight,
             (select count(*) from (select ticket_no, created_at, lag(created_at) over (order by ticket_no) as prev
                from hri.sales s where s.cash_session_id = cs.id) x where prev > created_at)::int as out_of_order,
             (select count(*) from hri.sales s join hri.customer_ledger l on l.customer_id = s.customer_id and l.kind = 'sale' and l.created_at = s.created_at
                where s.cash_session_id = cs.id)::int as credit_same_time,
             (select count(*) from hri.sales s where s.cash_session_id = cs.id and s.credit_amount > 0)::int as on_credit
        from hri.cash_sessions cs join hri.organizations o on o.id = cs.org_id where cs.status = 'open'`)
    expect(d.tickets).toBeGreaterThanOrEqual(8)
    expect(d.outside).toBe(0)
    expect(d.before_midnight).toBe(0)
    expect(d.out_of_order).toBe(0)
    expect(d.credit_same_time).toBe(d.on_credit)
    // Past one in the morning there is room for the hours to show.
    if (d.hour >= 1) expect(d.minutes).toBeGreaterThan(4)
  })
})
