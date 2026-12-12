// A supplier's credit note without goods (avoir): a year-end rebate, a price difference, damaged goods agreed by phone.
// It lowers what the shop owes at once; it is taken off the invoices now, or kept to be used when paying.
import { useRef, useState } from 'react'
import { ReceiptText } from 'lucide-react'
import { newId, rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Button, Field, Modal, Note, Seg, useAction } from '../../ui/kit'
import { cents, num } from './shared'

export const CREDIT_REASONS = ['rebate', 'price', 'damaged', 'other'] as const
type Reason = (typeof CREDIT_REASONS)[number]

export function CreditModal({ supplier, onClose, onDone }: { supplier: { id: string; name: string; balance: number }; onClose: () => void; onDone: () => void }) {
  const { t, money } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState<Reason>('rebate')
  const [doc, setDoc] = useState('')
  const [note, setNote] = useState('')
  const [apply, setApply] = useState<'now' | 'keep'>('now')
  const [clientId] = useState(newId)
  const sending = useRef(false)
  const value = cents(num(amount) ?? 0)
  const ready = value > 0

  const save = () => {
    if (sending.current || !ready) return
    sending.current = true
    run(async () => {
      await rpc('add_supplier_credit', { p_org: s.org, p_credit: {
        client_uuid: clientId, supplier_id: supplier.id, amount: value, reason, apply,
        doc_no: doc.trim() || undefined, note: note.trim() || undefined,
      } })
      onDone()
    }, t('purchases.credit_saved')).finally(() => { sending.current = false })
  }

  return (
    <Modal title={t('purchases.credit_title', { name: supplier.name })} sub={t('purchases.credit_sub')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!ready} icon={<ReceiptText className="h-4 w-4" />} onClick={save}>{t('purchases.credit_confirm')}</Button>
      </>}>
      <div className="space-y-4">
        <Field label={t('common.amount')}>
          <input className="input num text-[20px] font-extrabold" dir="ltr" inputMode="decimal" autoFocus value={amount}
            onChange={(e) => setAmount(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save() }} />
        </Field>
        <Field label={t('purchases.credit_reason')}>
          <select className="input" value={reason} onChange={(e) => setReason(e.target.value as Reason)}>
            {CREDIT_REASONS.map((r) => <option key={r} value={r}>{t(`purchases.credit_reason_${r}`)}</option>)}
          </select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('purchases.credit_doc')}><input className="input" dir="ltr" value={doc} onChange={(e) => setDoc(e.target.value)} /></Field>
          <Field label={t('common.note')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
        <Seg value={apply} onChange={setApply} options={[{ value: 'now', label: t('purchases.credit_now') }, { value: 'keep', label: t('purchases.credit_keep') }]} />
        <p className="text-[13px] text-body">{apply === 'now' ? t('purchases.credit_now_hint') : t('purchases.credit_keep_hint')}</p>
        {value > 0 && <Note tone="brand">{t('purchases.credit_after', { amount: money(cents(Number(supplier.balance) - value)) })}</Note>}
      </div>
    </Modal>
  )
}
