// What is to pay: supplier invoices late and due within the week, with their totals.
import { useState } from 'react'
import { CalendarClock, HandCoins } from 'lucide-react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Button, Card, Empty, Refused, Spinner, Stat, useLoad } from '../../ui/kit'
import { DeliveryModal } from './Deliveries'
import { PayModal } from './Pay'
import { DueText, OwedLine, StateBadge } from './shared'

export function DuesTab({ version, onChanged }: { version: number; onChanged: () => void }) {
  const { t, money, date } = useI18n()
  const s = useSession()
  const dues = useLoad(() => rpc('supplier_dues', { p_org: s.org }), [s.org, version])
  const [open, setOpen] = useState<string | null>(null)
  const [pay, setPay] = useState<any | null>(null)
  const d = dues.data
  const rows: any[] = d?.rows ?? []
  const changed = () => { dues.reload(); onChanged() }
  if (dues.error) return <Card><Refused error={dues.error} /></Card>
  if (!d) return <Spinner />
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat tone="brand" label={t('purchases.overdue_total')} value={money(d.overdue.amount)} sub={t('purchases.n_invoices', { n: d.overdue.count })} />
        <Stat label={t('purchases.week_total')} value={money(d.week.amount)} sub={t('purchases.n_invoices', { n: d.week.count })} />
        <Stat label={t('purchases.cheques_week')} value={money(d.cheques.amount)} sub={t('purchases.n_cheques', { n: d.cheques.count })} />
        <Stat label={t('purchases.owed_total')} value={money(d.total)} sub={Number(d.opening.amount) > 0 ? t('purchases.old_debt_line', { amount: money(d.opening.amount) }) : t('purchases.all_suppliers')} />
      </div>
      <OwedLine d={d} />
      <Card className="overflow-hidden">
        <div className="border-b border-line p-3 text-[14px] font-extrabold text-ink">{t('purchases.dues_title')}</div>
        {rows.length === 0 ? <Empty icon={<CalendarClock className="h-5 w-5" />} title={t('purchases.dues_none')} sub={t('purchases.dues_none_sub')} /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px]">
              <thead><tr>
                <th className="th">{t('purchases.due_date')}</th><th className="th">{t('purchases.supplier')}</th><th className="th text-end">{t('purchases.total')}</th>
                <th className="th text-end">{t('purchases.left_to_pay')}</th><th className="th">{t('purchases.state')}</th><th className="th" />
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="row cursor-pointer hover:bg-brand-tint/40" onClick={() => setOpen(r.id)}>
                    <td className="td"><div className="num text-body">{date(r.due_date)}</div><DueText days={Number(r.days)} /></td>
                    <td className="td"><div className="font-semibold">{r.supplier_name}</div>{r.doc_no && <div className="num text-[12px] text-mute" dir="ltr">{r.doc_no}</div>}</td>
                    <td className="td num text-end text-body">{money(r.total, false)}</td>
                    <td className="td num text-end text-[15px] font-extrabold">{money(r.due_remaining, false)}</td>
                    <td className="td"><StateBadge state={r.state} /></td>
                    <td className="td text-end">
                      <Button size="sm" variant="soft" icon={<HandCoins className="h-4 w-4" />} onClick={(e) => { e.stopPropagation(); setPay(r) }}>{t('purchases.pay')}</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {open && <DeliveryModal id={open} onClose={() => setOpen(null)} onChanged={changed} />}
      {pay && <PayModal supplierId={pay.supplier_id} purchase={{ id: pay.id, doc_no: pay.doc_no, due_remaining: Number(pay.due_remaining) }}
        onClose={() => setPay(null)} onDone={() => { setPay(null); changed() }} />}
    </div>
  )
}

