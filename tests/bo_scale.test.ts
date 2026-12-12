// The back office with 500 clients, their payments and their licences: every list a busy day needs
// answers fast enough to keep working (measured on the database in memory, as it runs in the browser).
import { beforeAll, describe, expect, it } from 'vitest'
import { freshBo, type Bo } from '../backoffice/testing/helpers'

const N = 500

describe('500 clients', () => {
  let bo: Bo
  beforeAll(async () => {
    bo = await freshBo('2027-03-10')
    await bo.sql(`
      insert into platform.clients (shop_name, owner_name, phone, whatsapp, city, kind, price, started_on, paid_until, grace_days, tills, created_by, lang)
      select 'Magasin ' || lpad(i::text, 3, '0'), 'Patron ' || i, '06' || lpad(i::text, 8, '0'), '06' || lpad(i::text, 8, '0'),
             (array['Casablanca', 'Fès', 'Rabat', 'Marrakech', 'Tanger'])[1 + i % 5],
             case when i % 10 = 0 then 'trial' when i % 7 = 0 then 'yearly' when i % 13 = 0 then 'lifetime' else 'monthly' end,
             case when i % 10 = 0 then 0 when i % 7 = 0 then 2400 when i % 13 = 0 then 6000 else 300 end,
             date '2026-06-01' + (i % 200),
             case when i % 13 = 0 and i % 10 <> 0 and i % 7 <> 0 then null else date '2027-03-10' + (i % 60) - 20 end,
             7, 1 + i % 3, $1::uuid, (array['fr', 'ar', 'en'])[1 + i % 3]
      from generate_series(1, ${N}) i`, [bo.owner])
    await bo.sql(`
      insert into platform.charges (client_id, kind, charged_on, amount, created_by)
      select id, 'period', started_on, price, $1::uuid from platform.clients where price > 0`, [bo.owner])
    await bo.sql(`
      insert into platform.payments (id, client_id, receipt_no, paid_on, amount, method, created_by)
      select gen_random_uuid(), id, 'R-2027-' || lpad(row_number() over (order by shop_name)::text, 5, '0'), started_on, price, 'cash', $1::uuid
      from platform.clients where price > 0 and right(shop_name, 1) <> '3'`, [bo.owner])
    await bo.sql(`
      insert into platform.licences (id, client_id, reason, kind, issued, until, grace, tills, modules, device, code, public_key, made_by, made_at, sent_at, sent_how)
      select 'L-' || lpad(row_number() over (order by shop_name)::text, 6, '0'), id, 'new', kind, started_on, paid_until, grace_days, tills, modules,
             null, 'HRI1.x', 'k', $1::uuid, started_on + interval '1 hour',
             case when right(shop_name, 1) <> '9' then started_on + interval '2 hours' end, 'whatsapp'
      from platform.clients`, [bo.owner])
  }, 120_000)

  const timed = async <T>(what: string, run: () => Promise<T>, limit: number): Promise<T> => {
    const t0 = performance.now()
    const r = await run()
    const ms = performance.now() - t0
    console.log(`${what}: ${Math.round(ms)} ms`)
    expect(ms, what).toBeLessThan(limit)
    return r
  }

  it('lists, searches and finds what is due fast enough', async () => {
    const all = await timed('clients list', () => bo.as(bo.owner, 'bo_clients'), 4000)
    expect(all.clients ?? all.rows ?? all).toBeTruthy()
    await timed('search by name', () => bo.as(bo.owner, 'bo_clients', { p_filter: { q: 'magasin 42' } }), 4000)
    const due = await timed('due today', () => bo.as(bo.owner, 'bo_due'), 6000)
    expect(due.items.length).toBeGreaterThan(50)
    expect(due.clients).toBe(N)
    await timed('due today (support)', () => bo.as(bo.support, 'bo_due'), 6000)
    await timed('licences', () => bo.as(bo.owner, 'bo_licences'), 4000)
    await timed('licences search', () => bo.as(bo.owner, 'bo_licences', { p_filter: { q: 'magasin 1' } }), 4000)
    await timed('money', () => bo.as(bo.owner, 'bo_money'), 4000)
    const one = (await bo.sql(`select id, ref from platform.clients order by shop_name limit 1`))[0]
    await timed('one client', () => bo.as(bo.owner, 'bo_client', { p_id: one.id }), 1500)
    await timed('search by reference', () => bo.as(bo.owner, 'bo_clients', { p_filter: { q: one.ref } }), 4000)
  }, 120_000)
})
