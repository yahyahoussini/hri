-- HRI · 07.3 · Reports
-- The figures of a day, a week, a month, a year or any stretch of days; the
-- reports kept once a period is over; their sending; and the short list of
-- what needs the owner today.
--
-- Days are the shop's days (its own time zone). A day's report is due once the
-- shop's closing hour has passed; a week's after its Sunday, a month's after its
-- last day, a year's after 31 December.
-- Cost, margin and result only reach those who hold the right to see profit.

-- ───────────────────────── Tables ─────────────────────────
-- A report as it stood when its period was closed. One per shop, kind and period.
create table hri.report_archive (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references hri.organizations (id) on delete cascade,
  kind          text not null check (kind in ('day', 'week', 'month', 'year')),
  period_start  date not null,
  period_end    date not null check (period_end >= period_start),
  figures       jsonb not null,                      -- what hri.period_report_data answered at that moment
  final         boolean not null default true,       -- false: kept by hand before the period was over
  made_how      text not null default 'auto' check (made_how in ('auto', 'manual')),
  made_by       uuid,
  made_at       timestamptz not null default now(),
  unique (org_id, kind, period_start)
);
create index report_archive_org on hri.report_archive (org_id, period_end desc);

-- What is waiting to be sent, one line per report and channel.
create table hri.report_outbox (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references hri.organizations (id) on delete cascade,
  report_id   uuid not null references hri.report_archive (id) on delete cascade,
  channel     text not null check (channel in ('email', 'whatsapp')),
  send_to     text not null,
  status      text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  tries       integer not null default 0,
  last_error  text,
  sent_at     timestamptz,
  created_at  timestamptz not null default now(),
  unique (report_id, channel)
);
create index report_outbox_org on hri.report_outbox (org_id, status);

-- Which reports the shop keeps and sends. No row means yes to both.
create table hri.report_settings (
  org_id  uuid not null references hri.organizations (id) on delete cascade,
  kind    text not null check (kind in ('day', 'week', 'month', 'year')),
  keep    boolean not null default true,
  send    boolean not null default true,
  primary key (org_id, kind)
);

-- ───────────────────────── Helpers ─────────────────────────
create or replace function hri.shop_today(p_org uuid) returns date
language sql stable as $$
  select (now() at time zone o.timezone)::date from hri.organizations o where o.id = p_org
$$;

-- The last day whose closing hour has passed, on the shop's clock.
-- A shop that closes after midnight (before 6 in the morning) is closing the day before.
create or replace function hri.last_due_day(p_now timestamp, p_closing time) returns date
language sql immutable as $$
  select p_now::date - case when p_now::time >= p_closing then 0 else 1 end
                     - case when p_closing < time '06:00' then 1 else 0 end
$$;

-- The first and last day of the day, week (Monday to Sunday), month or year that holds p_day.
create or replace function hri.period_bounds(p_kind text, p_day date, out p_from date, out p_to date)
language plpgsql as $$
begin
  if p_day is null then perform hri.fail('bad_period'); end if;
  if p_kind = 'day' then
    p_from := p_day; p_to := p_day;
  elsif p_kind = 'week' then
    p_from := p_day - (extract(isodow from p_day)::integer - 1); p_to := p_from + 6;
  elsif p_kind = 'month' then
    p_from := date_trunc('month', p_day::timestamp)::date; p_to := (p_from + interval '1 month')::date - 1;
  elsif p_kind = 'year' then
    p_from := date_trunc('year', p_day::timestamp)::date; p_to := (p_from + interval '1 year')::date - 1;
  else
    perform hri.fail('bad_period');
  end if;
end $$;

-- The headline figures between two moments.
--   margin = (sales − returns) − (cost of what was sold − cost of what came back onto the shelves)
--   result = margin − charges
create or replace function hri.period_headline(p_org uuid, p_start timestamptz, p_end timestamptz, p_store uuid default null) returns jsonb
language plpgsql stable as $$
declare
  v_sales     numeric;
  v_tickets   bigint;
  v_disc      numeric;
  v_given     numeric;
  v_returns   numeric;
  v_collected numeric;
  v_purchases numeric;
  v_charges   numeric;
  v_salaries  numeric;
  v_cost      numeric;
  v_back      numeric;
  v_margin    numeric;
begin
  select coalesce(sum(s.total), 0), count(*), coalesce(sum(s.discount_total), 0), coalesce(sum(s.credit_amount), 0)
    into v_sales, v_tickets, v_disc, v_given
    from hri.sales s
   where s.org_id = p_org and s.status = 'completed' and s.created_at >= p_start and s.created_at < p_end
     and (p_store is null or s.store_id = p_store);
  select coalesce(sum(sr.total), 0) into v_returns
    from hri.sale_returns sr
   where sr.org_id = p_org and sr.created_at >= p_start and sr.created_at < p_end and (p_store is null or sr.store_id = p_store);
  select coalesce(sum(cp.amount), 0) into v_collected
    from hri.customer_payments cp
   where cp.org_id = p_org and cp.status = 'valid' and cp.created_at >= p_start and cp.created_at < p_end
     and (p_store is null or cp.store_id = p_store);
  select coalesce(sum(pu.total), 0) into v_purchases
    from hri.purchases pu
   where pu.org_id = p_org and pu.created_at >= p_start and pu.created_at < p_end
     and (p_store is null or exists (select 1 from hri.warehouses w where w.id = pu.warehouse_id and w.store_id = p_store));
  select coalesce(sum(e.amount), 0), coalesce(sum(e.amount) filter (where e.category = 'salary'), 0)
    into v_charges, v_salaries
    from hri.expenses e
   where e.org_id = p_org and e.created_at >= p_start and e.created_at < p_end and (p_store is null or e.store_id = p_store);
  select coalesce(sum(l.unit_qty * l.unit_cost), 0) into v_cost
    from hri.sale_lines l join hri.sales s on s.id = l.sale_id
   where s.org_id = p_org and s.status = 'completed' and s.created_at >= p_start and s.created_at < p_end
     and (p_store is null or s.store_id = p_store);
  -- Goods that came back and went onto the shelves again are no longer sold; goods thrown away stay a cost.
  select coalesce(sum(rl.unit_qty * l.unit_cost), 0) into v_back
    from hri.sale_return_lines rl
    join hri.sale_returns sr on sr.id = rl.return_id
    join hri.sale_lines l on l.id = rl.sale_line_id
   where sr.org_id = p_org and rl.restocked and sr.created_at >= p_start and sr.created_at < p_end
     and (p_store is null or sr.store_id = p_store);
  v_cost := round(v_cost - v_back, 2);
  v_margin := v_sales - v_returns - v_cost;
  return jsonb_build_object(
    'sales_total', v_sales,
    'tickets', v_tickets,
    'avg_ticket', case when v_tickets > 0 then round(v_sales / v_tickets, 2) else 0 end,
    'discounts', v_disc,
    'returns_total', v_returns,
    'net_sales', v_sales - v_returns,
    'credit_given', v_given,
    'credit_collected', v_collected,
    'purchases', v_purchases,
    'charges', v_charges,
    'salaries', v_salaries,
    'cost', v_cost,
    'margin', v_margin,
    'margin_pct', case when v_sales - v_returns > 0 then round(100 * v_margin / (v_sales - v_returns), 1) else 0 end,
    'result', v_margin - v_charges);
end $$;

-- Everything a period report shows. p_store narrows it to one shop of the business.
create or replace function hri.period_figures(p_org uuid, p_from date, p_to date, p_store uuid default null) returns jsonb
language plpgsql stable as $$
declare
  v_tz     text;
  v_days   integer;
  v_start  timestamptz;
  v_end    timestamptz;
  v_live   boolean;
  v_pfrom  date;
  v_pto    date;
  v_head   jsonb;
  v_prev   jsonb;
  v_sales  jsonb;
  v_ctrl   jsonb;
  v_credit jsonb;
  v_buy    jsonb;
  v_chg    jsonb;
  v_till   jsonb;
  v_stock  numeric;
  v_owed   numeric;
begin
  select o.timezone into v_tz from hri.organizations o where o.id = p_org;
  if v_tz is null or p_from is null or p_to is null or p_to < p_from or p_to - p_from > 1100 then
    perform hri.fail('bad_period');
  end if;
  v_days := p_to - p_from + 1;
  v_start := p_from::timestamp at time zone v_tz;
  v_end := (p_to + 1)::timestamp at time zone v_tz;
  v_live := v_end > now();

  -- The period just before: the year before a whole year, the month before a whole month, otherwise as many days.
  if p_from = date_trunc('year', p_from::timestamp)::date and p_to = (date_trunc('year', p_from::timestamp) + interval '1 year')::date - 1 then
    v_pfrom := (p_from - interval '1 year')::date;
  elsif p_from = date_trunc('month', p_from::timestamp)::date and p_to = (date_trunc('month', p_from::timestamp) + interval '1 month')::date - 1 then
    v_pfrom := (p_from - interval '1 month')::date;
  else
    v_pfrom := p_from - v_days;
  end if;
  v_pto := p_from - 1;

  v_head := hri.period_headline(p_org, v_start, v_end, p_store);
  v_prev := hri.period_headline(p_org, v_pfrom::timestamp at time zone v_tz, v_start, p_store) || jsonb_build_object('from', v_pfrom, 'to', v_pto);

  -- ── Sales ──
  v_sales := jsonb_build_object(
    'by_method', (
      select coalesce(jsonb_object_agg(m.method, m.amount), '{}'::jsonb) from (
        select sp.method, sum(sp.amount) as amount
          from hri.sale_payments sp join hri.sales s on s.id = sp.sale_id
         where s.org_id = p_org and s.status = 'completed' and s.created_at >= v_start and s.created_at < v_end
           and (p_store is null or s.store_id = p_store)
         group by sp.method
        union all
        select 'credit', (v_head->>'credit_given')::numeric where (v_head->>'credit_given')::numeric > 0) m),
    'by_family', (
      select coalesce(jsonb_agg(to_jsonb(x) order by x.total desc, x.name), '[]'::jsonb) from (
        select coalesce(f.name, '') as name, f.name_ar, sum(l.net_total) as total, count(*) as lines
          from hri.sale_lines l
          join hri.sales s on s.id = l.sale_id
          join hri.products p on p.id = l.product_id
          left join hri.families f on f.id = p.family_id
         where s.org_id = p_org and s.status = 'completed' and s.created_at >= v_start and s.created_at < v_end
           and (p_store is null or s.store_id = p_store)
         group by f.id, f.name, f.name_ar) x),
    'top_amount', (
      select coalesce(jsonb_agg(to_jsonb(x) order by x.total desc, x.name), '[]'::jsonb) from (
        select p.name, p.name_ar, p.unit, sum(l.unit_qty) as qty, sum(l.net_total) as total
          from hri.sale_lines l
          join hri.sales s on s.id = l.sale_id
          join hri.products p on p.id = l.product_id
         where s.org_id = p_org and s.status = 'completed' and s.created_at >= v_start and s.created_at < v_end
           and (p_store is null or s.store_id = p_store)
         group by p.id, p.name, p.name_ar, p.unit order by sum(l.net_total) desc, p.name limit 10) x),
    'top_qty', (
      select coalesce(jsonb_agg(to_jsonb(x) order by x.qty desc, x.name), '[]'::jsonb) from (
        select p.name, p.name_ar, p.unit, sum(l.unit_qty) as qty, sum(l.net_total) as total
          from hri.sale_lines l
          join hri.sales s on s.id = l.sale_id
          join hri.products p on p.id = l.product_id
         where s.org_id = p_org and s.status = 'completed' and s.created_at >= v_start and s.created_at < v_end
           and (p_store is null or s.store_id = p_store)
         group by p.id, p.name, p.name_ar, p.unit order by sum(l.unit_qty) desc, p.name limit 10) x),
    'by_cashier', (
      select coalesce(jsonb_agg(to_jsonb(x) order by x.total desc, x.name), '[]'::jsonb) from (
        select coalesce(nullif(pr.full_name, ''), '—') as name, count(*) as tickets, sum(s.total) as total
          from hri.sales s left join hri.profiles pr on pr.user_id = s.cashier_id
         where s.org_id = p_org and s.status = 'completed' and s.created_at >= v_start and s.created_at < v_end
           and (p_store is null or s.store_id = p_store)
         group by s.cashier_id, pr.full_name) x),
    'by_hour', (
      select coalesce(jsonb_agg(to_jsonb(x) order by x.hour), '[]'::jsonb) from (
        select extract(hour from s.created_at at time zone v_tz)::integer as hour, count(*) as tickets, sum(s.total) as total
          from hri.sales s
         where s.org_id = p_org and s.status = 'completed' and s.created_at >= v_start and s.created_at < v_end
           and (p_store is null or s.store_id = p_store)
         group by 1) x),
    -- Day by day up to two months; month by month beyond.
    'by_day', (
      select coalesce(jsonb_agg(jsonb_build_object('date', d.day, 'total', coalesce(t.total, 0), 'tickets', coalesce(t.tickets, 0)) order by d.day), '[]'::jsonb)
        from (select p_from + g as day from generate_series(0, case when v_days <= 62 then v_days - 1 else -1 end) g) d
        left join (
          select (s.created_at at time zone v_tz)::date as day, sum(s.total) as total, count(*) as tickets
            from hri.sales s
           where s.org_id = p_org and s.status = 'completed' and s.created_at >= v_start and s.created_at < v_end
             and (p_store is null or s.store_id = p_store)
           group by 1) t on t.day = d.day),
    'by_month', (
      select coalesce(jsonb_agg(jsonb_build_object('month', to_char(d.m, 'YYYY-MM'), 'total', coalesce(t.total, 0), 'tickets', coalesce(t.tickets, 0)) order by d.m), '[]'::jsonb)
        from (select g as m from generate_series(date_trunc('month', p_from::timestamp), date_trunc('month', p_to::timestamp), interval '1 month') g where v_days > 62) d
        left join (
          select date_trunc('month', s.created_at at time zone v_tz) as m, sum(s.total) as total, count(*) as tickets
            from hri.sales s
           where s.org_id = p_org and s.status = 'completed' and s.created_at >= v_start and s.created_at < v_end
             and (p_store is null or s.store_id = p_store)
           group by 1) t on t.m = d.m));

  -- ── What the owner keeps an eye on ──
  v_ctrl := jsonb_build_object(
    'returns', (
      select jsonb_build_object('count', count(*), 'total', coalesce(sum(sr.total), 0),
               'cash_refunded', coalesce(sum(sr.cash_refunded), 0), 'debt_reduced', coalesce(sum(sr.debt_reduced), 0))
        from hri.sale_returns sr
       where sr.org_id = p_org and sr.created_at >= v_start and sr.created_at < v_end and (p_store is null or sr.store_id = p_store)),
    'voided', (
      select jsonb_build_object('count', count(*), 'total', coalesce(sum(s.total), 0))
        from hri.sales s
       where s.org_id = p_org and s.status = 'voided' and s.voided_at >= v_start and s.voided_at < v_end
         and (p_store is null or s.store_id = p_store)),
    'discounts', (
      select jsonb_build_object('tickets', count(*), 'total', coalesce(sum(s.discount_total), 0))
        from hri.sales s
       where s.org_id = p_org and s.status = 'completed' and s.discount_total > 0 and s.created_at >= v_start and s.created_at < v_end
         and (p_store is null or s.store_id = p_store)));

  -- ── Credit: what customers owed when the period ended ──
  if v_live then
    select jsonb_build_object(
             'owed_end', coalesce(sum(c.balance), 0),
             'customers', count(*) filter (where c.balance > 0),
             'over_limit', count(*) filter (where c.balance > c.credit_limit),
             'top', (select coalesce(jsonb_agg(to_jsonb(x) order by x.balance desc, x.name), '[]'::jsonb) from (
                       select c2.name, c2.balance, c2.credit_limit
                         from hri.customers c2
                        where c2.org_id = p_org and c2.is_active and c2.balance > 0
                        order by c2.balance desc, c2.name limit 5) x))
      into v_credit
      from hri.customers c where c.org_id = p_org and c.is_active;
  else
    with b as (
      select c.id, c.name, c.credit_limit, coalesce(sum(l.amount), 0) as balance
        from hri.customers c
        left join hri.customer_ledger l on l.customer_id = c.id and l.created_at < v_end
       where c.org_id = p_org and c.is_active
       group by c.id, c.name, c.credit_limit)
    select jsonb_build_object(
             'owed_end', coalesce(sum(b.balance), 0),
             'customers', count(*) filter (where b.balance > 0),
             'over_limit', count(*) filter (where b.balance > b.credit_limit),
             'top', (select coalesce(jsonb_agg(to_jsonb(x) order by x.balance desc, x.name), '[]'::jsonb) from (
                       select b2.name, b2.balance, b2.credit_limit from b b2 where b2.balance > 0
                        order by b2.balance desc, b2.name limit 5) x))
      into v_credit
      from b;
  end if;
  v_credit := v_credit || jsonb_build_object('given', v_head->'credit_given', 'collected', v_head->'credit_collected');

  -- ── Goods bought, and what is owed to suppliers when the period ended ──
  if v_live then
    select coalesce(sum(su.balance), 0) into v_owed from hri.suppliers su where su.org_id = p_org;
  else
    select coalesce(sum(sl.amount), 0) into v_owed from hri.supplier_ledger sl where sl.org_id = p_org and sl.created_at < v_end;
  end if;
  v_buy := jsonb_build_object(
    'count', (
      select count(*) from hri.purchases pu
       where pu.org_id = p_org and pu.created_at >= v_start and pu.created_at < v_end
         and (p_store is null or exists (select 1 from hri.warehouses w where w.id = pu.warehouse_id and w.store_id = p_store))),
    'received', v_head->'purchases',
    'paid', case when p_store is null then
        (select coalesce(-sum(sl.amount), 0) from hri.supplier_ledger sl
          where sl.org_id = p_org and sl.kind = 'payment' and sl.created_at >= v_start and sl.created_at < v_end)
        + (select coalesce(sum(pu.paid), 0) from hri.purchases pu
            where pu.org_id = p_org and pu.supplier_id is null and pu.created_at >= v_start and pu.created_at < v_end)
      else
        (select coalesce(sum(pu.paid), 0) from hri.purchases pu
          where pu.org_id = p_org and pu.created_at >= v_start and pu.created_at < v_end
            and exists (select 1 from hri.warehouses w where w.id = pu.warehouse_id and w.store_id = p_store))
      end,
    'owed_suppliers', v_owed);

  -- ── Charges, salaries apart ──
  v_chg := jsonb_build_object(
    'total', v_head->'charges',
    'salaries', v_head->'salaries',
    'other', (v_head->>'charges')::numeric - (v_head->>'salaries')::numeric,
    'by_category', (
      select coalesce(jsonb_agg(to_jsonb(x) order by x.amount desc, x.category), '[]'::jsonb) from (
        select e.category, sum(e.amount) as amount, count(*) as count
          from hri.expenses e
         where e.org_id = p_org and e.created_at >= v_start and e.created_at < v_end and (p_store is null or e.store_id = p_store)
         group by e.category) x));

  -- ── Till days closed in the period ──
  select jsonb_build_object(
           'closed', count(*),
           'difference', coalesce(sum(cs.difference), 0),
           'short', coalesce(sum(cs.difference) filter (where cs.difference < 0), 0),
           'over', coalesce(sum(cs.difference) filter (where cs.difference > 0), 0),
           'sessions', coalesce(jsonb_agg(jsonb_build_object('z_no', cs.z_no, 'register', r.name, 'closed_at', cs.closed_at,
                         'expected', cs.expected_cash, 'counted', cs.counted_cash, 'difference', cs.difference) order by cs.closed_at)
                         filter (where v_days <= 62), '[]'::jsonb))
    into v_till
    from hri.cash_sessions cs join hri.registers r on r.id = cs.register_id
   where cs.org_id = p_org and cs.status = 'closed' and cs.closed_at >= v_start and cs.closed_at < v_end
     and (p_store is null or cs.store_id = p_store);

  -- ── Stock at cost when the period ended (at today's cost prices) ──
  if v_live then
    select coalesce(sum(greatest(t.total, 0) * p.cost_price), 0) into v_stock
      from hri.products p
      cross join lateral (
        select coalesce(sum(sl.qty), 0) as total from hri.stock_levels sl
         where sl.product_id = p.id
           and (p_store is null or exists (select 1 from hri.warehouses w where w.id = sl.warehouse_id and w.store_id = p_store))) t
     where p.org_id = p_org and p.is_active and p.track_stock;
  else
    select coalesce(sum(greatest(t.total, 0) * p.cost_price), 0) into v_stock
      from hri.products p
      cross join lateral (
        select coalesce(sum(sm.qty_delta), 0) as total from hri.stock_movements sm
         where sm.org_id = p_org and sm.product_id = p.id and sm.created_at < v_end
           and (p_store is null or exists (select 1 from hri.warehouses w where w.id = sm.warehouse_id and w.store_id = p_store))) t
     where p.org_id = p_org and p.is_active and p.track_stock;
  end if;

  return jsonb_build_object(
    'from', p_from, 'to', p_to, 'days', v_days, 'running', v_live,
    'headline', v_head,
    'previous', v_prev,
    'sales', v_sales,
    'control', v_ctrl,
    'credit', v_credit,
    'purchases', v_buy,
    'charges', v_chg,
    'till', v_till,
    'stock', jsonb_build_object('value', round(v_stock, 2)));
end $$;

-- The agreed door for the other parts and the back office: the whole business, both days included, no access check.
create or replace function hri.period_report_data(p_org uuid, p_from date, p_to date) returns jsonb
language sql stable as $$
  select hri.period_figures(p_org, p_from, p_to, null)
$$;

-- What a reader may see of a report: profit figures and stock value only with their rights.
create or replace function hri.report_view(p_figures jsonb, p_profit boolean, p_cost boolean) returns jsonb
language sql immutable as $$
  select case when p_cost then x.f else x.f #- '{stock,value}' end
    from (select case when p_profit then p_figures
                      else p_figures #- '{headline,cost}' #- '{headline,margin}' #- '{headline,margin_pct}' #- '{headline,result}'
                                     #- '{previous,cost}' #- '{previous,margin}' #- '{previous,margin_pct}' #- '{previous,result}'
                 end as f) x
$$;

-- Keeps a report. An automatic one never replaces a finished report; one kept by hand is made again.
create or replace function hri.keep_report(p_org uuid, p_kind text, p_from date, p_to date, p_how text, p_final boolean) returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  insert into hri.report_archive as a (org_id, kind, period_start, period_end, figures, final, made_how, made_by)
  values (p_org, p_kind, p_from, p_to, hri.period_report_data(p_org, p_from, p_to), p_final, p_how, auth.uid())
  on conflict (org_id, kind, period_start) do update
     set figures = excluded.figures, final = excluded.final, made_how = excluded.made_how, made_by = excluded.made_by,
         period_end = excluded.period_end, made_at = now()
   where not a.final or excluded.made_how = 'manual'
  returning a.id into v_id;
  return v_id;
end $$;

-- One line to send per channel the shop filled in, unless it chose not to send that kind of report.
create or replace function hri.queue_report(p_org uuid, p_report uuid, p_kind text) returns integer
language plpgsql as $$
declare
  v_o hri.organizations;
  v_n integer := 0;
begin
  select * into v_o from hri.organizations where id = p_org;
  if not coalesce((select rs.send from hri.report_settings rs where rs.org_id = p_org and rs.kind = p_kind), true) then
    return 0;
  end if;
  if nullif(trim(v_o.report_whatsapp), '') is not null then
    insert into hri.report_outbox (org_id, report_id, channel, send_to) values (p_org, p_report, 'whatsapp', trim(v_o.report_whatsapp))
    on conflict (report_id, channel) do nothing;
    if found then v_n := v_n + 1; end if;
  end if;
  if nullif(trim(v_o.report_email), '') is not null then
    insert into hri.report_outbox (org_id, report_id, channel, send_to) values (p_org, p_report, 'email', trim(v_o.report_email))
    on conflict (report_id, channel) do nothing;
    if found then v_n := v_n + 1; end if;
  end if;
  return v_n;
end $$;

-- ───────────────────────── API: reading a period ─────────────────────────
create or replace function public.period_report(p_org uuid, p_kind text, p_day date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'reports.periods');
  v_day  date := coalesce(p_day, hri.shop_today(p_org));
  v_from date;
  v_to   date;
begin
  select b.p_from, b.p_to into v_from, v_to from hri.period_bounds(p_kind, v_day) b;
  return hri.report_view(hri.period_figures(p_org, v_from, v_to, v_m.store_id),
                         hri.role_allows(p_org, v_m.role, 'reports.profit'), hri.role_allows(p_org, v_m.role, 'cost.view'))
    || jsonb_build_object(
         'kind', p_kind,
         'today', hri.shop_today(p_org),
         'can_see_profit', hri.role_allows(p_org, v_m.role, 'reports.profit'),
         'kept', (select jsonb_build_object('id', a.id, 'made_at', a.made_at, 'made_how', a.made_how, 'final', a.final)
                    from hri.report_archive a where a.org_id = p_org and a.kind = p_kind and a.period_start = v_from));
end $$;

create or replace function public.period_report_range(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'reports.periods');
begin
  return hri.report_view(hri.period_figures(p_org, p_from, p_to, v_m.store_id),
                         hri.role_allows(p_org, v_m.role, 'reports.profit'), hri.role_allows(p_org, v_m.role, 'cost.view'))
    || jsonb_build_object(
         'kind', 'range',
         'today', hri.shop_today(p_org),
         'can_see_profit', hri.role_allows(p_org, v_m.role, 'reports.profit'),
         'kept', null);
end $$;

-- ───────────────────────── API: the archive ─────────────────────────
-- Keeps every report that is due and not kept yet, a batch at a time (the caller asks again while "more" is true).
-- Anyone who may open the dashboard can trigger it; a shop without the reports part, or whose licence has
-- ended, simply gets nothing.
create or replace function public.close_due_reports(p_org uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'reports.view');
  v_o      hri.organizations;
  v_now    timestamp;
  v_last   date;             -- the last day whose closing hour has passed
  v_first  date;
  v_room   integer := 40;
  v_more   boolean := false;
  v_new    jsonb := '[]'::jsonb;
  v_r      record;
  v_id     uuid;
  v_h      jsonb;
  v_queued integer;
begin
  select * into v_o from hri.organizations where id = p_org;
  if not hri.has_module(p_org, 'reports') or hri.licence_state(p_org) in ('suspended', 'trial_ended', 'ended') then
    return jsonb_build_object('archived', v_new, 'more', false, 'pending', 0);
  end if;
  v_now := now() at time zone v_o.timezone;
  v_last := hri.last_due_day(v_now, v_o.closing_time);
  select (min(s.created_at) at time zone v_o.timezone)::date into v_first from hri.sales s where s.org_id = p_org;
  if v_first is not null and v_first <= v_last then
    v_first := greatest(v_first, v_last - 399);
    for v_r in
      select c.kind, c.d_from, c.d_to from (
        select 'day'::text as kind, 1 as rank, v_last - g as d_from, v_last - g as d_to
          from generate_series(0, v_last - v_first) g
        union all
        select 'week', 2, w.m, w.m + 6
          from (select v_first - (extract(isodow from v_first)::integer - 1) + 7 * g as m from generate_series(0, (v_last - v_first) / 7 + 1) g) w
         where w.m + 6 <= v_last
        union all
        select 'month', 3, mo.m::date, (mo.m + interval '1 month')::date - 1
          from generate_series(date_trunc('month', v_first::timestamp), date_trunc('month', v_last::timestamp), interval '1 month') mo(m)
         where (mo.m + interval '1 month')::date - 1 <= v_last
        union all
        select 'year', 4, y.m::date, (y.m + interval '1 year')::date - 1
          from generate_series(date_trunc('year', v_first::timestamp), date_trunc('year', v_last::timestamp), interval '1 year') y(m)
         where (y.m + interval '1 year')::date - 1 <= v_last) c
       where coalesce((select rs.keep from hri.report_settings rs where rs.org_id = p_org and rs.kind = c.kind), true)
         and not exists (select 1 from hri.report_archive a
                          where a.org_id = p_org and a.kind = c.kind and a.period_start = c.d_from and a.final)
       order by c.d_to desc, c.rank
       limit v_room + 1
    loop
      if v_room = 0 then v_more := true; exit; end if;
      v_id := hri.keep_report(p_org, v_r.kind, v_r.d_from, v_r.d_to, 'auto', true);
      continue when v_id is null;
      v_room := v_room - 1;
      v_queued := 0;
      -- Only a fresh report with something in it is offered for sending; old ones caught up are just kept.
      if v_r.d_to >= v_last - 1 then
        select a.figures->'headline' into v_h from hri.report_archive a where a.id = v_id;
        if (v_h->>'tickets')::bigint > 0 or (v_h->>'charges')::numeric > 0 or (v_h->>'purchases')::numeric > 0
           or (v_h->>'credit_collected')::numeric > 0 then
          v_queued := hri.queue_report(p_org, v_id, v_r.kind);
        end if;
      end if;
      v_new := v_new || jsonb_build_object('id', v_id, 'kind', v_r.kind, 'period_start', v_r.d_from, 'period_end', v_r.d_to, 'queued', v_queued);
    end loop;
  end if;
  return jsonb_build_object('archived', v_new, 'more', v_more,
    'pending', (select count(*) from hri.report_outbox ob where ob.org_id = p_org and ob.status = 'pending'));
end $$;

-- Keeps (or makes again) one report by hand, whatever the settings say.
create or replace function public.archive_report(p_org uuid, p_kind text, p_day date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'reports.periods', true);
  v_from date;
  v_to   date;
  v_id   uuid;
begin
  select b.p_from, b.p_to into v_from, v_to from hri.period_bounds(p_kind, p_day) b;
  if v_from > hri.shop_today(p_org) then perform hri.fail('bad_period'); end if;
  v_id := hri.keep_report(p_org, p_kind, v_from, v_to, 'manual', v_to < hri.shop_today(p_org));
  perform hri.audit(p_org, 'report.archived', 'report', v_id, jsonb_build_object('kind', p_kind, 'from', v_from, 'to', v_to));
  return jsonb_build_object('id', v_id, 'kind', p_kind, 'period_start', v_from, 'period_end', v_to);
end $$;

create or replace function public.list_reports(p_org uuid, p_kind text default null, p_limit integer default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'reports.periods');
  v_profit boolean := hri.role_allows(p_org, v_m.role, 'reports.profit');
  v_whole  boolean := v_m.store_id is null;     -- someone tied to one shop does not read the whole business from the list
begin
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.period_end desc, x.rank) from (
      select a.id, a.kind, a.period_start, a.period_end, a.made_at, a.made_how, a.final,
             case a.kind when 'day' then 1 when 'week' then 2 when 'month' then 3 else 4 end as rank,
             case when v_whole then (a.figures->'headline'->>'sales_total')::numeric end as sales_total,
             case when v_whole then (a.figures->'headline'->>'tickets')::bigint end as tickets,
             case when v_whole and v_profit then (a.figures->'headline'->>'margin')::numeric end as margin,
             case when v_whole and v_profit then (a.figures->'headline'->>'result')::numeric end as result,
             (select coalesce(jsonb_agg(jsonb_build_object('channel', ob.channel, 'status', ob.status, 'sent_at', ob.sent_at) order by ob.channel), '[]'::jsonb)
                from hri.report_outbox ob where ob.report_id = a.id) as sending
        from hri.report_archive a
       where a.org_id = p_org and (p_kind is null or a.kind = p_kind)
       order by a.period_end desc, case a.kind when 'day' then 1 when 'week' then 2 when 'month' then 3 else 4 end
       limit least(greatest(coalesce(p_limit, 30), 1), 400)) x), '[]'::jsonb);
end $$;

create or replace function public.get_report(p_org uuid, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'reports.periods');
  v_a hri.report_archive;
begin
  select * into v_a from hri.report_archive a where a.id = p_id and a.org_id = p_org;
  if not found then perform hri.fail('report_not_found'); end if;
  return jsonb_build_object(
    'id', v_a.id, 'kind', v_a.kind, 'period_start', v_a.period_start, 'period_end', v_a.period_end,
    'made_at', v_a.made_at, 'made_how', v_a.made_how, 'final', v_a.final,
    'can_see_profit', hri.role_allows(p_org, v_m.role, 'reports.profit'),
    -- Kept reports cover the whole business; someone tied to one shop gets their shop's figures instead.
    'figures', hri.report_view(
                 case when v_m.store_id is null then v_a.figures
                      else hri.period_figures(p_org, v_a.period_start, v_a.period_end, v_m.store_id) end,
                 hri.role_allows(p_org, v_m.role, 'reports.profit'), hri.role_allows(p_org, v_m.role, 'cost.view')),
    'sending', (select coalesce(jsonb_agg(jsonb_build_object('outbox_id', ob.id, 'channel', ob.channel, 'to', ob.send_to, 'status', ob.status,
                         'tries', ob.tries, 'sent_at', ob.sent_at) order by ob.channel), '[]'::jsonb)
                  from hri.report_outbox ob where ob.report_id = v_a.id and v_m.store_id is null));
end $$;

-- ───────────────────────── API: sending ─────────────────────────
-- Reports waiting to be sent, the newest first, each with its lines (one per channel).
create or replace function public.pending_reports(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'reports.periods');
  v_profit boolean := hri.role_allows(p_org, v_m.role, 'reports.profit');
  v_cost   boolean := hri.role_allows(p_org, v_m.role, 'cost.view');
begin
  if v_m.store_id is not null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.period_end desc, x.rank) from (
      select a.id as report_id, a.kind, a.period_start, a.period_end,
             case a.kind when 'day' then 1 when 'week' then 2 when 'month' then 3 else 4 end as rank,
             hri.report_view(a.figures, v_profit, v_cost) as figures,
             (select jsonb_agg(jsonb_build_object('outbox_id', ob.id, 'channel', ob.channel, 'to', ob.send_to, 'status', ob.status,
                       'tries', ob.tries, 'last_error', ob.last_error) order by ob.channel desc)
                from hri.report_outbox ob where ob.report_id = a.id and ob.status in ('pending', 'failed') and ob.tries < 5) as lines
        from hri.report_archive a
       where a.org_id = p_org
         and exists (select 1 from hri.report_outbox ob where ob.report_id = a.id and ob.status in ('pending', 'failed') and ob.tries < 5)
       order by a.period_end desc, case a.kind when 'day' then 1 when 'week' then 2 when 'month' then 3 else 4 end
       limit 10) x), '[]'::jsonb);
end $$;

create or replace function public.mark_report_sent(p_org uuid, p_outbox uuid, p_ok boolean, p_error text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m  hri.memberships := hri.require(p_org, 'reports.periods', true);
  v_ob hri.report_outbox;
begin
  update hri.report_outbox ob set
    tries = ob.tries + 1,
    status = case when coalesce(p_ok, false) then 'sent' else 'failed' end,
    sent_at = case when coalesce(p_ok, false) then now() else ob.sent_at end,
    last_error = case when coalesce(p_ok, false) then null else left(coalesce(nullif(trim(p_error), ''), '?'), 300) end
  where ob.id = p_outbox and ob.org_id = p_org
  returning * into v_ob;
  if not found then perform hri.fail('report_not_found'); end if;
  if v_ob.status = 'sent' then
    perform hri.audit(p_org, 'report.sent', 'report', v_ob.report_id, jsonb_build_object('channel', v_ob.channel, 'to', v_ob.send_to));
  end if;
  return jsonb_build_object('ok', true, 'status', v_ob.status, 'tries', v_ob.tries);
end $$;

-- ───────────────────────── API: which reports are kept and sent ─────────────────────────
create or replace function public.report_settings(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'reports.periods');
begin
  return jsonb_build_object(
    'kinds', (
      select jsonb_agg(jsonb_build_object('kind', k.kind, 'keep', coalesce(rs.keep, true), 'send', coalesce(rs.send, true)) order by k.rank)
        from (values ('day', 1), ('week', 2), ('month', 3), ('year', 4)) k(kind, rank)
        left join hri.report_settings rs on rs.org_id = p_org and rs.kind = k.kind),
    'kept', (select count(*) from hri.report_archive a where a.org_id = p_org),
    'waiting', (select count(*) from hri.report_outbox ob where ob.org_id = p_org and ob.status = 'pending'),
    'last_sent_at', (select max(ob.sent_at) from hri.report_outbox ob where ob.org_id = p_org and ob.status = 'sent'));
end $$;

create or replace function public.set_report_settings(p_org uuid, p_kinds jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'org.manage', true);
  v_k jsonb;
begin
  if not hri.has_module(p_org, 'reports') then perform hri.fail('module_off', jsonb_build_object('module', 'reports')); end if;
  if p_kinds is null or jsonb_typeof(p_kinds) <> 'array' then perform hri.fail('bad_value', jsonb_build_object('field', 'kinds')); end if;
  for v_k in select * from jsonb_array_elements(p_kinds) loop
    if coalesce(v_k->>'kind', '') not in ('day', 'week', 'month', 'year') then
      perform hri.fail('bad_value', jsonb_build_object('field', 'kind'));
    end if;
    insert into hri.report_settings as rs (org_id, kind, keep, send)
    values (p_org, v_k->>'kind', coalesce((v_k->>'keep')::boolean, true), coalesce((v_k->>'send')::boolean, true))
    on conflict (org_id, kind) do update set keep = excluded.keep, send = excluded.send;
  end loop;
  perform hri.audit(p_org, 'report.settings_changed', 'organization', p_org, p_kinds);
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── API: what to do today ─────────────────────────
-- A short list for the dashboard: [{code, count, amount, screen}], only for the parts the shop has
-- and the screens the reader may open. The bills, salaries and supplier invoices come from the other
-- parts' own functions, when those parts are installed.
create or replace function public.todo_today(p_org uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'reports.view');
  v_today date := hri.shop_today(p_org);
  v_out   jsonb := '[]'::jsonb;
  v_n     bigint;
  v_n2    bigint;
  v_x     numeric;
  v_due   jsonb;
  v_code  text;
begin
  -- Customers' cheques to take to the bank within a week
  if hri.role_allows(p_org, v_m.role, 'cash.manage') and hri.has_module(p_org, 'credit') then
    select count(*), coalesce(sum(c.amount), 0) into v_n, v_x
      from hri.cheques c
     where c.org_id = p_org and c.direction = 'received' and c.status = 'holding' and c.due_date <= v_today + 7;
    if v_n > 0 then
      v_out := v_out || jsonb_build_object('code', 'cheques_due', 'count', v_n, 'amount', v_x, 'screen', 'cash');
    end if;
  end if;

  -- Shelves that are empty or running low
  if hri.role_allows(p_org, v_m.role, 'catalog.view') then
    select count(*) filter (where t.total <= 0), count(*) filter (where t.total > 0 and t.total <= p.min_stock) into v_n, v_n2
      from hri.products p
      cross join lateral (select coalesce(sum(sl.qty), 0) as total from hri.stock_levels sl where sl.product_id = p.id) t
     where p.org_id = p_org and p.is_active and p.track_stock;
    if v_n > 0 then
      v_out := v_out || jsonb_build_object('code', 'stock_out', 'count', v_n, 'amount', null, 'screen', 'stock');
    end if;
    if v_n2 > 0 then
      v_out := v_out || jsonb_build_object('code', 'stock_low', 'count', v_n2, 'amount', null, 'screen', 'stock');
    end if;
  end if;

  -- Customers over their credit limit
  if hri.role_allows(p_org, v_m.role, 'customers.view') then
    select count(*), coalesce(sum(c.balance), 0) into v_n, v_x
      from hri.customers c where c.org_id = p_org and c.is_active and c.balance > c.credit_limit;
    if v_n > 0 then
      v_out := v_out || jsonb_build_object('code', 'over_limit', 'count', v_n, 'amount', v_x, 'screen', 'customers');
    end if;
  end if;

  -- Bills and salaries (the charges and staff parts)
  if to_regprocedure('hri.charges_due_data(uuid)') is not null
     and (hri.role_allows(p_org, v_m.role, 'expenses.manage') or hri.role_allows(p_org, v_m.role, 'staff.manage')) then
    execute 'select hri.charges_due_data($1)' into v_due using p_org;
    if hri.role_allows(p_org, v_m.role, 'expenses.manage') then
      foreach v_code in array array['bills_overdue', 'bills_week'] loop
        if coalesce((v_due->v_code->>'count')::bigint, 0) > 0 then
          v_out := v_out || jsonb_build_object('code', v_code, 'count', (v_due->v_code->>'count')::bigint,
                                               'amount', (v_due->v_code->>'amount')::numeric, 'screen', 'charges');
        end if;
      end loop;
    end if;
    if hri.role_allows(p_org, v_m.role, 'staff.manage') and coalesce((v_due->'salaries_due'->>'count')::bigint, 0) > 0 then
      v_out := v_out || jsonb_build_object('code', 'salaries_due', 'count', (v_due->'salaries_due'->>'count')::bigint,
                                           'amount', (v_due->'salaries_due'->>'amount')::numeric, 'screen', 'staff');
    end if;
  end if;

  -- Supplier invoices (the purchases part)
  if to_regprocedure('hri.supplier_dues_data(uuid)') is not null and hri.role_allows(p_org, v_m.role, 'purchases.manage') then
    execute 'select hri.supplier_dues_data($1)' into v_due using p_org;
    if coalesce((v_due->'overdue'->>'count')::bigint, 0) > 0 then
      v_out := v_out || jsonb_build_object('code', 'supplier_overdue', 'count', (v_due->'overdue'->>'count')::bigint,
                                           'amount', (v_due->'overdue'->>'amount')::numeric, 'screen', 'purchases');
    end if;
    if coalesce((v_due->'week'->>'count')::bigint, 0) > 0 then
      v_out := v_out || jsonb_build_object('code', 'supplier_week', 'count', (v_due->'week'->>'count')::bigint,
                                           'amount', (v_due->'week'->>'amount')::numeric, 'screen', 'purchases');
    end if;
  end if;

  -- Reports ready and not sent yet
  if hri.role_allows(p_org, v_m.role, 'reports.periods') and v_m.store_id is null then
    select count(distinct ob.report_id) into v_n from hri.report_outbox ob where ob.org_id = p_org and ob.status = 'pending';
    if v_n > 0 then
      v_out := v_out || jsonb_build_object('code', 'report_ready', 'count', v_n, 'amount', null, 'screen', 'reports');
    end if;
  end if;

  return v_out;
end $$;

-- ───────────────────────── The dashboard, once more ─────────────────────────
-- Same answer as before, field for field; only today's profit now comes from the very sum the day's
-- report uses, so the two screens can never disagree. Cheques due are the customers' cheques only.
create or replace function public.dashboard_summary(p_org uuid, p_days integer default 7) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'reports.view');
  v_profit boolean := hri.role_allows(p_org, v_m.role, 'reports.profit');
  v_cost   boolean := hri.role_allows(p_org, v_m.role, 'cost.view');
  v_days   integer := least(greatest(coalesce(p_days, 7), 1), 90);
  v_today  timestamptz := hri.day_start(p_org, 0);
  v_from   timestamptz := hri.day_start(p_org, least(greatest(coalesce(p_days, 7), 1), 90) - 1);
  v_tz     text := (select timezone from hri.organizations where id = p_org);
  v_store  uuid := v_m.store_id;   -- a member tied to one shop sees that shop only
begin
  return jsonb_build_object(
    'today', (
      select jsonb_build_object(
        'sales_total', coalesce(sum(s.total), 0),
        'tickets', count(*),
        'avg_basket', coalesce(round(avg(s.total), 2), 0),
        'credit_given', coalesce(sum(s.credit_amount), 0),
        'discounts', coalesce(sum(s.discount_total), 0))
        from hri.sales s
       where s.org_id = p_org and s.status = 'completed' and s.created_at >= v_today and (v_store is null or s.store_id = v_store)),
    'today_debt_collected', (
      select coalesce(sum(cp.amount), 0) from hri.customer_payments cp
       where cp.org_id = p_org and cp.status = 'valid' and cp.created_at >= v_today and (v_store is null or cp.store_id = v_store)),
    'today_returns', (
      select coalesce(sum(sr.total), 0) from hri.sale_returns sr
       where sr.org_id = p_org and sr.created_at >= v_today and (v_store is null or sr.store_id = v_store)),
    'today_by_method', (
      select coalesce(jsonb_object_agg(m.method, m.amount), '{}'::jsonb) from (
        select sp.method, sum(sp.amount) as amount
          from hri.sale_payments sp join hri.sales s on s.id = sp.sale_id
         where s.org_id = p_org and s.status = 'completed' and s.created_at >= v_today and (v_store is null or s.store_id = v_store)
         group by sp.method) m),
    -- The same sum as the day's report: sales − returns − cost of what was sold and not put back on the shelves.
    'today_profit', case when v_profit then
      (hri.period_headline(p_org, v_today, 'infinity'::timestamptz, v_store)->>'margin')::numeric end,
    'days', (
      select coalesce(jsonb_agg(jsonb_build_object('date', d.day, 'total', coalesce(t.total, 0), 'tickets', coalesce(t.tickets, 0)) order by d.day), '[]'::jsonb)
        from (select ((now() at time zone v_tz)::date - g) as day from generate_series(0, v_days - 1) g) d
        left join (
          select (s.created_at at time zone v_tz)::date as day, sum(s.total) as total, count(*) as tickets
            from hri.sales s
           where s.org_id = p_org and s.status = 'completed' and s.created_at >= v_from and (v_store is null or s.store_id = v_store)
           group by 1) t on t.day = d.day),
    'top_products', (
      select coalesce(jsonb_agg(to_jsonb(x) order by x.total desc), '[]'::jsonb) from (
        select p.name, p.name_ar, sum(l.unit_qty) as qty, sum(l.net_total) as total
          from hri.sale_lines l
          join hri.sales s on s.id = l.sale_id
          join hri.products p on p.id = l.product_id
         where s.org_id = p_org and s.status = 'completed' and s.created_at >= v_from and (v_store is null or s.store_id = v_store)
         group by p.id, p.name, p.name_ar order by sum(l.net_total) desc limit 5) x),
    'by_cashier', (
      select coalesce(jsonb_agg(to_jsonb(x) order by x.total desc), '[]'::jsonb) from (
        select coalesce(nullif(pr.full_name, ''), '—') as name, count(*) as tickets, sum(s.total) as total
          from hri.sales s left join hri.profiles pr on pr.user_id = s.cashier_id
         where s.org_id = p_org and s.status = 'completed' and s.created_at >= v_today and (v_store is null or s.store_id = v_store)
         group by pr.full_name) x),
    'debts', jsonb_build_object(
      'total', (select coalesce(sum(balance), 0) from hri.customers where org_id = p_org and is_active),
      'customers', (select count(*) from hri.customers where org_id = p_org and is_active and balance > 0),
      'over_limit', (select count(*) from hri.customers where org_id = p_org and is_active and balance > credit_limit),
      'top', (select coalesce(jsonb_agg(to_jsonb(x) order by x.balance desc), '[]'::jsonb) from (
                select c.id, c.name, c.balance, c.credit_limit, c.phone
                  from hri.customers c where c.org_id = p_org and c.is_active and c.balance > 0 order by c.balance desc limit 5) x)),
    'stock', (
      select jsonb_build_object(
        'low', count(*) filter (where t.total > 0 and t.total <= p.min_stock),
        'out', count(*) filter (where t.total <= 0),
        'value', case when v_cost then coalesce(sum(greatest(t.total, 0) * p.cost_price), 0) end,
        'alerts', (select coalesce(jsonb_agg(to_jsonb(a) order by a.total), '[]'::jsonb) from (
                     select p2.name, p2.name_ar, t2.total, p2.min_stock, p2.unit
                       from hri.products p2
                       cross join lateral (select coalesce(sum(sl.qty), 0) as total from hri.stock_levels sl where sl.product_id = p2.id) t2
                      where p2.org_id = p_org and p2.is_active and p2.track_stock and t2.total <= p2.min_stock
                      order by t2.total limit 6) a))
        from hri.products p
        cross join lateral (select coalesce(sum(sl.qty), 0) as total from hri.stock_levels sl where sl.product_id = p.id) t
       where p.org_id = p_org and p.is_active and p.track_stock),
    'cheques_due', (
      select jsonb_build_object('count', count(*), 'amount', coalesce(sum(amount), 0))
        from hri.cheques c
       where c.org_id = p_org and c.direction = 'received' and c.status = 'holding'
         and c.due_date <= (now() at time zone v_tz)::date + 7),
    'open_sessions', (
      select coalesce(jsonb_agg(jsonb_build_object('session_id', cs.id, 'register', r.name, 'opened_at', cs.opened_at,
               'cashier', (select full_name from hri.profiles where user_id = cs.opened_by)) order by cs.opened_at), '[]'::jsonb)
        from hri.cash_sessions cs join hri.registers r on r.id = cs.register_id
       where cs.org_id = p_org and cs.status = 'open' and (v_store is null or cs.store_id = v_store)),
    'can_see_profit', v_profit
  );
end $$;
