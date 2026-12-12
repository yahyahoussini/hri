// One employee's page: the open month line by line, what can be given or noted, the months
// gone by with their receipts, and every entry with the reason when one was undone.
import { Ban, HandCoins, Pencil, Printer, RotateCcw, Wallet } from 'lucide-react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Badge, Button, Modal, Refused, Spinner, Stat, cx, useLoad } from '../../ui/kit'
import { monthName } from '../charges/shared'
import { MonthLines } from './Forms'

export type EntryKind = 'advance' | 'bonus' | 'deduction' | 'absence' | 'days'
export type Action =
  | { kind: 'entry'; employee: any; first: EntryKind }
  | { kind: 'pay'; employee: any; month: string }
  | { kind: 'edit'; employee: any }
  | { kind: 'receipt'; employee: any; month: string }
  | { kind: 'undo_entry'; employee: any; entry: any }
  | { kind: 'reopen'; employee: any; month: string }

/** The month an employee can be paid for now, if any: the first open month, once it has begun. */
export function payableMonth(e: any, current: string): string | null {
  if (e.open_month > current) return null
  if (e.left_on && e.open_month > `${e.left_on.slice(0, 8)}01`) return null
  return e.open_month
}

/** Paid, to pay now, or still running. */
export function MonthBadge({ m }: { m: any }) {
  const { t } = useI18n()
  return <Badge tone={m.settled ? 'ok' : m.is_due ? 'warn' : 'neutral'}>{t(m.settled ? 'staff.state_paid' : m.is_due ? 'staff.state_due' : 'staff.state_open')}</Badge>
}

export function EmployeeCard({ id, onClose, onAction }: { id: string; onClose: () => void; onAction: (a: Action) => void }) {
  const { t, money, qty, date, lang } = useI18n()
  const s = useSession()
  const st = useLoad(() => rpc('employee_statement', { p_org: s.org, p_employee: id }), [s.org, id])
  const d = st.data as any
  const e = d?.employee
  const months: any[] = d?.months ?? []
  /** What a month takes off besides advances: unpaid absences, deductions and what was carried in from before. */
  const minus = (m: any) => Math.round((Number(m.absence_amount ?? 0) + Number(m.deductions ?? 0) + Number(m.carry_in ?? 0)) * 100) / 100
  const entries: any[] = d?.entries ?? []
  const payable = e ? payableMonth(e, d.current_month) : null
  const open = months.find((m) => m.month === (payable ?? e?.open_month)) ?? months.find((m) => !m.settled)
  const lastSettled = months.find((m) => m.settled)?.month
  const kinds: EntryKind[] = e?.pay_kind === 'daily' ? ['advance', 'bonus', 'deduction', 'days'] : ['advance', 'bonus', 'deduction', 'absence']
  const canEnter = e && (e.active || e.open_month <= `${e.left_on.slice(0, 8)}01`)
  return (
    <Modal wide title={e?.name ?? t('nav.staff')}
      sub={e ? [e.job, e.pay_kind === 'monthly' ? t('staff.per_month', { amount: money(e.amount) }) : t('staff.per_day', { amount: money(e.amount) }), t('staff.since', { date: date(e.start_date) })].filter(Boolean).join(' · ') : undefined}
      onClose={onClose}
      footer={e && <>
        <Button variant="secondary" icon={<Pencil className="h-4 w-4" />} onClick={() => onAction({ kind: 'edit', employee: e })}>{t('common.edit')}</Button>
        {payable && <Button icon={<Wallet className="h-4 w-4" />} onClick={() => onAction({ kind: 'pay', employee: e, month: payable })}>{t('staff.pay_month', { month: monthName(lang, payable) })}</Button>}
      </>}>
      {st.error ? <Refused error={st.error} /> : !d ? <Spinner /> : (
        <div className="space-y-5">
          {!e.active && <Badge tone="neutral">{t('staff.left_badge', { date: date(e.left_on) })}</Badge>}
          {canEnter && (
            <div className="flex flex-wrap gap-2">
              {kinds.map((k) => (
                <Button key={k} size="sm" variant={k === 'advance' ? 'primary' : 'soft'} icon={k === 'advance' ? <HandCoins className="h-4 w-4" /> : undefined}
                  onClick={() => onAction({ kind: 'entry', employee: e, first: k })}>{t(`staff.give_${k}`)}</Button>
              ))}
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-[3fr_2fr]">
            {open ? (
              <div>
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-mute">{monthName(lang, open.month)}</span>
                  {!open.settled && <span className="text-[12px] text-body">{t('staff.due_on', { date: date(open.due_on) })}</span>}
                </div>
                <MonthLines m={open} />
              </div>
            ) : <div className="text-[13.5px] text-body">{t('staff.nothing_open')}</div>}
            <Stat label={t('staff.total_paid')} value={money(d.total_paid)} sub={t('staff.total_paid_sub')} />
          </div>

          <div>
            <div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-mute">{t('staff.months')}</div>
            <div className="overflow-x-auto rounded-btn border border-line">
              <table className="w-full min-w-[720px]">
                <thead><tr>
                  <th className="th">{t('staff.month')}</th><th className="th text-end">{t('staff.salary')}</th>
                  <th className="th text-end">{t('staff.line_bonuses')}</th><th className="th text-end">{t('staff.col_minus')}</th><th className="th text-end">{t('staff.line_advances')}</th>
                  <th className="th text-end">{t('staff.paid_or_rest')}</th><th className="th">{t('stock.state')}</th><th className="th" />
                </tr></thead>
                <tbody>
                  {months.map((m) => (
                      <tr key={m.month} className="row">
                        <td className="td font-bold">{monthName(lang, m.month)}</td>
                        <td className="td num text-end">{money(m.base, false)}</td>
                        {/* Bonuses and what is taken off are shown, so the line adds up by eye: salary + bonuses − absences
                            and deductions − advances = paid (or left to pay). */}
                        <td className="td num text-end text-body" data-col="bonuses">{Number(m.bonuses) > 0 ? `+ ${money(m.bonuses, false)}` : money(0, false)}</td>
                        <td className="td num text-end text-body" data-col="minus">{minus(m) > 0 ? `\u200E− ${money(minus(m), false)}` : money(0, false)}</td>
                        <td className="td num text-end text-body" data-col="advances">{Number(m.advances) > 0 ? `\u200E− ${money(m.advances, false)}` : money(0, false)}</td>
                        <td className="td num text-end font-bold">{money(m.settled ? m.paid : m.rest, false)}</td>
                        <td className="td"><MonthBadge m={m} /></td>
                        <td className="td"><span className="flex justify-end gap-1">
                          {m.settled && <button type="button" title={t('staff.receipt')} aria-label={t('staff.receipt')} className="rounded-btn p-2 text-body hover:bg-panel hover:text-brand" onClick={() => onAction({ kind: 'receipt', employee: e, month: m.month })}><Printer className="h-4 w-4" /></button>}
                          {m.settled && m.month === lastSettled && <button type="button" title={t('staff.reopen')} aria-label={t('staff.reopen')} className="rounded-btn p-2 text-body hover:bg-bad-tint hover:text-bad" onClick={() => onAction({ kind: 'reopen', employee: e, month: m.month })}><RotateCcw className="h-4 w-4" /></button>}
                        </span></td>
                      </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-mute">{t('staff.entries')}</div>
            {entries.length === 0 ? <div className="text-[13.5px] text-body">{t('staff.no_entries')}</div> : (
              <div className="overflow-x-auto rounded-btn border border-line">
                <table className="w-full min-w-[560px]">
                  <tbody>
                    {entries.map((x) => (
                      <tr key={x.id} className="row first:border-t-0">
                        <td className="td num text-body">{date(x.date)}</td>
                        <td className="td">
                          <span className={cx('font-bold', x.cancelled && 'text-mute line-through')}>{t(`staff.kind_${x.kind}`)}</span>
                          <span className="block text-[12px] text-body">{[monthName(lang, x.month), x.method ? t(`charges.method_${x.method}`) : null, x.note, x.by_name].filter(Boolean).join(' · ')}</span>
                          {x.cancelled && <span className="block text-[12px] text-bad">{t('staff.undone_because', { reason: x.cancel_reason })}</span>}
                        </td>
                        <td className={cx('td num text-end font-bold', x.cancelled && 'text-mute line-through')}>
                          {x.kind === 'absence' || x.kind === 'days' ? t('staff.n_days', { n: qty(x.qty) }) : money(x.amount, false)}
                          {x.kind === 'absence' && !x.unpaid && <span className="block text-[11.5px] font-normal text-mute">{t('staff.paid_leave')}</span>}
                        </td>
                        <td className="td text-end">
                          {x.can_cancel && <button type="button" title={t('staff.cancel_entry')} aria-label={t('staff.cancel_entry')} className="rounded-btn p-2 text-body hover:bg-bad-tint hover:text-bad" onClick={() => onAction({ kind: 'undo_entry', employee: e, entry: x })}><Ban className="h-4 w-4" /></button>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  )
}
