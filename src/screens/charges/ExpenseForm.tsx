// One expense: what for, how much, when, paid how. Used from the charges screen and from the till days.
import { useState } from 'react'
import { newId, rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Button, Field, Modal, useAction } from '../../ui/kit'
import { CATEGORIES, Chips, EnterForm, PayHow, amountOf, localToday, usePayHow } from './shared'

export function ExpenseForm({ preferTill, onClose, onDone }: { preferTill?: boolean; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const how = usePayHow(preferTill)
  const [id] = useState(newId)                    // the same form sent twice is one expense
  const [category, setCategory] = useState<string>('transport')
  const [amount, setAmount] = useState('')
  const [day, setDay] = useState(localToday())
  const [receipt, setReceipt] = useState('')
  const [note, setNote] = useState('')
  const value = amountOf(amount)
  // Staff has its own screen for advances and salaries; without that part they are typed here.
  const categories = CATEGORIES.filter((c) => c !== 'salary' || !s.has('staff'))
  const ready = value > 0
  const save = () => run(async () => {
    await rpc('record_expense', { p_org: s.org, p_expense: {
      client_uuid: id, category, amount: value, note: note || null, receipt_no: receipt || null,
      ...how.sent, ...(how.fromTill ? {} : { date: day }) } })
    onDone()
  }, t('common.saved'))
  return (
    <Modal title={t('cash.expense')} sub={t('cash.expense_sub')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!ready} onClick={save}>{t('common.save')}</Button>
      </>}>
      <EnterForm className="space-y-4" onEnter={ready && !busy ? save : null}>
        <div>
          <span className="mb-1 block text-[12.5px] font-bold text-ink">{t('charges.category')}</span>
          <Chips value={category} onChange={setCategory} options={categories.map((c) => ({ value: c, label: t(`expense.${c}`) }))} />
        </div>
        <Field label={t('common.amount')}><input className="input num text-[20px] font-bold" dir="ltr" inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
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
