// Reading a client's backup: the archive is loaded into a separate database in memory,
// set to read-only, and a handful of plain queries give the shop's figures.
// Nothing is copied into the back office's own database, and the memory is freed on close.
import { PGlite } from '@electric-sql/pglite'
import { HriError } from '../../../src/lib/api'
import { BackupError, unpackBackup, type BackupLabel } from '../../../src/lib/backupFile'

export interface ShopFigures {
  shop: { name: string; city: string | null; currency: string; status: string; licence_kind: string }
  counts: { products: number; customers: number; suppliers: number; tickets: number; staff: number }
  totals: { sales_all: number; sales_30: number; tickets_30: number; stock_value: number; customers_owe: number; suppliers_owed: number }
  first_sale: string | null
  last_sale: string | null
  by_day: Array<{ day: string; total: number; tickets: number }>
  by_month: Array<{ month: string; total: number; tickets: number }>
  top_products: Array<{ name: string; qty: number; total: number }>
  debtors: Array<{ name: string; balance: number }>
  creditors: Array<{ name: string; balance: number }>
  /** What the shop's own period report says for its last 30 days of activity, when that function is in the archive. */
  period_report: unknown | null
}

const num = (v: unknown): number => Number(v ?? 0)

export async function unpackClientBackup(text: string, passphrase?: string): Promise<{ label: BackupLabel; archive: Uint8Array<ArrayBuffer> }> {
  try {
    return await unpackBackup(text, passphrase)
  } catch (e) {
    if (e instanceof BackupError) {
      throw new HriError(e.problem === 'needs_passphrase' ? 'bo_backup_needs_passphrase'
        : e.problem === 'wrong_passphrase' ? 'bo_backup_wrong_passphrase' : 'bo_backup_unreadable')
    }
    throw e
  }
}

export async function readShopFigures(archive: Uint8Array<ArrayBuffer>, orgId: string): Promise<ShopFigures> {
  let pg: PGlite
  try {
    pg = new PGlite({ loadDataDir: new Blob([archive]) })
    await pg.waitReady
  } catch {
    throw new HriError('bo_backup_unreadable')
  }
  try {
    const rows = async <T = any>(text: string, params: unknown[] = []) => (await pg.query<T>(text, params as any[])).rows
    let org = (await rows(`select id, name, city, currency, timezone, status, licence_kind from hri.organizations where id = $1`, [orgId]))[0]
    org ??= (await rows(`select id, name, city, currency, timezone, status, licence_kind from hri.organizations order by created_at limit 1`))[0]
    if (!org) throw new HriError('bo_backup_unreadable')
    const id = org.id as string
    const tz = (org.timezone as string) || 'Africa/Casablanca'

    // The shop's own period report, asked as the shop's owner would, before the copy is locked for reading.
    let period_report: unknown | null = null
    try {
      const has = (await rows<{ has: boolean }>(`select to_regprocedure('hri.period_report_data(uuid,date,date)') is not null as has`))[0]?.has
      const owner = (await rows<{ user_id: string }>(`select user_id from hri.memberships where org_id = $1 and role = 'owner' limit 1`, [id]))[0]?.user_id
      const last = (await rows<{ d: string | null }>(`select max((created_at at time zone $2)::date)::text as d from hri.sales where org_id = $1`, [id, tz]))[0]?.d
      if (has && owner && last) {
        await pg.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: owner })])
        period_report = (await rows<{ r: unknown }>(`select hri.period_report_data($1, ($2::date - 29), $2::date) as r`, [id, last]))[0]?.r ?? null
      }
    } catch {
      period_report = null
    }

    await pg.exec('set default_transaction_read_only = on')

    const c = (await rows(`select
        (select count(*) from hri.products where org_id = $1 and is_active) as products,
        (select count(*) from hri.customers where org_id = $1 and is_active) as customers,
        (select count(*) from hri.suppliers where org_id = $1 and is_active) as suppliers,
        (select count(*) from hri.sales where org_id = $1 and status = 'completed') as tickets,
        (select count(*) from hri.memberships where org_id = $1) as staff,
        (select coalesce(sum(total), 0) from hri.sales where org_id = $1 and status = 'completed') as sales_all,
        (select coalesce(sum(sl.qty * p.cost_price), 0) from hri.stock_levels sl join hri.products p on p.id = sl.product_id
           where sl.org_id = $1 and sl.qty > 0) as stock_value,
        (select coalesce(sum(balance), 0) from hri.customers where org_id = $1) as customers_owe,
        (select coalesce(sum(balance), 0) from hri.suppliers where org_id = $1 and balance > 0) as suppliers_owed,
        (select min(created_at) from hri.sales where org_id = $1 and status = 'completed') as first_sale,
        (select max(created_at) from hri.sales where org_id = $1 and status = 'completed') as last_sale,
        (select max((created_at at time zone $2)::date)::text from hri.sales where org_id = $1 and status = 'completed') as last_day`, [id, tz]))[0]
    const lastDay: string | null = c.last_day
    const by_day = lastDay ? await rows(`
        select d::date::text as day,
          coalesce((select sum(total) from hri.sales s where s.org_id = $1 and s.status = 'completed' and (s.created_at at time zone $2)::date = d::date), 0) as total,
          (select count(*) from hri.sales s where s.org_id = $1 and s.status = 'completed' and (s.created_at at time zone $2)::date = d::date) as tickets
        from generate_series($3::date - 29, $3::date, interval '1 day') d order by d`, [id, tz, lastDay]) : []
    const by_month = lastDay ? await rows(`
        select to_char(m, 'YYYY-MM') as month,
          coalesce((select sum(total) from hri.sales s where s.org_id = $1 and s.status = 'completed'
                    and date_trunc('month', (s.created_at at time zone $2)) = m), 0) as total,
          (select count(*) from hri.sales s where s.org_id = $1 and s.status = 'completed'
                    and date_trunc('month', (s.created_at at time zone $2)) = m) as tickets
        from generate_series(date_trunc('month', $3::date) - interval '11 months', date_trunc('month', $3::date), interval '1 month') m order by m`, [id, tz, lastDay]) : []
    const top = lastDay ? await rows(`
        select p.name, sum(l.unit_qty - l.returned_qty) as qty, sum(l.net_total - l.returned_amount) as total
        from hri.sale_lines l join hri.sales s on s.id = l.sale_id join hri.products p on p.id = l.product_id
        where s.org_id = $1 and s.status = 'completed' and (s.created_at at time zone $2)::date > $3::date - 90
        group by p.name order by 3 desc limit 10`, [id, tz, lastDay]) : []
    const debtors = await rows(`select name, balance from hri.customers where org_id = $1 and balance > 0 order by balance desc limit 10`, [id])
    const creditors = await rows(`select name, balance from hri.suppliers where org_id = $1 and balance > 0 order by balance desc limit 10`, [id])
    const last30 = by_day.reduce((a: { total: number; tickets: number }, r: any) => ({ total: a.total + num(r.total), tickets: a.tickets + num(r.tickets) }), { total: 0, tickets: 0 })

    return {
      shop: { name: org.name, city: org.city, currency: org.currency, status: org.status, licence_kind: org.licence_kind },
      counts: { products: num(c.products), customers: num(c.customers), suppliers: num(c.suppliers), tickets: num(c.tickets), staff: num(c.staff) },
      totals: { sales_all: num(c.sales_all), sales_30: last30.total, tickets_30: last30.tickets, stock_value: num(c.stock_value),
        customers_owe: num(c.customers_owe), suppliers_owed: num(c.suppliers_owed) },
      first_sale: c.first_sale ? new Date(c.first_sale).toISOString() : null,
      last_sale: c.last_sale ? new Date(c.last_sale).toISOString() : null,
      by_day: by_day.map((r: any) => ({ day: r.day, total: num(r.total), tickets: num(r.tickets) })),
      by_month: by_month.map((r: any) => ({ month: r.month, total: num(r.total), tickets: num(r.tickets) })),
      top_products: top.map((r: any) => ({ name: r.name, qty: num(r.qty), total: num(r.total) })),
      debtors: debtors.map((r: any) => ({ name: r.name, balance: num(r.balance) })),
      creditors: creditors.map((r: any) => ({ name: r.name, balance: num(r.balance) })),
      period_report,
    }
  } catch (e) {
    if (e instanceof HriError) throw e
    throw new HriError('bo_backup_unreadable')
  } finally {
    try { await pg.close() } catch { /* already gone */ }
  }
}
