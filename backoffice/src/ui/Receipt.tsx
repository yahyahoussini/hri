// A payment's receipt, in the client's language, with the seller's business on top: printable alone
// on the sheet (class print-sheet). Its number comes from the database, in order, never skipped.
import { Printer } from 'lucide-react'
import { translate, useI18n } from '../../../src/lib/i18n'
import { Button, Modal, Refused, Spinner, useLoad } from '../../../src/ui/kit'
import { fmtDate, fmtMoney, langOf } from '../lib/links'
import { useBo, type Row } from './bits'

export function ReceiptBox({ paymentId, onClose }: { paymentId: string; onClose: () => void }) {
  const { t } = useI18n()
  const s = useBo()
  const q = useLoad(() => s.api<Row>('bo_receipt', { p_id: paymentId }), [paymentId])
  return (
    <Modal wide title={t('bo.receipt.title')} sub={q.data?.payment.receipt_no} onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>{t('bo.common.close')}</Button>
        <Button icon={<Printer className="h-4 w-4" />} disabled={!q.data} onClick={() => window.print()}>{t('bo.receipt.print')}</Button>
      </>
    }>
      {q.error ? <Refused error={q.error} /> : !q.data ? <Spinner /> : <ReceiptSheet r={q.data} />}
    </Modal>
  )
}

export function ReceiptSheet({ r }: { r: Row }) {
  const lang = langOf(r.client.lang)
  const w = (key: string, vars?: Record<string, string | number>) => translate(lang, key, vars) ?? key
  const p = r.payment
  const c = r.client
  const b = r.biz ?? {}
  const line = (label: string, value: string | null | undefined) => value ? (
    <div className="flex gap-3 py-1"><span className="w-40 shrink-0 text-body">{label}</span><span className="font-semibold">{value}</span></div>
  ) : null
  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang} className="print-sheet sheet-a4 mx-auto w-full max-w-[680px] rounded-btn border border-line bg-white p-5 text-[13px] text-ink" data-testid="receipt">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
        <div>
          <div className="text-[16px] font-extrabold">{b.name ?? ''}</div>
          {b.address && <div className="text-body">{b.address}</div>}
          {b.phone && <div className="text-body" dir="ltr">{b.phone}</div>}
          {b.ice && <div className="text-body">{w('bo.receipt.ice', { ice: b.ice })}</div>}
        </div>
        <div className="text-end">
          <div className="text-[18px] font-extrabold">{w('bo.receipt.title')}</div>
          <div className="font-mono" dir="ltr">{p.receipt_no}</div>
          <div className="text-body">{fmtDate(lang, p.paid_on)}</div>
        </div>
      </div>
      {p.voided && <div className="my-3 rounded-btn border-2 border-bad p-2 text-center text-[15px] font-extrabold text-bad">{w('bo.receipt.voided', { why: p.void_reason ?? '' })}</div>}
      <div className="py-3">
        {line(w('bo.receipt.from'), [c.shop_name, c.owner_name].filter(Boolean).join(' · '))}
        {line(w('bo.receipt.where'), [c.address, c.city].filter(Boolean).join(', '))}
        {c.ice && line(w('bo.receipt.client_ice'), c.ice)}
        {line(w('bo.receipt.ref'), c.ref)}
        {line(w('bo.receipt.for'), p.period_from && p.period_to ? w('bo.receipt.period', { from: fmtDate(lang, p.period_from), until: fmtDate(lang, p.period_to) }) : w('bo.receipt.for_service'))}
        {line(w('bo.receipt.method'), w(`bo.method.${p.method}`))}
        {p.note && line(w('bo.receipt.note'), p.note)}
      </div>
      <div className="flex items-center justify-between rounded-btn bg-panel p-3">
        <span className="text-[14px] font-bold">{w('bo.receipt.amount')}</span>
        <span className="num text-[20px] font-extrabold">{fmtMoney(lang, Number(p.amount))}</span>
      </div>
      <div className="mt-4 flex flex-wrap justify-between gap-3 text-body">
        <span>{p.made_by ? w('bo.receipt.by', { name: p.made_by }) : ''}</span>
        <span>{w('bo.receipt.thanks')}</span>
      </div>
    </div>
  )
}
