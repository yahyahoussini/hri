// Money: what each client owes and paid, revenue by month, recurring revenue, late payers, CSV.
import { useState } from 'react'
import { Download, Printer } from 'lucide-react'
import { useI18n } from '../../../src/lib/i18n'
import { Button, Card, PageHead, Refused, Spinner, Stat, useLoad } from '../../../src/ui/kit'
import { boToday } from '../lib/store'
import { csvText, download } from '../lib/share'
import { ContractLine, SectionTitle, StateBadge, Tabs, useBo, type Row } from '../ui/bits'
import { Columns, NumberTable, monthLabel } from '../ui/charts'
import { ReceiptBox } from '../ui/Receipt'

export function Money() {
  const { t, money, date } = useI18n()
  const s = useBo()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [view, setView] = useState<'clients' | 'late' | 'payments'>('clients')
  const [receipt, setReceipt] = useState<string | null>(null)
  const q = useLoad(() => s.api<Row>('bo_money', { p_filter: { from, to } }), [from, to])
  const d = q.data
  if (q.error) return <Refused error={q.error} />
  if (!d) return <Spinner />
  const T = d.totals
  const late = d.clients.filter((c: Row) => c.pay_late)
  const n = (v: unknown) => Number(v ?? 0)

  const csvClients = () => download(`hri-clients-argent-${boToday()}.csv`, csvText([
    [t('bo.clients.col_shop'), t('bo.clients.col_city'), t('bo.contract.kind'), t('bo.money.price'), t('bo.contract.paid_until'),
      t('bo.money.charged'), t('bo.money.paid'), t('bo.money.owed'), t('bo.money.since_col'), t('bo.money.late')],
    ...d.clients.map((c: Row) => [c.shop_name, c.city, t(`bo.kind.${c.kind}`), n(c.price), c.paid_until, n(c.charged), n(c.paid), n(c.owed), c.owed_since,
      c.pay_late ? t('bo.common.yes') : t('bo.common.no')]),
  ]), 'text/csv;charset=utf-8')
  const csvPayments = () => download(`hri-paiements-${boToday()}.csv`, csvText([
    [t('bo.money.paid_on'), t('bo.money.receipt'), t('bo.clients.col_shop'), t('bo.money.method'), t('bo.money.amount'), t('bo.money.period'), t('bo.money.note'), t('bo.money.voided')],
    ...d.payments.map((p: Row) => [p.paid_on, p.receipt_no, p.shop_name, t(`bo.method.${p.method}`), n(p.amount),
      p.period_from && p.period_to ? `${p.period_from} → ${p.period_to}` : '', p.note, p.voided ? t('bo.common.yes') : '']),
  ]), 'text/csv;charset=utf-8')

  return (
    <div>
      <PageHead kicker={t('bo.nav.money')} title={t('bo.money.title')} sub={t('bo.money.sub')}
        actions={<>
          <Button variant="secondary" icon={<Download className="h-4 w-4" />} onClick={csvClients}>{t('bo.money.csv_clients')}</Button>
          <Button variant="secondary" icon={<Download className="h-4 w-4" />} onClick={csvPayments}>{t('bo.money.csv_payments')}</Button>
        </>} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat tone="brand" label={t('bo.money.mrr')} value={money(T.mrr)} sub={t('bo.money.mrr_sub', { monthly: T.monthly_count, yearly: T.yearly_count, arr: money(T.arr) })} />
        <Stat label={t('bo.money.this_month')} value={money(T.this_month)} />
        <Stat label={t('bo.money.owed')} value={money(T.owed)} sub={t('bo.money.late_sub', { n: T.late_count, amount: money(T.late_amount) })} />
        <Stat label={t('bo.money.paid_all')} value={money(T.paid)} sub={t('bo.money.lifetime_sub', { n: T.lifetime_count, amount: money(T.lifetime_amount) })} />
      </div>

      <Card className="mt-4 p-4">
        <SectionTitle>{t('bo.money.by_month')}</SectionTitle>
        <Columns items={d.by_month.map((m: Row) => ({ month: m.month, value: n(m.paid), text: money(m.paid, false) }))} />
        <NumberTable head={[t('bo.common.month'), t('bo.money.received'), t('bo.money.payments_count')]}
          rows={d.by_month.map((m: Row) => [monthLabel(m.month), money(m.paid), m.count])} />
      </Card>

      <div className="mt-4">
        <Tabs value={view} onChange={setView} options={[
          { value: 'clients', label: t('bo.money.per_client') },
          { value: 'late', label: t('bo.money.late_payers'), count: late.length },
          { value: 'payments', label: t('bo.money.payments') },
        ]} />
        {(view === 'clients' || view === 'late') && (
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-[13.5px]">
              <thead><tr className="border-b border-line text-[11.5px] uppercase tracking-wider text-mute">
                <th className="px-4 py-2.5 text-start font-bold">{t('bo.clients.col_shop')}</th>
                <th className="px-2 py-2.5 text-start font-bold">{t('bo.clients.col_contract')}</th>
                <th className="px-2 py-2.5 text-end font-bold">{t('bo.money.price')}</th>
                <th className="px-2 py-2.5 text-end font-bold">{t('bo.money.paid')}</th>
                <th className="px-2 py-2.5 text-end font-bold">{t('bo.money.owed')}</th>
                <th className="px-4 py-2.5 text-start font-bold">{t('bo.clients.col_state')}</th>
              </tr></thead>
              <tbody>
                {(view === 'late' ? late : d.clients).map((c: Row) => (
                  <tr key={c.id} className="border-b border-line last:border-b-0">
                    <td className="px-4 py-2.5"><button type="button" className="font-bold text-ink hover:text-brand" onClick={() => s.go('client', c.id)}>{c.shop_name}</button></td>
                    <td className="px-2 py-2.5 text-body"><ContractLine c={c} /></td>
                    <td className="num px-2 py-2.5 text-end">{c.kind === 'trial' ? '—' : money(c.price)}</td>
                    <td className="num px-2 py-2.5 text-end">{money(c.paid)}</td>
                    <td className={`num px-2 py-2.5 text-end font-bold ${c.pay_late ? 'text-bad' : 'text-ink'}`}>
                      {money(c.owed)}{c.owed_since && n(c.owed) > 0 && <div className="text-[11.5px] font-normal text-mute">{t('bo.money.since', { date: date(c.owed_since) })}</div>}
                    </td>
                    <td className="px-4 py-2.5"><StateBadge state={c.state} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {view === 'late' && late.length === 0 && <div className="p-4 text-[13.5px] text-mute">{t('bo.money.no_late')}</div>}
          </Card>
        )}
        {view === 'payments' && (
          <Card className="p-4">
            <div className="mb-3 flex flex-wrap gap-3">
              <label className="text-[12.5px] font-bold text-ink">{t('bo.money.from')} <input className="input mt-1" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
              <label className="text-[12.5px] font-bold text-ink">{t('bo.money.to')} <input className="input mt-1" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            </div>
            {d.payments.length === 0 ? <div className="text-[13.5px] text-mute">{t('bo.money.no_payments')}</div> : (
              <div className="overflow-x-auto"><table className="w-full min-w-[600px] text-[13.5px]"><tbody>
                {d.payments.map((p: Row) => (
                  <tr key={p.id} className={`border-b border-line last:border-b-0 ${p.voided ? 'text-mute line-through' : 'text-ink'}`}>
                    <td className="py-2">{date(p.paid_on)}</td>
                    <td className="py-2 font-mono text-[12.5px]" dir="ltr">{p.receipt_no}</td>
                    <td className="py-2"><button type="button" className="font-semibold hover:text-brand" onClick={() => s.go('client', p.client_id)}>{p.shop_name}</button></td>
                    <td className="py-2">{t(`bo.method.${p.method}`)}</td>
                    <td className="num py-2 text-end font-bold">{money(p.amount)}</td>
                    <td className="py-2 text-end">{s.can('payments') && <Button size="sm" variant="ghost" icon={<Printer className="h-4 w-4" />} onClick={() => setReceipt(p.id)}>{t('bo.receipt.short')}</Button>}</td>
                  </tr>
                ))}
              </tbody></table></div>
            )}
          </Card>
        )}
      </div>
      {receipt && <ReceiptBox paymentId={receipt} onClose={() => setReceipt(null)} />}
    </div>
  )
}
