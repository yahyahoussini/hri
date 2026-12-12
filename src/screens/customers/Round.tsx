// "À encaisser": the collecting round. Who owes, the oldest debt first, with the debt split by age
// (0–30, 31–60, 61–90, over 90 days) and the totals; the cheques and effets that fall due this week;
// a filter by city; and a list to print for the round, with a column to write what was collected.
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { BellRing, HandCoins, Printer } from 'lucide-react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Badge, Button, Card, Empty, Refused, Spinner, Stat, TableBox, cx, useLoad } from '../../ui/kit'
import { useShop } from './Receipt'
import RemindModal, { RemindedLine, type Remindable } from './Remind'

const AGES = ['d30', 'd60', 'd90', 'd90p'] as const
const AGE_KEY = { d30: 'acct.age_30', d60: 'acct.age_60', d90: 'acct.age_90', d90p: 'acct.age_90p' } as const

export default function Round({ onOpen }: { onOpen: (id: string) => void }) {
  const { t, money, date } = useI18n()
  const s = useSession()
  const shop = useShop()
  const [city, setCity] = useState('')
  const [printing, setPrinting] = useState(false)
  const [remind, setRemind] = useState<Remindable | null>(null)
  const round = useLoad(() => rpc('collect_round', { p_org: s.org, p_city: city || null }), [s.org, city])
  const r = round.data
  useEffect(() => {
    if (!printing) return
    window.print()
    setPrinting(false)
  }, [printing])
  if (round.error) return <Refused error={round.error} />
  if (!r) return <Spinner />
  const rows: any[] = r.debtors
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Stat tone="brand" label={t('acct.total')} value={money(r.totals.balance)} sub={t('acct.debtors_n', { n: r.totals.count })} />
        {AGES.map((a) => <Stat key={a} label={t(AGE_KEY[a])} value={<span className={cx(a === 'd90p' && r.totals[a] > 0 && 'text-bad')}>{money(r.totals[a])}</span>} />)}
      </div>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-3">
          <label className="flex items-center gap-2 text-[13.5px] font-bold text-body">{t('acct.city')}
            <select className="input w-auto" value={city} onChange={(e) => setCity(e.target.value)} aria-label={t('acct.city')}>
              <option value="">{t('acct.all_cities')}</option>
              {(r.cities as string[]).map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <span className="flex-1" />
          <Button size="sm" variant="secondary" icon={<Printer className="h-4 w-4" />} disabled={rows.length === 0} onClick={() => setPrinting(true)}>{t('acct.print_round')}</Button>
        </div>
        {rows.length === 0 ? <Empty icon={<HandCoins className="h-5 w-5" />} title={t('acct.no_debtors')} /> : (
          <TableBox>
            <table className="w-full min-w-[860px]">
              <thead><tr>
                <th className="th">{t('customers.name')}</th><th className="th">{t('customers.oldest')}</th>
                {AGES.map((a) => <th key={a} className="th text-end">{t(AGE_KEY[a])}</th>)}
                <th className="th text-end">{t('customers.owes')}</th><th className="th" />
              </tr></thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.id} className="row" data-debtor={d.name}>
                    <td className="td">
                      <button type="button" className="text-start font-bold hover:text-brand" onClick={() => onOpen(d.id)}>{d.name}</button>
                      <div className="text-[12px] text-body"><span className="num" dir="ltr">{d.phone}</span>{d.city ? ` · ${d.city}` : ''}</div>
                      <RemindedLine r={d.last_reminder} />
                    </td>
                    <td className="td num whitespace-nowrap"><div>{date(d.oldest)}</div><div className={cx('text-[12px]', d.days > 90 ? 'font-bold text-bad' : d.days > 60 ? 'text-warn' : 'text-body')}>{t('acct.days_old', { n: d.days })}</div></td>
                    {AGES.map((a) => <td key={a} className={cx('td num text-end', d[a] > 0 ? (a === 'd90p' ? 'font-bold text-bad' : 'text-ink') : 'text-mute')}>{d[a] > 0 ? money(d[a], false) : '—'}</td>)}
                    <td className="td num text-end text-[15px] font-extrabold">{money(d.balance, false)}</td>
                    <td className="td text-end">{s.can('payments.collect') && (
                      <button type="button" title={t('acct.remind')} aria-label={`${t('acct.remind')} · ${d.name}`} className="rounded-btn p-2 text-body hover:bg-brand-tint hover:text-brand"
                        onClick={() => setRemind({ id: d.id, name: d.name, phone: d.phone, lang: d.lang ?? null, balance: d.balance, oldest: d.oldest, last_reminder: d.last_reminder })}>
                        <BellRing className="h-4 w-4" />
                      </button>
                    )}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr className="row bg-panel/60 font-bold">
                <td className="td" colSpan={2}>{t('acct.total')}</td>
                {AGES.map((a) => <td key={a} className="td num text-end">{money(r.totals[a], false)}</td>)}
                <td className="td num text-end font-extrabold">{money(r.totals.balance, false)}</td><td className="td" />
              </tr></tfoot>
            </table>
          </TableBox>
        )}
      </Card>
      {r.due_week && (
        <Card className="overflow-hidden">
          <div className="border-b border-line p-3 text-[13px] font-bold uppercase tracking-wider text-mute">{t('acct.due_week')}</div>
          {r.due_week.length === 0 ? <div className="p-4 text-center text-[13.5px] text-mute">{t('acct.due_none')}</div> : (
            <TableBox>
              <table className="w-full min-w-[620px]">
                <thead><tr><th className="th">{t('acct.kind')}</th><th className="th">{t('cheque.number')}</th><th className="th">{t('ticket.customer')}</th><th className="th">{t('cheque.bank')}</th><th className="th">{t('cheque.due')}</th><th className="th text-end">{t('common.amount')}</th></tr></thead>
                <tbody>
                  {r.due_week.map((c: any) => (
                    <tr key={c.id} className="row" data-due={c.number}>
                      <td className="td"><Badge tone={c.kind === 'effet' ? 'warn' : 'brand'}>{t(`acct.kind_${c.kind}`)}</Badge></td>
                      <td className="td num font-bold" dir="ltr">{c.number}</td>
                      <td className="td">{c.customer_name ?? '—'}{c.city ? <span className="text-body"> · {c.city}</span> : null}</td>
                      <td className="td text-body">{c.bank ?? '—'}</td>
                      <td className={cx('td num', c.due_date <= r.today ? 'font-bold text-warn' : 'text-body')}>{date(c.due_date)}</td>
                      <td className="td num text-end font-bold">{money(c.amount, false)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableBox>
          )}
        </Card>
      )}
      {remind && <RemindModal c={remind} onClose={() => setRemind(null)} onDone={() => { setRemind(null); round.reload() }} />}
      {printing && createPortal(
        <div className="print-sheet sheet-a4 hidden print:block" data-round>
          <div className="flex items-start justify-between gap-6">
            <div><div className="text-[18px] font-extrabold">{shop.name}</div><div>{[shop.city, shop.phone].filter(Boolean).join(' · ')}</div></div>
            <div className="text-end"><div className="text-[18px] font-extrabold">{t('acct.round_title')}</div><div>{date(r.today)}{city ? ` · ${city}` : ''}</div></div>
          </div>
          <table className="mt-4 w-full">
            <thead><tr>
              <th className="th">{t('customers.name')}</th><th className="th">{t('common.phone')}</th><th className="th">{t('customers.oldest')}</th>
              <th className="th text-end">{t('customers.owes')}</th><th className="th w-[22%]">{t('acct.collected')}</th><th className="th w-[12%]">{t('acct.signature')}</th>
            </tr></thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id} className="row">
                  <td className="td"><b>{d.name}</b>{d.city ? <div className="text-[11px]">{d.city}</div> : null}</td>
                  <td className="td num" dir="ltr">{d.phone ?? ''}</td>
                  <td className="td num">{date(d.oldest)}</td>
                  <td className="td num text-end font-bold">{money(d.balance, false)}</td>
                  <td className="td border-b border-ink/40" /><td className="td border-b border-ink/40" />
                </tr>
              ))}
            </tbody>
            <tfoot><tr className="row font-bold"><td className="td" colSpan={3}>{t('acct.total')}</td><td className="td num text-end">{money(r.totals.balance, false)}</td><td className="td" /><td className="td" /></tr></tfoot>
          </table>
        </div>, document.body)}
    </div>
  )
}
