// Paying a supplier: the money goes on the invoice chosen (if any), then the old debt, then the oldest invoices.
import { useRef, useState } from 'react'
import { Banknote } from 'lucide-react'
import { newId, rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Button, Field, Modal, Note, Spinner, Toggle, useAction, useLoad } from '../../ui/kit'
import { CashLimitNote, PayMethodFields, cents, emptyCheque, num, payMethodReady, paymentPayload, type PayMethod } from './shared'

export function PayModal({ supplierId, purchase, onClose, onDone }: {
  supplierId: string
  purchase?: { id: string; doc_no: string | null; due_remaining: number }
  onClose: () => void
  onDone: () => void
}) {
  const { t, money } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const st = useLoad(() => rpc('supplier_statement', { p_org: s.org, p_supplier: supplierId, p_limit: 1 }), [supplierId])
  const sup = st.data?.supplier
  const owed = sup ? Math.max(Number(sup.balance), 0) : 0
  const [amount, setAmount] = useState<string>('')
  const [method, setMethod] = useState<PayMethod>('cash')
  const [cheque, setCheque] = useState(emptyCheque)
  const [note, setNote] = useState('')
  const [advance, setAdvance] = useState(false)
  const [result, setResult] = useState<any | null>(null)
  // Credit notes waiting with this supplier go on the invoice first, unless the reader keeps them for later.
  const credit = Number(st.data?.credit_left ?? 0)
  const [useCredit, setUseCredit] = useState(true)
  const usedCredit = credit > 0 && useCredit
  const invoiceLeft = purchase ? Math.max(cents(purchase.due_remaining - (usedCredit ? credit : 0)), 0) : null
  const [clientId] = useState(newId)
  const sending = useRef(false)
  const value = cents(num(amount) ?? 0)
  const shown = amount === '' && sup ? (invoiceLeft ?? owed) : value
  const extra = cents(shown - owed)
  const tillOpen = !!s.register?.open_session
  const ready = sup && (shown > 0 || usedCredit) && (shown <= 0 || payMethodReady(method, cheque, tillOpen)) && (extra <= 0 || advance)

  const pay = () => {
    if (sending.current) return
    sending.current = true
    run(async () => {
      const c = usedCredit ? await rpc('use_supplier_credit', { p_org: s.org, p_supplier: supplierId, p_purchase: purchase?.id ?? null }) : null
      const r = shown > 0
        ? await rpc('pay_supplier', { p_org: s.org, p_payment: {
          client_uuid: clientId, supplier_id: supplierId, amount: shown, purchase_id: purchase?.id, note: note.trim() || undefined,
          allow_advance: extra > 0 ? true : undefined, ...paymentPayload(method, cheque, s.register?.id),
        } })
        : { allocations: [], advance: 0, balance: sup.balance }
      setResult({ ...r, amount: shown, credit: c ? Number(c.used) : 0 })
    }, t('purchases.paid_ok')).finally(() => { sending.current = false })
  }

  if (result) {
    return (
      <Modal title={t('purchases.paid_title', { amount: money(result.amount) })} sub={t('purchases.balance_now', { amount: money(result.balance) })} onClose={onDone}
        footer={<Button arrow onClick={onDone}>{t('common.done')}</Button>}>
        <div className="space-y-2">
          <div className="text-[12px] font-bold uppercase tracking-wider text-mute">{t('purchases.went_on')}</div>
          {result.allocations.map((a: any, i: number) => (
            <div key={i} className="flex justify-between rounded-btn border border-line px-3 py-2 text-[14px]">
              <span className="font-bold" dir={a.doc_no ? 'ltr' : undefined}>{a.purchase_id ? (a.doc_no ?? t('purchases.no_doc')) : t('purchases.old_debt')}</span>
              <span className="num font-bold text-ok">{'‎'}− {money(a.amount)}</span>
            </div>
          ))}
          {result.credit > 0 && <Note tone="ok">{t('purchases.credit_used', { amount: money(result.credit) })}</Note>}
          {Number(result.advance) > 0 && <Note tone="brand">{t('purchases.advance_kept', { amount: money(result.advance) })}</Note>}
        </div>
      </Modal>
    )
  }

  return (
    <Modal title={t('purchases.pay_title', { name: sup?.name ?? '…' })} sub={sup ? t('purchases.we_owe', { amount: money(owed) }) : undefined} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!ready} icon={<Banknote className="h-4 w-4" />} onClick={pay}>{t('purchases.pay_confirm')}</Button>
      </>}>
      {!sup ? <Spinner /> : (
        <div className="space-y-4">
          {purchase && <Note tone="brand">{t('purchases.pay_invoice_first', { doc: purchase.doc_no ?? t('purchases.no_doc'), amount: money(purchase.due_remaining) })}</Note>}
          <Field label={t('common.amount')} hint={t('purchases.oldest_first')}>
            <input className="input num text-[22px] font-extrabold" dir="ltr" inputMode="decimal" autoFocus placeholder={String(invoiceLeft ?? owed)}
              value={amount === '' && purchase && st.data ? String(invoiceLeft) : amount} onFocus={(e) => e.target.select()} onChange={(e) => setAmount(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && ready) pay() }} />
          </Field>
          {credit > 0 && (
            <label className="flex items-center gap-2 rounded-btn border border-ok/40 bg-ok-tint px-3 py-2 text-[13.5px] font-bold text-ok">
              <Toggle on={useCredit} onChange={setUseCredit} label={t('purchases.use_credit', { amount: money(credit) })} />{t('purchases.use_credit', { amount: money(credit) })}
            </label>
          )}
          <PayMethodFields method={method} onMethod={setMethod} cheque={cheque} onCheque={setCheque} />
          <CashLimitNote supplierId={supplierId} amount={shown} method={method} />
          <Field label={t('common.note')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          {extra > 0 && (
            <div className="space-y-2">
              <Note tone="warn">{t('purchases.more_than_owed', { extra: money(extra) })}</Note>
              <label className="flex items-center gap-2 text-[13.5px] font-bold text-body"><Toggle on={advance} onChange={setAdvance} label={t('purchases.keep_advance')} />{t('purchases.keep_advance')}</label>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
