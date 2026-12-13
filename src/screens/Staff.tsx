// Personnel & salaires: who works here, what each one has taken this month, what is left
// to pay, and paying the rest in one step, with a receipt to sign.
import { useState } from 'react'
import { ChevronLeft, ChevronRight, HandCoins, Plus, Users } from 'lucide-react'
import { rpc } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import { Badge, Button, Card, Empty, PageHead, Refused, Spinner, Stat, cx, useLoad } from '../ui/kit'
import { monthName, shiftMonth } from './charges/shared'
import { EmployeeCard, MonthBadge, payableMonth, type Action } from './staff/Employee'
import { EmployeeForm, EntryForm, PayForm, UndoForm } from './staff/Forms'
import { Receipt } from './staff/Receipt'
import { HelpButton } from '../ui/Help'

export default function Staff() {
  const { t, money, date, lang } = useI18n()
  const s = useSession()
  const [month, setMonth] = useState<string | null>(null)        // null = this month
  const list = useLoad(() => rpc('list_staff', { p_org: s.org, p_month: month }), [s.org, month])
  const [open, setOpen] = useState<string | null>(null)           // the employee whose page is open
  const [action, setAction] = useState<Action | { kind: 'new' } | null>(null)
  const d = list.data as any
  const rows: any[] = d?.employees ?? []
  const shown = d?.month as string | undefined
  const current = d?.current_month as string | undefined
  const totals = d?.totals ?? {}
  // A form opened from an employee's page goes back to that page when it closes.
  const back = () => setAction(null)
  const done = () => { setAction(null); list.reload() }
  return (
    <div>
      <PageHead kicker={t('nav.group.people')} title={t('nav.staff')} sub={t('staff.sub')} help={<HelpButton id="staff" />}
        actions={<Button icon={<Plus className="h-4 w-4" />} onClick={() => setAction({ kind: 'new' })}>{t('staff.new_employee')}</Button>} />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Stat tone="brand" label={t('staff.rest_total')} value={money(totals.rest ?? 0)} sub={shown ? monthName(lang, shown) : undefined} />
        <Stat label={t('staff.salaries_total')} value={money(totals.base ?? 0)} sub={t('staff.salaries_total_sub')} />
        <Stat label={t('staff.advances_total')} value={money(totals.advances ?? 0)} sub={t('staff.settled_count', { n: totals.settled ?? 0, of: (totals.settled ?? 0) + (totals.open ?? 0) })} />
      </div>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <button type="button" className="rounded-btn p-2 text-body hover:bg-panel" title={t('staff.prev_month')} aria-label={t('staff.prev_month')}
            onClick={() => shown && setMonth(shiftMonth(shown, -1))}><ChevronLeft className="h-4 w-4 rtl:rotate-180" /></button>
          <span className="min-w-[140px] text-center text-[14px] font-bold capitalize text-ink">{shown ? monthName(lang, shown) : ''}</span>
          <button type="button" className="rounded-btn p-2 text-body hover:bg-panel disabled:opacity-40" title={t('staff.next_month')} aria-label={t('staff.next_month')}
            disabled={!shown || !current || shown >= current} onClick={() => shown && setMonth(shiftMonth(shown, 1))}><ChevronRight className="h-4 w-4 rtl:rotate-180" /></button>
          {shown && current && shown !== current && <Button size="sm" variant="ghost" onClick={() => setMonth(null)}>{t('staff.this_month')}</Button>}
        </div>
        {list.error ? <Refused error={list.error} /> : list.loading && !d ? <Spinner /> : rows.length === 0 ? (
          <Empty icon={<Users className="h-5 w-5" />} title={t('staff.none')} sub={t('staff.none_sub')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead><tr>
                <th className="th">{t('staff.name')}</th><th className="th text-end">{t('staff.salary')}</th><th className="th text-end">{t('staff.line_advances')}</th>
                <th className="th text-end">{t('staff.paid_or_rest')}</th><th className="th">{t('stock.state')}</th><th className="th" />
              </tr></thead>
              <tbody>
                {rows.map((e) => {
                  const m = e.month
                  const payable = current ? payableMonth(e, current) : null
                  return (
                    <tr key={e.id} className={cx('row cursor-pointer hover:bg-brand-tint/40', !e.active && 'opacity-60')} onClick={() => setOpen(e.id)}>
                      <td className="td"><span className="font-bold">{e.name}</span><span className="block text-[12.5px] text-body">{[e.job, e.active ? null : t('staff.left_badge', { date: date(e.left_on) })].filter(Boolean).join(' · ')}</span></td>
                      <td className="td num text-end">{money(e.amount, false)}<span className="block text-[12px] text-mute">{e.pay_kind === 'monthly' ? t('staff.monthly_short') : t('staff.daily_short')}</span></td>
                      <td className="td num text-end text-body">{m ? money(m.advances, false) : '—'}</td>
                      <td className="td num text-end text-[15px] font-extrabold">{m ? money(m.settled ? m.paid : m.rest, false) : '—'}</td>
                      <td className="td">
                        {e.late ? <Badge tone="bad">{t('staff.state_late', { month: monthName(lang, e.open_month) })}</Badge> : m ? <MonthBadge m={m} /> : '—'}
                        {m && !m.settled && !m.is_due && <span className="block text-[12px] text-mute">{t('staff.due_on', { date: date(m.due_on) })}</span>}
                      </td>
                      <td className="td"><span className="flex justify-end gap-1">
                        {e.active && <Button size="sm" variant="soft" icon={<HandCoins className="h-4 w-4" />} onClick={(ev) => { ev.stopPropagation(); setAction({ kind: 'entry', employee: e, first: 'advance' }) }}>{t('staff.kind_advance')}</Button>}
                        {payable && <Button size="sm" variant={e.late || m?.is_due ? 'primary' : 'secondary'} onClick={(ev) => { ev.stopPropagation(); setAction({ kind: 'pay', employee: e, month: payable }) }}>{t('staff.pay')}</Button>}
                      </span></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {open && !action && <EmployeeCard id={open} onClose={() => setOpen(null)} onAction={setAction} />}
      {action?.kind === 'new' && <EmployeeForm employee={{}} team={d?.team ?? []} onClose={back} onDone={done} />}
      {action?.kind === 'edit' && <EmployeeForm employee={action.employee} team={d?.team ?? []} onClose={back} onDone={done} />}
      {action?.kind === 'entry' && current && <EntryForm employee={action.employee} current={current} first={action.first} onClose={back} onDone={done} />}
      {action?.kind === 'pay' && (
        <PayForm employee={action.employee} month={action.month} onClose={back}
          onDone={() => { list.reload(); setAction({ kind: 'receipt', employee: action.employee, month: action.month }) }} />
      )}
      {action?.kind === 'receipt' && <Receipt employee={action.employee.id} month={action.month} onClose={back} />}
      {action?.kind === 'undo_entry' && (
        <UndoForm title={t('staff.cancel_entry')}
          sub={`${t(`staff.kind_${action.entry.kind}`)} · ${date(action.entry.date)} · ${action.employee.name}`}
          note={action.entry.kind === 'advance' ? t('staff.cancel_advance_note') : t('staff.cancel_entry_note')} onClose={back}
          send={async (reason) => { await rpc('cancel_staff_entry', { p_org: s.org, p_entry: action.entry.id, p_reason: reason }); done() }} />
      )}
      {action?.kind === 'reopen' && (
        <UndoForm title={t('staff.reopen')} sub={`${action.employee.name} · ${monthName(lang, action.month)}`} note={t('staff.reopen_note')} onClose={back}
          send={async (reason) => { await rpc('reopen_salary_month', { p_org: s.org, p_employee: action.employee.id, p_month: action.month, p_reason: reason }); done() }} />
      )}
    </div>
  )
}
