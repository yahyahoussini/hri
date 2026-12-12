// The forms of the staff screen: an employee, an entry (advance, bonus, deduction,
// absence, days worked), paying the rest of a month, and undoing with a reason.
import { useState } from 'react'
import { newId, rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Button, Field, Modal, Note, Refused, Seg, Spinner, Toggle, cx, useAction, useLoad } from '../../ui/kit'
import { Chips, EnterForm, PayHow, amountOf, localToday, monthName, shiftMonth, usePayHow } from '../charges/shared'

/** The lines of one employee's month, from the salary down to what is left to pay. */
export function MonthLines({ m }: { m: any }) {
  const { t, money, qty } = useI18n()
  const rows: Array<[string, string, string?]> = []
  if (m.pay_kind === 'daily') rows.push([t('staff.line_days', { n: qty(m.days_worked), rate: money(m.rate) }), money(m.base)])
  else rows.push([t('staff.line_base'), money(m.base), m.worked_days < m.month_days ? t('staff.line_part', { n: m.worked_days, of: m.month_days }) : undefined])
  if (Number(m.absence_days) > 0) rows.push([t('staff.line_absences', { n: qty(m.absence_days) }), `‎− ${money(m.absence_amount)}`])
  if (Number(m.bonuses) > 0) rows.push([t('staff.line_bonuses'), `+ ${money(m.bonuses)}`])
  if (Number(m.deductions) > 0) rows.push([t('staff.line_deductions'), `‎− ${money(m.deductions)}`])
  if (Number(m.advances) > 0) rows.push([t('staff.line_advances'), `‎− ${money(m.advances)}`])
  if (Number(m.carry_in) > 0) rows.push([t('staff.line_carry_in'), `‎− ${money(m.carry_in)}`])
  return (
    <dl className="divide-y divide-line rounded-btn border border-line text-[13.5px]">
      {rows.map(([k, v, sub], i) => (
        <div key={i} className="flex justify-between gap-3 px-3 py-1.5"><dt>{k}{sub && <span className="block text-[12px] text-mute">{sub}</span>}</dt><dd className="num whitespace-nowrap">{v}</dd></div>
      ))}
      <div className="flex justify-between gap-3 bg-panel/60 px-3 py-2 text-[15px] font-extrabold">
        <dt>{m.settled ? t('staff.line_paid') : t('staff.rest')}</dt><dd className="num whitespace-nowrap">{money(m.settled ? m.paid : m.rest)}</dd>
      </div>
      {Number(m.carry_out) > 0 && <div className="flex justify-between gap-3 px-3 py-1.5 text-warn"><dt>{t('staff.line_carry_out')}</dt><dd className="num whitespace-nowrap">{money(m.carry_out)}</dd></div>}
    </dl>
  )
}

export function EmployeeForm({ employee, team, onClose, onDone }: { employee: any; team: any[]; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [id] = useState<string>(() => employee.id ?? newId())
  const [name, setName] = useState<string>(employee.name ?? '')
  const [phone, setPhone] = useState<string>(employee.phone ?? '')
  const [job, setJob] = useState<string>(employee.job ?? '')
  const [start, setStart] = useState<string>(employee.start_date ?? localToday())
  const [kind, setKind] = useState<'monthly' | 'daily'>(employee.pay_kind ?? 'monthly')
  const [amount, setAmount] = useState<string>(employee.amount != null ? String(employee.amount) : '')
  const [payDay, setPayDay] = useState<string>(String(employee.pay_day ?? 30))
  const [user, setUser] = useState<string>(employee.user_id ?? '')
  const [gone, setGone] = useState<boolean>(!!employee.left_on)
  const [leftOn, setLeftOn] = useState<string>(employee.left_on ?? localToday())
  const [note, setNote] = useState<string>(employee.note ?? '')
  const value = amountOf(amount)
  const day = Number(payDay)
  const ok = name.trim().length >= 2 && value > 0 && !!start && Number.isInteger(day) && day >= 1 && day <= 31
  const save = () => run(async () => {
    await rpc('upsert_employee', { p_org: s.org, p_employee: {
      id, name, phone: phone || null, job: job || null, start_date: start, pay_kind: kind, amount: value, pay_day: day,
      user_id: user || null, left_on: gone ? leftOn : null, note: note || null } })
    onDone()
  }, t('common.saved'))
  return (
    <Modal title={employee.id ? t('staff.edit_employee') : t('staff.new_employee')} sub={t('staff.employee_form_sub')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!ok} onClick={save}>{t('common.save')}</Button>
      </>}>
      <EnterForm className="space-y-4" onEnter={ok && !busy ? save : null}>
        <Field label={t('staff.name')}><input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('staff.job')}><input className="input" value={job} onChange={(e) => setJob(e.target.value)} /></Field>
          <Field label={t('common.phone')}><input className="input num" dir="ltr" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
          <Field label={t('staff.start_date')}><input type="date" className="input num" dir="ltr" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
          <Field label={t('staff.team_member')} hint={t('staff.team_member_hint')}>
            <select className="input" value={user} onChange={(e) => setUser(e.target.value)}>
              <option value="">{t('staff.no_team_member')}</option>
              {team.map((m) => <option key={m.user_id} value={m.user_id}>{m.full_name}</option>)}
            </select>
          </Field>
        </div>
        <div>
          <span className="mb-1 block text-[12.5px] font-bold text-ink">{t('staff.pay_kind')}</span>
          <Seg value={kind} onChange={setKind} options={[{ value: 'monthly', label: t('staff.pay_kind_monthly') }, { value: 'daily', label: t('staff.pay_kind_daily') }]} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={kind === 'monthly' ? t('staff.amount_month') : t('staff.amount_day')}><input className="input num font-bold" dir="ltr" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <Field label={t('staff.pay_day')} hint={t('staff.pay_day_hint')}><input className="input num" dir="ltr" inputMode="numeric" value={payDay} onChange={(e) => setPayDay(e.target.value)} /></Field>
        </div>
        {employee.id && (
          <div className="rounded-btn border border-line p-3">
            <label className="flex items-center gap-2 text-[13.5px] font-bold text-body"><Toggle on={gone} onChange={setGone} label={t('staff.has_left')} />{t('staff.has_left')}</label>
            {gone && <Field className="mt-3" label={t('staff.left_on')}><input type="date" className="input num" dir="ltr" max={localToday()} value={leftOn} onChange={(e) => setLeftOn(e.target.value)} /></Field>}
          </div>
        )}
        <Field label={t('common.note')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <div className="text-[12px] text-mute">{t('staff.no_id_numbers')}</div>
      </EnterForm>
    </Modal>
  )
}

type Kind = 'advance' | 'bonus' | 'deduction' | 'absence' | 'days'

/** The months an entry may count in: from the first open month to the current one. */
function openMonths(employee: any, current: string): string[] {
  let end = employee.open_month > current ? employee.open_month : current
  if (employee.left_on && `${employee.left_on.slice(0, 8)}01` < end) end = `${employee.left_on.slice(0, 8)}01`
  const out: string[] = []
  for (let m = employee.open_month as string; m <= end && out.length < 6; m = shiftMonth(m, 1)) out.push(m)
  return out
}

export function EntryForm({ employee, current, first = 'advance', onClose, onDone }: { employee: any; current: string; first?: Kind; onClose: () => void; onDone: () => void }) {
  const { t, lang } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const how = usePayHow()
  const [id] = useState(newId)                    // a double click gives the advance once
  const [kind, setKind] = useState<Kind>(first)
  const months = openMonths(employee, current)
  const [month, setMonth] = useState<string>(months[months.length - 1] ?? current)
  const [amount, setAmount] = useState('')
  const [days, setDays] = useState('')
  const [unpaid, setUnpaid] = useState(true)
  const [day, setDay] = useState(localToday())
  const [note, setNote] = useState('')
  const kinds: Kind[] = ['advance', 'bonus', 'deduction', employee.pay_kind === 'daily' ? 'days' : 'absence']
  const byDays = kind === 'absence' || kind === 'days'
  const value = amountOf(byDays ? days : amount)
  const ready = value > 0 && months.length > 0
  const save = () => run(async () => {
    await rpc('staff_entry', { p_org: s.org, p_entry: {
      client_uuid: id, employee_id: employee.id, kind, month, note: note || null,
      ...(byDays ? { qty: value, unpaid } : { amount: value }),
      ...(kind === 'advance' ? { ...how.sent, ...(how.fromTill ? {} : { date: day }) } : {}) } })
    onDone()
  }, t('common.saved'))
  return (
    <Modal title={t('staff.entry_title', { name: employee.name })} sub={t(`staff.kind_sub_${kind}`)} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!ready} onClick={save}>{t('common.save')}</Button>
      </>}>
      {months.length === 0 ? <Note tone="brand">{t('staff.nothing_open')}</Note> : (
        <EnterForm className="space-y-4" onEnter={ready && !busy ? save : null}>
          <Chips value={kind} onChange={setKind} options={kinds.map((k) => ({ value: k, label: t(`staff.kind_${k}`) }))} />
          {byDays
            ? <Field label={t('staff.days')}><input className="input num text-[20px] font-bold" dir="ltr" inputMode="decimal" autoFocus value={days} onChange={(e) => setDays(e.target.value)} /></Field>
            : <Field label={t('common.amount')}><input className="input num text-[20px] font-bold" dir="ltr" inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>}
          {kind === 'absence' && <label className="flex items-center gap-2 text-[13.5px] font-bold text-body"><Toggle on={unpaid} onChange={setUnpaid} label={t('staff.unpaid')} />{t('staff.unpaid')}</label>}
          {kind === 'advance' && <>
            <PayHow how={how} />
            {!how.fromTill && <Field label={t('common.date')}><input type="date" className="input num" dir="ltr" max={localToday()} value={day} onChange={(e) => setDay(e.target.value)} /></Field>}
          </>}
          {months.length > 1
            ? <Field label={t('staff.counts_in')}>
                <select className="input" value={month} onChange={(e) => setMonth(e.target.value)}>
                  {months.map((m) => <option key={m} value={m}>{monthName(lang, m)}</option>)}
                </select>
              </Field>
            : <div className="text-[13px] text-body">{t('staff.counts_in')} : <span className="font-bold text-ink">{monthName(lang, month)}</span></div>}
          <Field label={t('common.note')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </EnterForm>
      )}
    </Modal>
  )
}

export function PayForm({ employee, month, onClose, onDone }: { employee: any; month: string; onClose: () => void; onDone: (paid: number) => void }) {
  const { t, money, lang } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const how = usePayHow()
  const [id] = useState(newId)                    // a double click pays once
  const [day, setDay] = useState(localToday())
  const [note, setNote] = useState('')
  const st = useLoad(() => rpc('employee_statement', { p_org: s.org, p_employee: employee.id }), [s.org, employee.id])
  const m = ((st.data as any)?.months ?? []).find((x: any) => x.month === month)
  const rest = Number(m?.rest ?? 0)
  const ready = !!m && !m.settled
  const save = () => run(async () => {
    const r = await rpc<any>('pay_salary', { p_org: s.org, p_payment: {
      client_uuid: id, employee_id: employee.id, month, note: note || null,
      ...how.sent, ...(how.fromTill ? {} : { date: day }) } })
    onDone(Number(r.paid))
  }, rest > 0 ? t('staff.paid_ok') : t('staff.closed_ok'))
  return (
    <Modal title={t('staff.pay_title', { name: employee.name })} sub={monthName(lang, month)} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!ready} onClick={save}>{rest > 0 ? t('staff.pay_rest', { amount: money(rest) }) : t('staff.close_month')}</Button>
      </>}>
      {st.error ? <Refused error={st.error} /> : !st.data ? <Spinner /> : !m ? <Note tone="warn">{t('staff.nothing_open')}</Note> : (
        <EnterForm className="space-y-4" onEnter={ready && !busy ? save : null}>
          <MonthLines m={m} />
          {m.settled ? <Note tone="ok">{t('staff.already_settled')}</Note> : rest > 0 ? <>
            <PayHow how={how} />
            {!how.fromTill && <Field label={t('common.date')}><input type="date" className="input num" dir="ltr" max={localToday()} value={day} onChange={(e) => setDay(e.target.value)} /></Field>}
            <Field label={t('common.note')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            <div className="text-[12.5px] text-body">{t('staff.pay_closes')}</div>
          </> : (
            <Note tone="brand">{Number(m.carry_out) > 0 ? t('staff.nothing_to_pay_carry', { amount: money(m.carry_out) }) : t('staff.nothing_to_pay')}</Note>
          )}
        </EnterForm>
      )}
    </Modal>
  )
}

/** Undoing something with a reason: an entry, or the settlement of a month. */
export function UndoForm({ title, sub, note, onClose, send }: { title: string; sub: string; note: string; onClose: () => void; send: (reason: string) => Promise<void> }) {
  const { t } = useI18n()
  const { busy, run } = useAction()
  const [reason, setReason] = useState('')
  const ready = reason.trim().length >= 3
  const save = () => run(() => send(reason), t('staff.undone_ok'))
  return (
    <Modal title={title} sub={sub} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.back')}</Button>
        <Button variant="danger" busy={busy} disabled={!ready} onClick={save}>{t('staff.undo_confirm')}</Button>
      </>}>
      <EnterForm className="space-y-4" onEnter={ready && !busy ? save : null}>
        <Note tone="warn">{note}</Note>
        <Field label={t('common.reason')}><input className="input" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </EnterForm>
    </Modal>
  )
}
