// The expenses of a period, with the total per category, and cancelling one with a reason.
import { useState } from 'react'
import { Ban, ReceiptText } from 'lucide-react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Badge, Button, Card, Empty, Field, Modal, Note, Refused, Spinner, Stat, cx, useAction, useLoad } from '../../ui/kit'
import { EnterForm, localToday, shiftMonth } from './shared'

type Period = 'month' | 'last' | 'custom'

export function Expenses() {
  const { t, money, date } = useI18n()
  const s = useSession()
  const [period, setPeriod] = useState<Period>('month')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [category, setCategory] = useState<string | null>(null)
  const [cancel, setCancel] = useState<any | null>(null)
  const thisMonth = `${localToday().slice(0, 8)}01`
  const lastDay = (iso: string) => new Date(Date.parse(`${shiftMonth(iso, 1)}T00:00:00Z`) - 86400000).toISOString().slice(0, 10)
  const range = period === 'last' ? { from: shiftMonth(thisMonth, -1), to: lastDay(shiftMonth(thisMonth, -1)) }
    : period === 'custom' && from && to && from <= to ? { from, to }
    : { from: null, to: null }
  const list = useLoad(() => rpc('list_expenses', { p_org: s.org, p_from: range.from, p_to: range.to, p_category: category }), [s.org, range.from, range.to, category])
  const d = list.data as any
  const rows: any[] = d?.expenses ?? []
  const cats: any[] = d?.by_category ?? []
  const all = cats.reduce((n, c) => n + Number(c.amount), 0)
  return (
    <>
      <div className="mb-4 grid gap-3 sm:grid-cols-[1fr_2fr]">
        <Stat tone="brand" label={t('charges.total')} value={money(d?.total ?? 0)} sub={d ? t('charges.period_sub', { from: date(d.from), to: date(d.to) }) : undefined} />
        <Card className="p-4">
          <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-mute">{t('charges.by_category')}</div>
          {cats.length === 0 ? <div className="text-[13.5px] text-body">{t('charges.none_period')}</div> : (
            <div className="flex flex-wrap gap-2">
              {cats.map((c) => (
                <button key={c.category} type="button" aria-pressed={category === c.category} onClick={() => setCategory(category === c.category ? null : c.category)}
                  className={cx('rounded-btn border px-3 py-2 text-start transition', category === c.category ? 'border-brand bg-brand-tint' : 'border-line bg-white hover:border-brand')}>
                  <span className="block text-[12px] font-bold text-body">{t(`expense.${c.category}`)}</span>
                  <span className="num block text-[15px] font-extrabold text-ink">{money(c.amount)}</span>
                  <span className="num block text-[11.5px] text-mute">{all > 0 ? Math.round(Number(c.amount) * 100 / all) : 0} %</span>
                </button>
              ))}
            </div>
          )}
        </Card>
      </div>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-end gap-3 border-b border-line p-3">
          <Field label={t('charges.period')}>
            <select className="input" value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
              <option value="month">{t('charges.this_month')}</option>
              <option value="last">{t('charges.last_month')}</option>
              <option value="custom">{t('charges.custom')}</option>
            </select>
          </Field>
          {period === 'custom' && <>
            <Field label={t('charges.from')}><input type="date" className="input num" dir="ltr" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label={t('charges.to')}><input type="date" className="input num" dir="ltr" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          </>}
        </div>
        {d && Number(d.hidden?.count) > 0 && <div className="border-b border-line px-4 py-2.5 text-[13px] text-body">{t('charges.hidden_salaries', { amount: money(d.hidden.amount) })}</div>}
        {list.error ? <Refused error={list.error} /> : list.loading && !d ? <Spinner /> : rows.length === 0 ? <Empty icon={<ReceiptText className="h-5 w-5" />} title={t('charges.none_period')} sub={t('charges.none_period_sub')} /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead><tr>
                <th className="th">{t('common.date')}</th><th className="th">{t('charges.category')}</th><th className="th">{t('charges.paid_how')}</th>
                <th className="th">{t('charges.receipt_no')}</th><th className="th text-end">{t('common.amount')}</th><th className="th" />
              </tr></thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id} className="row">
                    <td className="td num text-body">{date(e.date)}</td>
                    <td className="td">
                      <span className="font-bold">{t(`expense.${e.category}`)}</span>
                      {(e.bill_name || e.employee_name || e.note) && <span className="block text-[12.5px] text-body">{[e.bill_name, e.employee_name, e.note].filter(Boolean).join(' · ')}</span>}
                      {e.cancelled && <span className="mt-1 block"><Badge tone="bad">{t('charges.cancelled')}</Badge> <span className="text-[12.5px] text-body">{e.cancel_reason}</span></span>}
                    </td>
                    <td className="td text-body">{t(`charges.method_${e.method}`)}<span className="block text-[12px] text-mute">{e.by_name}</span></td>
                    <td className="td num text-body" dir="ltr">{e.receipt_no ?? '—'}</td>
                    <td className={cx('td num text-end font-bold', e.cancelled && 'text-mute line-through')}>{money(e.amount, false)}</td>
                    <td className="td text-end">
                      {e.can_cancel && <button type="button" title={t('charges.cancel_expense')} aria-label={t('charges.cancel_expense')} className="rounded-btn p-2 text-body hover:bg-bad-tint hover:text-bad" onClick={() => setCancel(e)}><Ban className="h-4 w-4" /></button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {cancel && <CancelExpense expense={cancel} onClose={() => setCancel(null)} onDone={() => { setCancel(null); list.reload() }} />}
    </>
  )
}

function CancelExpense({ expense, onClose, onDone }: { expense: any; onClose: () => void; onDone: () => void }) {
  const { t, money, date } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [reason, setReason] = useState('')
  const ready = reason.trim().length >= 3
  const save = () => run(async () => {
    await rpc('cancel_expense', { p_org: s.org, p_expense: expense.id, p_reason: reason })
    onDone()
  }, t('charges.cancelled_ok'))
  return (
    <Modal title={t('charges.cancel_expense')} sub={`${t(`expense.${expense.category}`)} · ${money(expense.amount)} · ${date(expense.date)}`} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.back')}</Button>
        <Button variant="danger" busy={busy} disabled={!ready} onClick={save}>{t('charges.cancel_confirm')}</Button>
      </>}>
      <EnterForm className="space-y-4" onEnter={ready && !busy ? save : null}>
        <Note tone="warn">{expense.from_till ? t('charges.cancel_note_till') : t('charges.cancel_note')}</Note>
        <Field label={t('common.reason')}><input className="input" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </EnterForm>
    </Modal>
  )
}
