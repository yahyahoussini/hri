// Tableau de bord: the day at a glance for the owner and the gérant.
// Profit is the owner's alone; the database leaves it out for everyone else.
// "À faire aujourd'hui" lists what waits for the reader, each line opening its screen.
import { useState } from 'react'
import { ArrowRight, BarChart3, ClipboardList, HandCoins, Landmark, Lock, Package, PackageX, ReceiptText, ShieldCheck, ShoppingCart, Store, Truck, type LucideIcon } from 'lucide-react'
import { rpc } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import { NAV } from '../ui/Shell'
import { Badge, Card, PageHead, Refused, Spinner, Stat, WindowCard, cx, useLoad } from '../ui/kit'
import { HelpButton } from '../ui/Help'

interface Todo { code: string; count: number; amount: number | null; screen: string }

export default function Dashboard() {
  const { t, money, qty, nm, time, lang } = useI18n()
  const s = useSession()
  const sum = useLoad(() => rpc('dashboard_summary', { p_org: s.org, p_days: 7 }), [s.org])
  const todo = useLoad(() => rpc<Todo[]>('todo_today', { p_org: s.org }), [s.org])
  // Suppliers with products under their alert level: "À commander" opens Achats › Commandes.
  const reorder = useLoad(() => (s.can('purchases.manage') && s.has('purchases') ? rpc('reorder_overview', { p_org: s.org }) : Promise.resolve(null)), [s.org])
  const toOrder = Number(reorder.data?.alert_suppliers ?? 0)
  // Quotes sent and not answered yet, or accepted and not sold yet (Tickets › Devis).
  const quotes = useLoad(() => (s.can('quotes.manage') ? rpc<any[]>('list_quotes', { p_org: s.org, p_filter: { state: 'waiting', limit: 500 } }) : Promise.resolve([])), [s.org])
  const waiting = (quotes.data ?? []) as any[]
  const todoItems: Todo[] | null = todo.data ? [...todo.data, ...(waiting.length ? [{
    code: 'quotes_waiting', count: waiting.length, screen: 'tickets',
    amount: Math.round(waiting.reduce((n, q) => n + Number(q.total), 0) * 100) / 100,
  }] : [])] : null
  const d = sum.data
  if (sum.error) return <Card><Refused error={sum.error} /></Card>
  if (!d) return <Spinner />
  const today = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-MA' : lang === 'en' ? 'en-GB' : 'fr-MA', { weekday: 'long', day: 'numeric', month: 'long', numberingSystem: 'latn' }).format(new Date())
  const methods = Object.entries((d.today_by_method ?? {}) as Record<string, number>).filter(([, v]) => Number(v) > 0)
  const paidSum = methods.reduce((n, [, v]) => n + Number(v), 0) + Number(d.today.credit_given)
  const go = (id: string) => s.go(id)
  // What an owner or a gérant does most, one tap from the first screen; each shows only to those who may open it.
  const quick: Array<{ id: string; icon: LucideIcon; label: string; perm: string; main?: boolean; tab?: string }> = [
    { id: 'till', icon: ShoppingCart, label: t('ux.q_sale'), perm: 'sales.create', main: true },
    { id: 'purchases', icon: Truck, label: t('ux.q_receive'), perm: 'purchases.manage' },
    ...(toOrder > 0 ? [{ id: 'purchases', tab: 'orders', icon: ClipboardList, label: t('reorder.q_order', { n: toOrder }), perm: 'purchases.manage' }] : []),
    { id: 'customers', icon: HandCoins, label: t('ux.q_collect'), perm: 'customers.view' },
    { id: 'stock', icon: Package, label: t('ux.q_product'), perm: 'catalog.view' },
    { id: 'charges', icon: ReceiptText, label: t('ux.q_charge'), perm: 'expenses.manage' },
    { id: 'reports', icon: BarChart3, label: t('ux.q_reports'), perm: 'reports.periods' },
    { id: 'team', icon: ShieldCheck, label: t('ux.q_team'), perm: 'team.manage_cashiers' },
  ].filter((q) => s.can(q.perm))
  // Yesterday's whole day beside today's sales so far: a bar, never a rise or a fall judged before closing time.
  const dayList = (d.days ?? []) as Array<{ total: number }>
  const yesterday = dayList.length >= 2 ? Number(dayList[dayList.length - 2].total) : 0
  const pct = yesterday > 0 ? Math.round((Number(d.today.sales_total) / yesterday) * 100) : null
  return (
    <div>
      <PageHead kicker={today} title={t('dash.hello', { name: s.name.split(' ')[0] })} sub={t('dash.sub', { shop: s.m.org_name })} help={<HelpButton id="dashboard" />} />

      {quick.length > 1 && (
        <div data-testid="dash-quick" aria-label={t('ux.quick')} className="no-scrollbar -mt-1 mb-4 flex max-w-full gap-2 overflow-x-auto overscroll-x-contain pb-1">
          {quick.map((q) => (
            <button key={q.tab ? `${q.id}.${q.tab}` : q.id} type="button" data-quick={q.id} data-quick-tab={q.tab}
              onClick={() => { if (q.tab) openTab(q.tab); go(q.id) }}
              className={cx('inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-btn border px-3.5 py-2 text-[13.5px] font-bold transition',
                q.main ? 'border-brand bg-brand text-white hover:bg-brand-dark' : 'border-line bg-white text-ink shadow-card hover:border-brand hover:text-brand')}>
              <q.icon className="h-4 w-4 shrink-0" />{q.label}
            </button>
          ))}
        </div>
      )}

      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat tone="brand" label={t('dash.sales_today')} value={money(d.today.sales_total)} sub={<>
          {t('dash.tickets_avg', { n: d.today.tickets, avg: money(d.today.avg_basket) })}
          {pct !== null && (
            <span data-testid="dash-yesterday" className="mt-2 block">
              <span className="flex items-baseline justify-between gap-2 text-[12px]"><span>{t('ux.yesterday', { amount: money(yesterday) })}</span><b className="num">{t('ux.vs_yesterday', { pct })}</b></span>
              <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-white/25" dir="ltr" aria-hidden><i className="block h-full rounded-full bg-white" style={{ width: `${Math.min(pct, 100)}%` }} /></span>
            </span>
          )}
        </>} />
        <Stat label={t('dash.credit_today')} value={money(d.today.credit_given)} sub={t('dash.collected_today', { amount: money(d.today_debt_collected) })} />
        <Stat label={t('dash.owed_total')} value={money(d.debts.total)} sub={t('dash.owed_sub', { n: d.debts.customers, over: d.debts.over_limit })} />
        {d.can_see_profit
          ? <Stat label={t('dash.profit_today')} value={money(d.today_profit)} sub={t('dash.profit_sub')} />
          : <Stat locked label={t('dash.profit_today')} value={<span className="inline-flex items-center gap-2 text-[16px]"><Lock className="h-4 w-4" />{t('dash.owner_only')}</span>} sub={t('dash.profit_locked_sub')} />}
      </div>

      {todoItems && <TodoList items={todoItems} />}

      <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        <WindowCard title={t('dash.week')} right={<span className="num text-[12.5px] font-bold text-body">{money((d.days as any[]).reduce((n, x) => n + Number(x.total), 0))}</span>}>
          <WeekChart days={d.days} />
        </WindowCard>

        <WindowCard title={t('dash.paid_how')}>
          <div className="p-4">
            {paidSum <= 0 ? <p className="text-[13.5px] text-body">{t('dash.nothing_yet')}</p> : (
              <>
                <div className="flex h-3 gap-0.5 overflow-hidden rounded-full" dir="ltr" aria-hidden>
                  {methods.map(([m, v], i) => <i key={m} className={cx('h-full', ['bg-brand', 'bg-brand-accent', 'bg-brand-lav', 'bg-ink/70'][i % 4])} style={{ width: `${(Number(v) / paidSum) * 100}%` }} />)}
                  {d.today.credit_given > 0 && <i className="h-full bg-warn" style={{ width: `${(Number(d.today.credit_given) / paidSum) * 100}%` }} />}
                </div>
                <ul className="mt-3 space-y-1.5 text-[13.5px]">
                  {methods.map(([m, v], i) => (
                    <li key={m} className="flex items-center gap-2"><i className={cx('h-2.5 w-2.5 rounded-sm', ['bg-brand', 'bg-brand-accent', 'bg-brand-lav', 'bg-ink/70'][i % 4])} /><span className="flex-1 text-body">{t(`method.${m}`)}</span><b className="num">{money(v)}</b></li>
                  ))}
                  {d.today.credit_given > 0 && <li className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded-sm bg-warn" /><span className="flex-1 text-body">{t('method.credit')}</span><b className="num">{money(d.today.credit_given)}</b></li>}
                </ul>
              </>
            )}
            {(d.today.discounts > 0 || d.today_returns > 0) && (
              <div className="mt-3 border-t border-line pt-3 text-[12.5px] text-body">
                {t('dash.discounts_returns', { discounts: money(d.today.discounts), returns: money(d.today_returns) })}
              </div>
            )}
          </div>
        </WindowCard>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <Panel title={t('dash.top_products')} empty={t('dash.nothing_yet')} rows={(d.top_products as any[]).map((p, i) => ({
          key: i, lead: <Rank n={i + 1} />, main: nm(p), sub: `× ${qty(p.qty)}`, value: money(p.total) }))} />

        <Panel title={t('dash.debtors')} action={s.can('customers.view') ? { label: t('dash.see_book'), go: () => go('customers') } : undefined} empty={t('dash.no_debt')}
          rows={(d.debts.top as any[]).map((c) => ({
            key: c.id, main: c.name, sub: t('customers.limit') + ' ' + money(c.credit_limit),
            value: money(c.balance), badge: Number(c.balance) > Number(c.credit_limit)
              ? <Badge tone="bad">{Number(c.credit_limit) > 0 ? t('rep.over_limit_pct', { pct: Math.round((Number(c.balance) / Number(c.credit_limit)) * 100) }) : t('customers.over_limit')}</Badge>
              : undefined }))} />

        <Panel title={t('dash.stock_alerts')} icon={<PackageX className="h-4 w-4 text-bad" />} action={{ label: t('dash.see_stock'), go: () => go('stock') }} empty={t('dash.stock_fine')}
          head={<div className="flex flex-wrap gap-2 px-4 pt-3"><Badge tone="bad">{t('dash.n_out', { n: d.stock.out })}</Badge><Badge tone="warn">{t('dash.n_low', { n: d.stock.low })}</Badge>{d.stock.value != null && <Badge tone="brand">{t('stock.value')} {money(d.stock.value)}</Badge>}</div>}
          rows={(d.stock.alerts as any[]).map((a, i) => ({
            key: i, main: nm(a),
            sub: a.shelf != null && Number(a.shelf) < Number(a.total) ? t('dash3.min_with_total', { n: qty(a.min_stock, a.unit), total: qty(a.total, a.unit) }) : t('dash.min', { n: qty(a.min_stock, a.unit) }),
            value: qty(a.shelf != null && Number(a.shelf) < Number(a.total) ? Math.max(Number(a.shelf), 0) : a.total, a.unit), badge: <Badge tone={a.total <= 0 ? 'bad' : 'warn'}>{a.total <= 0 ? t('stock.level_out') : t('stock.level_low')}</Badge> }))}
          foot={Number(d.stock.out) + Number(d.stock.low) > (d.stock.alerts as any[]).length
            ? <button type="button" onClick={() => go('stock')} className="block w-full border-t border-line px-4 py-2.5 text-start text-[13px] font-bold text-brand hover:bg-panel/60" data-more-alerts>
                {t('dash3.more_alerts', { n: Number(d.stock.out) + Number(d.stock.low) - (d.stock.alerts as any[]).length })}
              </button>
            : undefined} />

        <Panel title={t('dash.by_cashier')} empty={t('dash.nothing_yet')} rows={(d.by_cashier as any[]).map((c, i) => ({
          key: i, main: c.name, sub: t('rep.n_tickets', { n: Number(c.tickets) }), value: money(c.total) }))} />

        <Panel title={t('dash.open_tills')} icon={<Store className="h-4 w-4 text-brand" />} empty={t('dash.no_open_till')} rows={(d.open_sessions as any[]).map((o) => ({
          key: o.session_id, main: o.register, sub: o.cashier, value: time(o.opened_at), badge: <Badge tone="ok">{t('cash.open')}</Badge> }))} />

        <Card className="flex items-center gap-4 p-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-card border-2 border-brand text-brand"><Landmark className="h-5 w-5" /></span>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-mute">{t('dash.cheques_due')}</div>
            <div className="num text-[22px] font-extrabold leading-tight">{money(d.cheques_due.amount)}</div>
            <div className="text-[12.5px] text-body">{t('dash.cheques_due_sub', { n: d.cheques_due.count })}</div>
          </div>
          {s.can('cash.manage') && <button type="button" onClick={() => go('cash')} aria-label={t('nav.cash')} className="rounded-btn p-2 text-brand hover:bg-brand-tint"><ArrowRight className="h-5 w-5 rtl:rotate-180" /></button>}
        </Card>
      </div>
    </div>
  )
}

/** What waits for the reader today; a line opens its screen when the reader may open it. */
/** Achats opens on the tab asked for. */
function openTab(tab: string) {
  try { sessionStorage.setItem('hri.buy.tab', tab) } catch { /* no storage: Achats opens as usual */ }
}

/** Tickets opens on its Devis tab. */
function openQuotes() {
  try { sessionStorage.setItem('hri.tickets.tab', 'quotes') } catch { /* no storage: Tickets opens as usual */ }
}

function TodoList({ items }: { items: Todo[] }) {
  const { t, money } = useI18n()
  const s = useSession()
  const may = (screen: string) => NAV.some((n) => n.id === screen && s.can(n.perm))
  return (
    <WindowCard className="mb-4" title={t('todo.title')} right={<ClipboardList className="h-4 w-4 text-brand" />}>
      {items.length === 0 ? <p className="px-4 py-4 text-[13.5px] text-body">{t('todo.none')}</p> : (
        <ul className="divide-y divide-line">
          {items.map((x) => {
            const body = (
              <>
                <span className="num flex h-8 min-w-8 shrink-0 items-center justify-center rounded-[8px] bg-brand-tint px-2 text-[13px] font-extrabold text-brand">{x.count}</span>
                <span className="min-w-0 flex-1 text-[14px] font-bold text-ink">{t(`todo.${x.code}`, { n: x.count })}</span>
                {x.amount != null && <span className="num whitespace-nowrap text-[14px] font-extrabold text-ink">{money(x.amount)}</span>}
              </>
            )
            return (
              <li key={x.code}>
                {may(x.screen) ? (
                  <button type="button" onClick={() => { if (x.code === 'quotes_waiting') openQuotes(); s.go(x.screen) }} className="flex w-full items-center gap-3 px-4 py-2.5 text-start hover:bg-panel/60">
                    {body}<ArrowRight className="h-4 w-4 shrink-0 text-brand rtl:rotate-180" />
                  </button>
                ) : <div className="flex items-center gap-3 px-4 py-2.5">{body}</div>}
              </li>
            )
          })}
        </ul>
      )}
    </WindowCard>
  )
}

function Rank({ n }: { n: number }) {
  return <span className="num flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] border-2 border-brand text-[12px] font-extrabold text-brand">{String(n).padStart(2, '0')}</span>
}

interface Row { key: string | number; lead?: React.ReactNode; main: string; sub?: string; value: string; badge?: React.ReactNode }
function Panel({ title, rows, empty, action, icon, head, subLabel, foot }: { title: string; rows: Row[]; empty: string; action?: { label: string; go: () => void }; icon?: React.ReactNode; head?: React.ReactNode; subLabel?: string; foot?: React.ReactNode }) {
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        {icon}<div className="flex-1 text-[14px] font-extrabold text-ink">{title}</div>
        {action && <button type="button" onClick={action.go} className="inline-flex items-center gap-1 text-[12.5px] font-bold text-brand hover:underline">{action.label}<ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" /></button>}
      </div>
      {head}
      {rows.length === 0 ? <p className="px-4 py-5 text-[13.5px] text-body">{empty}</p> : (
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <li key={r.key} className="flex items-center gap-3 px-4 py-2.5">
              {r.lead}
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-bold text-ink">{r.main}</div>
                {(r.sub || r.badge) && (
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-body">
                    {r.sub && <span className="whitespace-nowrap">{r.sub}{subLabel ? ` ${subLabel.toLowerCase()}` : ''}</span>}{r.badge}
                  </div>
                )}
              </div>
              <div className="num whitespace-nowrap text-[14px] font-extrabold text-ink">{r.value}</div>
            </li>
          ))}
        </ul>
      )}
      {foot}
    </Card>
  )
}

/** Seven days of sales. One series, so no legend; today is the solid bar. */
function WeekChart({ days }: { days: Array<{ date: string; total: number; tickets: number }> }) {
  const { t, money, lang } = useI18n()
  const [hover, setHover] = useState<number | null>(null)
  const max = Math.max(1, ...days.map((x) => Number(x.total)))
  const locale = lang === 'ar' ? 'ar-MA' : lang === 'en' ? 'en-GB' : 'fr-MA'
  const wd = new Intl.DateTimeFormat(locale, { weekday: 'short' })
  const full = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'short', numberingSystem: 'latn' })
  const last = days.length - 1
  const shown = hover ?? last
  return (
    <div className="p-4">
      <div className="mb-3 flex items-baseline justify-between gap-3 text-[13px]" aria-live="polite">
        <span className="font-bold text-ink">{days[shown] ? full.format(new Date(days[shown].date)) : ''}</span>
        <span className="text-body"><b className="num text-ink">{money(days[shown]?.total)}</b> · {t('rep.n_tickets', { n: Number(days[shown]?.tickets ?? 0) })}</span>
      </div>
      <div className="flex h-[170px] items-end gap-2 border-b border-line" dir="ltr" role="img" aria-label={t('dash.week')}>
        {days.map((x, i) => {
          const h = Math.max(2, Math.round((Number(x.total) / max) * 100))
          return (
            <button key={x.date} type="button" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
              className="group flex h-full min-w-0 flex-1 items-end justify-center outline-none" aria-label={`${full.format(new Date(x.date))}: ${money(x.total)}`}>
              <span className={cx('w-full max-w-[44px] rounded-t-[4px] transition-colors', i === last ? 'bg-brand' : i === hover ? 'bg-brand-accent' : 'bg-brand-lav group-focus-visible:bg-brand-accent')} style={{ height: `${h}%` }} />
            </button>
          )
        })}
      </div>
      <div className="mt-1.5 flex gap-2 text-center text-[11.5px] text-mute" dir="ltr">
        {days.map((x, i) => <span key={x.date} className={cx('min-w-0 flex-1 truncate', i === last && 'font-bold text-ink')}>{wd.format(new Date(x.date))}</span>)}
      </div>
      <table className="sr-only">
        <caption>{t('dash.week')}</caption>
        <tbody>{days.map((x) => <tr key={x.date}><th scope="row">{full.format(new Date(x.date))}</th><td>{money(x.total)}</td><td>{x.tickets}</td></tr>)}</tbody>
      </table>
    </div>
  )
}
