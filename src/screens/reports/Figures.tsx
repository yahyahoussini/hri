// The figures of one period, in cards: the same for a period being read and for a kept report.
// Charts are plain bars in one colour with their values written on them; each can turn into a table.
import { useState, type ReactNode } from 'react'
import { BarChart3, Table2 } from 'lucide-react'
import { useI18n } from '../../lib/i18n'
import { Badge, Card, Stat, cx } from '../../ui/kit'
import { levelRows, monthLabel, movement, pct, timeKey, type Figures as F, type Kind } from './text'

export interface BarRow { key: string; label: string; value: number; note?: string; /** an empty hour, drawn to give the bars their place */ pad?: boolean }

/** The change against the period before, as a small coloured word: a percentage against a positive base,
 *  otherwise the difference itself (in dirhams, or as a count). Green when the change is good. */
export function Delta({ now, before, lowerIsBetter, count }: { now: number | undefined; before: number | undefined; lowerIsBetter?: boolean; count?: boolean }) {
  const { t, money } = useI18n()
  const mv = movement(now, before, count ? String : money)
  if (mv === null) return <span>{t('rep.no_before')}</span>
  const good = lowerIsBetter ? mv.diff < 0 : mv.diff > 0
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge tone={mv.diff === 0 ? 'neutral' : good ? 'ok' : 'bad'}><span dir="ltr">{mv.text}</span></Badge>
      <span>{t('rep.vs_before')}</span>
    </span>
  )
}

function Section({ title, right, children, className }: { title: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Card className={cx('overflow-hidden', className)}>
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <h2 className="flex-1 text-[14px] font-extrabold text-ink">{title}</h2>
        {right}
      </div>
      {children}
    </Card>
  )
}

/** Label and value lines. */
function KV({ rows }: { rows: Array<{ label: ReactNode; value: ReactNode; note?: ReactNode; strong?: boolean } | false> }) {
  return (
    <dl className="divide-y divide-line">
      {rows.filter(Boolean).map((r, i) => r && (
        <div key={i} className="flex items-baseline gap-3 px-4 py-2.5">
          <dt className="min-w-0 flex-1 text-[13.5px] text-body">{r.label}{r.note && <span className="ms-2 text-[12px] text-mute">{r.note}</span>}</dt>
          <dd className={cx('num whitespace-nowrap text-[14px]', r.strong ? 'font-extrabold text-ink' : 'font-bold text-ink')}>{r.value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Bars, or the same numbers as a table. `columns` stands them upright (for time); otherwise they lie down. */
export function Chart({ title, rows, fmt, columns, empty, valueHead }: {
  title: string; rows: BarRow[]; fmt: (n: number) => string; columns?: boolean; empty: string; valueHead: string
}) {
  const { t } = useI18n()
  const [table, setTable] = useState(false)
  const max = Math.max(0, ...rows.map((r) => Number(r.value)))
  const toggle = rows.length > 0 && (
    <button type="button" aria-pressed={table} onClick={() => setTable((x) => !x)}
      className="inline-flex items-center gap-1 rounded-btn px-2 py-1 text-[12px] font-bold text-brand hover:bg-brand-tint">
      {table ? <BarChart3 className="h-3.5 w-3.5" /> : <Table2 className="h-3.5 w-3.5" />}{table ? t('rep.show_bars') : t('rep.show_table')}
    </button>
  )
  const width = (v: number) => (max > 0 ? Math.max(1, (Math.max(0, Number(v)) / max) * 100) : 0)
  return (
    <Section title={title} right={toggle}>
      {rows.length === 0 ? <p className="px-4 py-5 text-[13.5px] text-body">{empty}</p> : table ? (
        <div className="overflow-x-auto">
          <table className="w-full text-[13.5px]">
            <thead><tr className="text-start text-[11.5px] uppercase tracking-wider text-mute"><th className="px-4 py-2 text-start font-bold">{title}</th><th className="px-4 py-2 text-end font-bold">{valueHead}</th></tr></thead>
            <tbody className="divide-y divide-line">
              {rows.filter((r) => !r.pad).map((r) => <tr key={r.key}><td className="px-4 py-2 text-ink">{r.label}{r.note && <span className="ms-2 text-[12px] text-mute">{r.note}</span>}</td><td className="num px-4 py-2 text-end font-bold">{fmt(r.value)}</td></tr>)}
            </tbody>
          </table>
        </div>
      ) : columns ? (
        <div className="overflow-x-auto px-4 pb-3 pt-4">
          <div className="flex h-[150px] min-w-full items-end gap-1 border-b border-line" dir="ltr" style={{ minWidth: `${rows.length * 16}px` }}>
            {rows.map((r) => (
              <div key={r.key} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end" title={r.pad ? undefined : `${r.label}: ${fmt(r.value)}`}>
                <span className="w-full max-w-[38px] rounded-t-[3px] bg-brand" style={{ height: `${width(r.value)}%` }} />
              </div>
            ))}
          </div>
          <div className="mt-1 flex gap-1 text-center text-[10.5px] text-mute" dir="ltr" style={{ minWidth: `${rows.length * 16}px` }}>
            {/* Many bars: one label in three, free to spread over its neighbours' room instead of being cut. */}
            {rows.map((r, i) => <span key={r.key} className="flex min-w-0 flex-1 justify-center overflow-visible whitespace-nowrap">{rows.length > 16 && i % 3 !== 0 ? '' : r.label}</span>)}
          </div>
        </div>
      ) : (
        <ul className="space-y-2.5 px-4 py-3">
          {rows.map((r) => (
            <li key={r.key}>
              <div className="flex items-baseline gap-2 text-[13px]">
                <span className="min-w-0 flex-1 truncate text-ink">{r.label}{r.note && <span className="ms-2 text-[12px] text-mute">{r.note}</span>}</span>
                <b className="num whitespace-nowrap">{fmt(r.value)}</b>
              </div>
              <div className="mt-1 h-2 rounded-full bg-panel"><div className="h-2 rounded-full bg-brand" style={{ width: `${width(r.value)}%` }} /></div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

/** Every card of a report. */
/** The hours of a day, from 8 h to 20 h at least, so that a day with one busy hour still reads as a day. */
export function hourRows(byHour: F['sales']['by_hour'], note: (n: number) => string): BarRow[] {
  const at = new Map(byHour.map((x) => [Number(x.hour), x]))
  if (at.size === 0) return []
  const hs = [...at.keys()]
  const out: BarRow[] = []
  for (let h = Math.min(8, ...hs); h <= Math.max(20, ...hs); h++) {
    const x = at.get(h)
    out.push({ key: String(h), label: `${String(h).padStart(2, '0')}h`, value: Number(x?.total ?? 0), note: x ? note(x.tickets) : undefined, pad: !x })
  }
  return out
}

export default function Figures({ f, kind }: { f: F; kind: Kind }) {
  const showHours = kind === 'day'
  const { t, tt, money, qty, nm, lang } = useI18n()
  const h = f.headline, p = f.previous
  const profit = h.margin !== undefined
  const manyDays = f.sales.by_day.length > 16
  const levels = levelRows(f)
  const time: BarRow[] = f.sales.by_month.length
    ? f.sales.by_month.map((m) => ({ key: m.month, label: monthLabel(lang, m.month), value: Number(m.total), note: t('rep.n_tickets', { n: m.tickets }) }))
    : f.sales.by_day.map((d) => ({ key: d.date, label: manyDays ? d.date.slice(8, 10) : `${d.date.slice(8, 10)}/${d.date.slice(5, 7)}`, value: Number(d.total), note: t('rep.n_tickets', { n: d.tickets }) }))
  const hours = hourRows(f.sales.by_hour, (n) => t('rep.n_tickets', { n }))
  const timeTitle = t(timeKey(f, kind))
  const chargesLabel = t(f.pay_hidden ? 'rep.line.charges_no_pay' : 'rep.line.charges')
  const pctOf = (c: { balance: number; credit_limit: number }) => (Number(c.credit_limit) > 0 ? Math.round((Number(c.balance) / Number(c.credit_limit)) * 100) : null)
  const methods: BarRow[] = Object.entries(f.sales.by_method ?? {}).sort((a, b) => Number(b[1]) - Number(a[1]))
    .map(([k, v]) => ({ key: k, label: t(`method.${k}`), value: Number(v) }))
  const m = (n: number) => money(n)
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat tone="brand" label={t('rep.line.sales')} value={money(h.sales_total)} sub={<Delta now={h.sales_total} before={p.sales_total} />} />
        <Stat label={t('rep.line.tickets')} value={String(h.tickets)} sub={<Delta count now={h.tickets} before={p.tickets} />} />
        <Stat label={t('rep.line.avg')} value={money(h.avg_ticket)} sub={<Delta now={h.avg_ticket} before={p.avg_ticket} />} />
        {profit
          ? <Stat label={t('rep.line.margin')} value={money(h.margin)} sub={<Delta now={h.margin} before={p.margin} />} />
          : <Stat label={t('rep.net_sales')} value={money(h.net_sales)} sub={<Delta now={h.net_sales} before={p.net_sales} />} />}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        {showHours
          ? <Chart columns title={t('rep.sec.hours')} rows={hours} fmt={m} empty={t('rep.nothing')} valueHead={t('rep.line.sales')} />
          : <Chart columns title={timeTitle} rows={time} fmt={m} empty={t('rep.nothing')} valueHead={t('rep.line.sales')} />}
        <Chart title={t('rep.sec.methods')} rows={methods} fmt={m} empty={t('rep.nothing')} valueHead={t('common.amount')} />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Chart title={t('rep.sec.families')} rows={f.sales.by_family.map((x, i) => ({ key: String(i), label: nm(x) || t('rep.no_family'), value: Number(x.total) }))} fmt={m} empty={t('rep.nothing')} valueHead={t('common.amount')} />
        <Chart title={t('rep.sec.cashiers')} rows={f.sales.by_cashier.map((x, i) => ({ key: String(i), label: x.name, value: Number(x.total), note: t('rep.n_tickets', { n: x.tickets }) }))} fmt={m} empty={t('rep.nothing')} valueHead={t('common.amount')} />
        {showHours
          ? <Chart title={t('rep.sec.charges')} rows={f.charges.by_category.map((x) => ({ key: x.category, label: tt(`expense.${x.category}`, x.category), value: Number(x.amount) }))} fmt={m} empty={t('rep.no_charges')} valueHead={t('common.amount')} />
          : <Chart columns title={t('rep.sec.hours')} rows={hours} fmt={m} empty={t('rep.nothing')} valueHead={t('rep.line.sales')} />}
      </div>

      <Section title={t('rep.sec.top')}>
        {f.sales.top_amount.length === 0 ? <p className="px-4 py-5 text-[13.5px] text-body">{t('rep.nothing')}</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] text-[13.5px]">
              <thead><tr className="text-[11.5px] uppercase tracking-wider text-mute">
                <th className="px-4 py-2 text-start font-bold">{t('rep.col.product')}</th><th className="px-4 py-2 text-end font-bold">{t('rep.col.qty')}</th><th className="px-4 py-2 text-end font-bold">{t('common.amount')}</th>
              </tr></thead>
              <tbody className="divide-y divide-line">
                {f.sales.top_amount.map((x, i) => (
                  <tr key={i}><td className="px-4 py-2 font-bold text-ink">{nm(x)}</td><td className="num px-4 py-2 text-end">{qty(x.qty, x.unit)}</td><td className="num px-4 py-2 text-end font-bold">{money(x.total)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {levels.length > 0 && (
        <Section title={t('rep.sec.levels')}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[460px] text-[13.5px]" data-levels>
              <thead><tr className="text-[11.5px] uppercase tracking-wider text-mute">
                <th className="px-4 py-2 text-start font-bold">{t('rep.col.level')}</th><th className="px-4 py-2 text-end font-bold">{t('rep.line.tickets')}</th>
                <th className="px-4 py-2 text-end font-bold">{t('common.amount')}</th><th className="px-4 py-2 text-end font-bold">{t('rep.col.share')}</th>
                {profit && <th className="px-4 py-2 text-end font-bold">{t('rep.line.margin')}</th>}
                {profit && <th className="px-4 py-2 text-end font-bold">{t('rep.col.margin_pct')}</th>}
              </tr></thead>
              <tbody className="divide-y divide-line">
                {levels.map((x) => (
                  <tr key={x.level}>
                    <td className="px-4 py-2 font-bold text-ink">{t(`level.${x.level}`)}</td><td className="num px-4 py-2 text-end">{x.tickets}</td>
                    <td className="num px-4 py-2 text-end font-bold">{money(x.total)}</td><td className="num px-4 py-2 text-end" dir="ltr">{pct(lang, x.share)}</td>
                    {profit && <td className="num px-4 py-2 text-end">{x.margin === undefined ? '' : money(x.margin)}</td>}
                    {profit && <td className="num px-4 py-2 text-end" dir="ltr">{x.margin_pct === undefined ? '' : pct(lang, x.margin_pct)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-t border-line px-4 py-2 text-[12px] text-body">{t('rep.levels_hint')}</p>
        </Section>
      )}

      {f.sales.promos && (Number(f.sales.promos.saving) > 0 || Number(f.sales.promos.points.used) > 0) && (
        <Section title={t('promo.rep_title')}>
          <div data-testid="rep-promos">
            <KV rows={[
              ...f.sales.promos.by_promo.map((x) => ({ label: x.name, note: t('rep.n_tickets', { n: x.tickets }), value: money(x.saving) })),
              Number(f.sales.promos.points.used) > 0 && { label: t('promo.rep_points'), note: t('promo.rep_points_note', { n: f.sales.promos.points.used }), value: money(f.sales.promos.points.worth) },
              { label: t('promo.rep_total'), value: money(Number(f.sales.promos.saving) + Number(f.sales.promos.points.worth)), strong: true },
            ]} />
            <p className="border-t border-line px-4 py-2 text-[12px] text-body">{t('promo.rep_hint')}</p>
          </div>
        </Section>
      )}

      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <Section title={t('rep.sec.control')}>
          <KV rows={[
            { label: t('rep.line.returns'), note: t('rep.count', { n: f.control.returns.count }), value: money(f.control.returns.total) },
            f.control.returns.count > 0 && { label: t('rep.cash_refunded'), value: money(f.control.returns.cash_refunded) },
            f.control.returns.count > 0 && { label: t('rep.debt_reduced'), value: money(f.control.returns.debt_reduced) },
            { label: t('rep.line.voided'), note: t('rep.count', { n: f.control.voided.count }), value: money(f.control.voided.total) },
            { label: t('rep.line.discounts'), note: t('rep.n_tickets', { n: f.control.discounts.tickets }), value: money(f.control.discounts.total) },
          ]} />
        </Section>

        <Section title={t('rep.sec.credit')}>
          <KV rows={[
            { label: t('rep.line.credit_given'), value: money(f.credit.given) },
            { label: t('rep.line.credit_collected'), value: money(f.credit.collected) },
            { label: t('rep.line.owed'), note: t('rep.owing', { n: f.credit.customers, over: f.credit.over_limit }), value: money(f.credit.owed_end), strong: true },
            ...f.credit.top.map((c) => ({ label: <span className="text-ink">{c.name}{Number(c.balance) > Number(c.credit_limit) && <Badge tone="bad" className="ms-2">{pctOf(c) === null ? t('rep.over_limit') : t('rep.over_limit_pct', { pct: pctOf(c)! })}</Badge>}</span>, value: money(c.balance) })),
          ]} />
        </Section>

        <Section title={t('rep.sec.purchases')}>
          <KV rows={[
            { label: t('rep.line.purchases'), note: t('rep.deliveries', { n: f.purchases.count }), value: money(f.purchases.received) },
            { label: t('rep.paid_suppliers'), value: money(f.purchases.paid) },
            { label: t('rep.line.owed_suppliers'), value: money(f.purchases.owed_suppliers), strong: true },
            f.stock.value !== undefined && { label: t('rep.line.stock'), value: money(f.stock.value) },
          ]} />
        </Section>

        <Section title={f.pay_hidden ? chargesLabel : t('rep.sec.charges_all')}>
          <KV rows={[
            { label: chargesLabel, value: money(f.charges.total), strong: true },
            f.charges.salaries !== undefined && { label: t('rep.line.salaries'), value: money(f.charges.salaries) },
            f.charges.salaries !== undefined && { label: t('rep.other_charges'), value: money(f.charges.other) },
            ...(showHours ? [] : f.charges.by_category.map((x) => ({ label: tt(`expense.${x.category}`, x.category), note: t('rep.count', { n: x.count }), value: money(x.amount) }))),
          ]} />
        </Section>

        <Section title={t('rep.sec.till')}>
          <KV rows={[
            { label: t('rep.till_closed'), value: String(f.till.closed) },
            { label: t('rep.line.till_gap'), value: money(f.till.difference), strong: true },
            f.till.short < 0 && { label: t('rep.till_short'), value: money(f.till.short) },
            f.till.over > 0 && { label: t('rep.till_over'), value: money(f.till.over) },
          ]} />
          {f.till.sessions.length > 0 && (
            <div className="overflow-x-auto border-t border-line">
              <table className="w-full min-w-[360px] text-[13px]">
                <thead><tr className="text-[11px] uppercase tracking-wider text-mute">
                  <th className="px-4 py-2 text-start font-bold">Z</th><th className="px-4 py-2 text-end font-bold">{t('z.expected')}</th><th className="px-4 py-2 text-end font-bold">{t('z.counted')}</th><th className="px-4 py-2 text-end font-bold">{t('z.difference')}</th>
                </tr></thead>
                <tbody className="divide-y divide-line">
                  {f.till.sessions.map((x) => (
                    <tr key={`${x.register}-${x.z_no}`}>
                      <td className="px-4 py-2 text-ink">{x.z_no} · {x.register}</td><td className="num px-4 py-2 text-end">{money(x.expected)}</td><td className="num px-4 py-2 text-end">{money(x.counted)}</td>
                      <td className={cx('num px-4 py-2 text-end font-bold', Number(x.difference) < 0 ? 'text-bad' : 'text-ink')}>{money(x.difference)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        {profit && (
          <Section title={t('rep.sec.profit')}>
            <KV rows={[
              { label: t('rep.net_sales'), value: money(h.net_sales) },
              { label: t('rep.cost'), value: money(h.cost) },
              { label: t('rep.line.margin'), note: `${String(h.margin_pct ?? 0).replace('.', lang === 'en' ? '.' : ',')} %`, value: money(h.margin), strong: true },
              { label: chargesLabel, value: money(h.charges) },
              h.result !== undefined && { label: t('rep.line.result'), note: <Delta now={h.result} before={p.result} />, value: money(h.result), strong: true },
            ]} />
          </Section>
        )}
      </div>
    </div>
  )
}
