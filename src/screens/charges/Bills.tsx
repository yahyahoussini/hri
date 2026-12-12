// Recurring bills: what is to pay (late, this week, later), paying one with its real
// amount, and each bill's last amounts so a jump is seen.
import { useState } from 'react'
import { CalendarClock, Pause, Pencil, Play, Plus, Square } from 'lucide-react'
import { newId, rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Badge, Button, Card, Empty, Field, Modal, Note, Refused, Spinner, Stat, cx, useAction, useLoad } from '../../ui/kit'
import { CATEGORIES, EnterForm, PERIODS, PayHow, amountOf, localToday, usePayHow } from './shared'

const STATE_TONE = { overdue: 'bad', week: 'warn', later: 'neutral', paused: 'neutral', ended: 'neutral' } as const

export function Bills() {
  const { t, money, date } = useI18n()
  const s = useSession()
  const list = useLoad(() => rpc('list_bills', { p_org: s.org }), [s.org])
  const [form, setForm] = useState<any | null>(null)      // {} = a new bill
  const [pay, setPay] = useState<any | null>(null)
  const [open, setOpen] = useState<any | null>(null)
  const d = list.data as any
  const rows: any[] = d?.bills ?? []
  const when = (b: any) => b.state === 'overdue' ? t('charges.days_late', { n: -b.days_left })
    : b.state === 'week' ? (b.days_left === 0 ? t('charges.due_today') : t('charges.days_left', { n: b.days_left }))
    : t(`charges.state_${b.state}`)
  const done = () => { setForm(null); setPay(null); setOpen(null); list.reload() }
  return (
    <>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Stat tone="brand" label={t('charges.state_overdue')} value={money(d?.due.overdue.amount ?? 0)} sub={t('charges.bills_count', { n: d?.due.overdue.count ?? 0 })} />
        <Stat label={t('charges.state_week')} value={money(d?.due.week.amount ?? 0)} sub={t('charges.bills_count', { n: d?.due.week.count ?? 0 })} />
        <Stat label={t('charges.state_later')} value={money(d?.due.later.amount ?? 0)} sub={t('charges.bills_count', { n: d?.due.later.count ?? 0 })} />
      </div>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-3">
          <div className="text-[13.5px] font-bold text-ink">{t('charges.bills_title')}</div>
          <Button size="sm" variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => setForm({})}>{t('charges.new_bill')}</Button>
        </div>
        {list.error ? <Refused error={list.error} /> : list.loading && !d ? <Spinner /> : rows.length === 0 ? (
          <Empty icon={<CalendarClock className="h-5 w-5" />} title={t('charges.no_bills')} sub={t('charges.no_bills_sub')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead><tr>
                <th className="th">{t('charges.bill')}</th><th className="th text-end">{t('charges.usual_amount')}</th><th className="th">{t('charges.next_due')}</th>
                <th className="th text-end">{t('charges.last_paid')}</th><th className="th" />
              </tr></thead>
              <tbody>
                {rows.map((b) => (
                  <tr key={b.id} className={cx('row cursor-pointer hover:bg-brand-tint/40', b.status !== 'active' && 'opacity-60')} onClick={() => setOpen(b)}>
                    <td className="td"><span className="font-bold">{b.name}</span><span className="block text-[12.5px] text-body">{t(`expense.${b.category}`)} · {t(`charges.period_${b.period}`)}</span></td>
                    <td className="td num text-end font-bold">{money(b.amount, false)}</td>
                    <td className="td"><span className="num block text-body">{date(b.next_due)}</span><Badge tone={STATE_TONE[b.state as keyof typeof STATE_TONE]}>{when(b)}</Badge></td>
                    <td className="td num text-end text-body">{b.last_amount == null ? '—' : <>{money(b.last_amount, false)}<span className="block text-[12px] text-mute">{date(b.last_date)}</span></>}</td>
                    <td className="td text-end">{b.status === 'active' && <Button size="sm" variant={b.state === 'later' ? 'soft' : 'primary'} onClick={(e) => { e.stopPropagation(); setPay(b) }}>{t('charges.pay')}</Button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {open && <BillCard bill={open} onClose={() => setOpen(null)} onEdit={() => { setForm(open); setOpen(null) }} onPay={() => { setPay(open); setOpen(null) }} onDone={done} />}
      {form && <BillForm bill={form} onClose={() => setForm(null)} onDone={done} />}
      {pay && <PayBill bill={pay} onClose={() => setPay(null)} onDone={done} />}
    </>
  )
}

function BillForm({ bill, onClose, onDone }: { bill: any; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [id] = useState<string>(() => bill.id ?? newId())
  const [name, setName] = useState<string>(bill.name ?? '')
  const [category, setCategory] = useState<string>(bill.category ?? 'rent')
  const [amount, setAmount] = useState<string>(bill.amount != null ? String(bill.amount) : '')
  const [period, setPeriod] = useState<string>(bill.period ?? 'monthly')
  const [dueDay, setDueDay] = useState<string>(String(bill.due_day ?? 1))
  const [nextDue, setNextDue] = useState<string>(bill.next_due ?? '')
  const [note, setNote] = useState<string>(bill.note ?? '')
  const value = amountOf(amount)
  const dayNo = Number(dueDay)
  const ok = name.trim().length >= 2 && value > 0 && Number.isInteger(dayNo) && dayNo >= 1 && dayNo <= 31
  const save = () => run(async () => {
    await rpc('upsert_bill', { p_org: s.org, p_bill: { id, name, category, amount: value, period, due_day: dayNo, next_due: nextDue || null, note: note || null } })
    onDone()
  }, t('common.saved'))
  return (
    <Modal title={bill.id ? t('charges.edit_bill') : t('charges.new_bill')} sub={t('charges.bill_form_sub')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!ok} onClick={save}>{t('common.save')}</Button>
      </>}>
      <EnterForm className="space-y-4" onEnter={ok && !busy ? save : null}>
        <Field label={t('charges.bill_name')} hint={t('charges.bill_name_hint')}><input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('charges.category')}>
            <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
              {CATEGORIES.map((c) => <option key={c} value={c}>{t(`expense.${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t('charges.usual_amount')}><input className="input num font-bold" dir="ltr" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <Field label={t('charges.how_often')}>
            <select className="input" value={period} onChange={(e) => setPeriod(e.target.value)}>
              {PERIODS.map((p) => <option key={p} value={p}>{t(`charges.period_${p}`)}</option>)}
            </select>
          </Field>
          <Field label={t('charges.due_day')} hint={t('charges.due_day_hint')}><input className="input num" dir="ltr" inputMode="numeric" value={dueDay} onChange={(e) => setDueDay(e.target.value)} /></Field>
        </div>
        <Field label={t('charges.next_due')} hint={t('charges.next_due_hint')}><input type="date" className="input num" dir="ltr" value={nextDue} onChange={(e) => setNextDue(e.target.value)} /></Field>
        <Field label={t('common.note')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </EnterForm>
    </Modal>
  )
}

function PayBill({ bill, onClose, onDone }: { bill: any; onClose: () => void; onDone: () => void }) {
  const { t, money, date } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const how = usePayHow()
  const [id] = useState(newId)                    // a double click pays once
  const [amount, setAmount] = useState(String(bill.amount))
  const [day, setDay] = useState(localToday())
  const [receipt, setReceipt] = useState('')
  const [note, setNote] = useState('')
  const value = amountOf(amount)
  const save = () => run(async () => {
    await rpc('pay_bill', { p_org: s.org, p_payment: {
      bill_id: bill.id, client_uuid: id, amount: value, receipt_no: receipt || null, note: note || null,
      ...how.sent, ...(how.fromTill ? {} : { date: day }) } })
    onDone()
  }, t('charges.bill_paid'))
  return (
    <Modal title={t('charges.pay_title', { name: bill.name })} sub={t('charges.pay_sub', { date: date(bill.next_due), amount: money(bill.amount) })} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={value <= 0} onClick={save}>{t('charges.pay_confirm')}</Button>
      </>}>
      <EnterForm className="space-y-4" onEnter={value > 0 && !busy ? save : null}>
        <Field label={t('charges.real_amount')} hint={t('charges.real_amount_hint')}><input className="input num text-[20px] font-bold" dir="ltr" inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <PayHow how={how} />
        <div className="grid gap-3 sm:grid-cols-2">
          {!how.fromTill && <Field label={t('common.date')}><input type="date" className="input num" dir="ltr" max={localToday()} value={day} onChange={(e) => setDay(e.target.value)} /></Field>}
          <Field label={t('charges.receipt_no')}><input className="input" dir="ltr" value={receipt} onChange={(e) => setReceipt(e.target.value)} /></Field>
        </div>
        <Field label={t('common.note')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </EnterForm>
    </Modal>
  )
}

function BillCard({ bill, onClose, onEdit, onPay, onDone }: { bill: any; onClose: () => void; onEdit: () => void; onPay: () => void; onDone: () => void }) {
  const { t, money, date } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const h = useLoad(() => rpc('bill_history', { p_org: s.org, p_bill: bill.id }), [s.org, bill.id])
  const d = h.data as any
  const pays: any[] = d?.payments ?? []
  const top = Math.max(1, ...pays.map((p) => Number(p.amount)))
  const set = (status: string, okText: string) => run(async () => {
    await rpc('set_bill_status', { p_org: s.org, p_bill: bill.id, p_status: status })
    onDone()
  }, okText)
  return (
    <Modal wide title={bill.name} sub={`${t(`expense.${bill.category}`)} · ${t(`charges.period_${bill.period}`)} · ${t('charges.next_due')} ${date(bill.next_due)}`} onClose={onClose}
      footer={<>
        {bill.status === 'active' && <Button variant="ghost" disabled={busy} icon={<Pause className="h-4 w-4" />} onClick={() => set('paused', t('charges.paused_ok'))}>{t('charges.pause')}</Button>}
        {bill.status !== 'active' && <Button variant="ghost" disabled={busy} icon={<Play className="h-4 w-4" />} onClick={() => set('active', t('charges.resumed_ok'))}>{t('charges.resume')}</Button>}
        {bill.status !== 'ended' && <Button variant="ghost" disabled={busy} icon={<Square className="h-4 w-4" />} onClick={() => set('ended', t('charges.ended_ok'))}>{t('charges.end')}</Button>}
        <Button variant="secondary" icon={<Pencil className="h-4 w-4" />} onClick={onEdit}>{t('common.edit')}</Button>
        {bill.status === 'active' && <Button onClick={onPay}>{t('charges.pay')}</Button>}
      </>}>
      {h.error ? <Refused error={h.error} /> : !d ? <Spinner /> : (
        <div className="space-y-4">
          {bill.status !== 'active' && <Note tone="brand">{t(bill.status === 'paused' ? 'charges.paused_note' : 'charges.ended_note')}</Note>}
          {d.jump && <Note tone="warn">{t('charges.jump_note', { last: money(d.last), average: money(d.average), pct: Math.round(d.change_pct) })}</Note>}
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label={t('charges.last_paid')} value={d.last == null ? '—' : money(d.last)} />
            <Stat label={t('charges.average')} value={d.average == null ? '—' : money(d.average)} sub={t('charges.average_sub')} />
            <Stat label={t('charges.year_total')} value={money(d.year_total)} sub={t('charges.year_total_sub')} />
          </div>
          {pays.length === 0 ? <div className="text-[13.5px] text-body">{t('charges.never_paid')}</div> : (
            <div>
              <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-mute">{t('charges.history')}</div>
              <ul className="space-y-1.5">
                {pays.map((p, i) => (
                  <li key={p.id} className="flex items-center gap-3 text-[13.5px]">
                    <span className="num w-24 shrink-0 text-body">{date(p.date)}</span>
                    <span className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-panel"><span className={cx('block h-full rounded-full', i === 0 && d.jump ? 'bg-warn' : 'bg-brand')} style={{ width: `${Math.max(4, Math.round(Number(p.amount) * 100 / top))}%` }} /></span>
                    <span className="num w-24 shrink-0 text-end font-bold">{money(p.amount, false)}</span>
                    <span className="hidden w-28 shrink-0 text-[12px] text-mute sm:block">{t(`charges.method_${p.method}`)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {bill.note && <div className="text-[13px] text-body">{bill.note}</div>}
        </div>
      )}
    </Modal>
  )
}
