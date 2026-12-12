-- The sales of a period by price level (r4/levels-report): how much was sold at the détail price, at the
-- demi-gros price and at the gros price, so the owner sees what the wholesale side of the shop brings and
-- what it leaves as margin.
--   · A line counts at the level it was sold at: its own level when it has one (chosen on the line, or
--     earned by the quantity), otherwise the ticket's.
--   · Always the three levels, in their order, even with nothing sold at one of them.
--   · total is what the lines brought after the ticket's discount, as in the sales by family; a ticket with
--     lines at two levels counts once at each. Returns are not taken off here.
--   · cost is what those goods cost: only readers who may see the profit get it (hri.report_seen).
-- A report kept before this migration has no by_level: the screens show the section only when it is there.

create or replace function hri.sales_by_level(p_org uuid, p_start timestamptz, p_end timestamptz, p_store uuid default null) returns jsonb
language sql stable as $$
  select jsonb_agg(jsonb_build_object(
           'level', lv.level,
           'total', coalesce(x.total, 0),
           'lines', coalesce(x.lines, 0),
           'tickets', coalesce(x.tickets, 0),
           'cost', coalesce(x.cost, 0)) order by lv.pos)
    from (values ('detail', 1), ('demi_gros', 2), ('gros', 3)) lv(level, pos)
    left join (
      select coalesce(l.price_level, s.price_level, 'detail') as level, sum(l.net_total) as total, count(*) as lines,
             count(distinct l.sale_id) as tickets, round(coalesce(sum(l.unit_qty * l.unit_cost), 0), 2) as cost
        from hri.sale_lines l join hri.sales s on s.id = l.sale_id
       where s.org_id = p_org and s.status = 'completed' and s.created_at >= p_start and s.created_at < p_end
         and (p_store is null or s.store_id = p_store)
       group by 1) x on x.level = lv.level
$$;
revoke all on function hri.sales_by_level(uuid, timestamptz, timestamptz, uuid) from public, anon, authenticated;

-- Everything a period report shows, as before, with the sales by price level. p_store narrows it to one shop of the business.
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
    'by_level', hri.sales_by_level(p_org, v_start, v_end, p_store),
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

revoke all on function hri.period_figures(uuid, date, date, uuid) from public, anon, authenticated;

-- What a reader may see of a report, as before; without the right to see the profit, the cost of each price level goes too.
create or replace function hri.report_seen(p_figures jsonb, p_profit boolean, p_salaries boolean) returns jsonb
language plpgsql immutable as $$
declare
  f   jsonb := p_figures;
  k   text;
  sal numeric;
begin
  if f is null then return null; end if;
  if not coalesce(p_profit, false) then
    f := f #- '{headline,cost}' #- '{headline,margin}' #- '{headline,margin_pct}' #- '{headline,result}'
           #- '{previous,cost}' #- '{previous,margin}' #- '{previous,margin_pct}' #- '{previous,result}'
           #- '{stock,value}';
    -- What each price level cost goes with the profit: the sales by level stay.
    if jsonb_typeof(f->'sales'->'by_level') = 'array' then
      f := jsonb_set(f, '{sales,by_level}', coalesce((select jsonb_agg(x.v - 'cost' order by x.i)
                                                        from jsonb_array_elements(f->'sales'->'by_level') with ordinality x(v, i)), '[]'::jsonb));
    end if;
  end if;
  if not coalesce(p_salaries, false) then
    foreach k in array array['headline', 'previous'] loop
      if jsonb_typeof(f->k) = 'object' and (f->k) ? 'charges' then
        sal := coalesce((f->k->>'salaries')::numeric, 0);
        f := jsonb_set(f, array[k, 'charges'], to_jsonb((f->k->>'charges')::numeric - sal));
        -- The result would give the salaries away (margin − charges): it goes with them.
        f := f #- array[k, 'salaries'] #- array[k, 'result'];
      end if;
    end loop;
    if jsonb_typeof(f->'charges') = 'object' then
      f := jsonb_set(f, '{charges}', ((f->'charges') - 'salaries') || jsonb_build_object(
             'total', coalesce((f->'charges'->>'total')::numeric, 0) - coalesce((f->'charges'->>'salaries')::numeric, 0),
             'by_category', coalesce((select jsonb_agg(c.v order by c.i) from jsonb_array_elements(f->'charges'->'by_category') with ordinality c(v, i)
                                       where c.v->>'category' is distinct from 'salary'), '[]'::jsonb)));
    end if;
    f := f || jsonb_build_object('pay_hidden', true);
  end if;
  return f;
end $$;

revoke all on function hri.report_seen(jsonb, boolean, boolean) from public, anon, authenticated;
