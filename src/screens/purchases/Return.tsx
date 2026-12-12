// Goods sent back to a supplier, out of one delivery: taken off what is owed, or paid back.
import { useRef, useState } from 'react'
import { Undo2 } from 'lucide-react'
import { newId, rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Button, Empty, Field, Modal, Note, Refused, Spinner, useAction, useLoad } from '../../ui/kit'
import { cents, num } from './shared'

type Refund = 'cash_till' | 'cash' | 'transfer'

export function ReturnModal({ supplierId, purchaseId, onClose, onDone }: { supplierId?: string; purchaseId?: string; onClose: () => void; onDone: () => void }) {
  const { t, money, date, nm, qty } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [picked, setPicked] = useState<string>(purchaseId ?? '')
  const list = useLoad(() => (supplierId && !purchaseId
    ? rpc('list_purchases', { p_org: s.org, p_limit: 100, p_filter: { supplier_id: supplierId } })
    : Promise.resolve([])), [supplierId, purchaseId])
  const pur = useLoad(() => (picked ? rpc('get_purchase', { p_org: s.org, p_purchase: picked }) : Promise.resolve(null)), [picked])
  const [qtys, setQtys] = useState<Record<string, string>>({})
  const [settle, setSettle] = useState<'debt' | 'cash'>('debt')
  const [refund, setRefund] = useState<Refund>('cash')
  const [reason, setReason] = useState('')
  const [clientId] = useState(newId)
  const sending = useRef(false)
  const p = pur.data
  const lines: any[] = p?.lines ?? []
  const left = (l: any) => Number(l.qty) - Number(l.returned_qty)
  const chosen = lines.map((l) => ({ l, q: num(qtys[l.id]) ?? 0 })).filter((x) => x.q > 0)
  const tooMuch = chosen.some((x) => x.q > left(x.l))
  const total = cents(chosen.reduce((n, x) => n + x.q * Number(x.l.unit_cost), 0))
  const tillOpen = !!s.register?.open_session
  const noSupplier = p && !p.supplier_id
  const effectiveSettle = noSupplier ? 'cash' : settle
  const ready = p && chosen.length > 0 && !tooMuch && !(effectiveSettle === 'cash' && refund === 'cash_till' && !tillOpen)

  const save = () => {
    if (sending.current || !ready) return
    sending.current = true
    run(async () => {
      await rpc('return_to_supplier', { p_org: s.org, p_return: {
        client_uuid: clientId, purchase_id: p.id, settle: effectiveSettle, reason: reason.trim() || undefined,
        lines: chosen.map((x) => ({ purchase_line_id: x.l.id, qty: x.q })),
        ...(effectiveSettle === 'cash' ? { refund_method: refund, register_id: refund === 'cash_till' ? s.register?.id : undefined } : {}),
      } })
      onDone()
    }, t('purchases.returned_ok')).finally(() => { sending.current = false })
  }

  const deliveries: any[] = list.data ?? []
  return (
    <Modal wide title={t('purchases.return_title')} sub={t('purchases.return_sub')} onClose={onClose}
      footer={<>
        <div className="me-auto text-[14px] text-body">{t('purchases.return_total')} <b className="num text-[17px] text-ink">{money(total)}</b></div>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!ready} icon={<Undo2 className="h-4 w-4" />} onClick={save}>{t('purchases.return_confirm')}</Button>
      </>}>
      <div className="space-y-4">
        {!purchaseId && (
          <Field label={t('purchases.return_from')}>
            <select className="input" value={picked} onChange={(e) => { setPicked(e.target.value); setQtys({}) }}>
              <option value="">{t('purchases.pick_delivery')}</option>
              {deliveries.map((d) => <option key={d.id} value={d.id}>{[d.doc_no ?? t('purchases.no_doc'), date(d.doc_date ?? d.created_at), money(d.total)].join(' · ')}</option>)}
            </select>
          </Field>
        )}
        {list.error ? <Refused error={list.error} /> : pur.error ? <Refused error={pur.error} /> : !picked ? (
          !list.loading && deliveries.length === 0 ? <Empty title={t('purchases.none')} /> : null
        ) : !p ? <Spinner /> : (
          <>
            <div className="overflow-x-auto rounded-btn border border-line">
              <table className="w-full min-w-[520px]">
                <thead><tr><th className="th">{t('stock.product')}</th><th className="th text-end">{t('purchases.can_return')}</th><th className="th text-end">{t('purchases.unit_cost')}</th><th className="th w-[130px]">{t('purchases.qty_back')}</th></tr></thead>
                <tbody>
                  {lines.map((l) => {
                    const q = num(qtys[l.id]) ?? 0
                    return (
                      <tr key={l.id} className="row">
                        <td className="td font-semibold">{nm(l)}</td>
                        <td className="td num text-end">{qty(left(l), l.unit)}</td>
                        <td className="td num text-end text-body">{money(l.unit_cost, false)}</td>
                        <td className="td">
                          <input className={'input num ' + (q > left(l) ? 'border-bad' : '')} dir="ltr" inputMode="decimal" placeholder="0" disabled={left(l) <= 0}
                            aria-label={t('purchases.qty_back')} value={qtys[l.id] ?? ''} onChange={(e) => setQtys({ ...qtys, [l.id]: e.target.value })} />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {tooMuch && <Note tone="bad">{t('purchases.return_too_much')}</Note>}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('purchases.settle')}>
                <select className="input" value={effectiveSettle} disabled={!!noSupplier} onChange={(e) => setSettle(e.target.value as 'debt' | 'cash')}>
                  <option value="debt">{t('purchases.settle_debt')}</option>
                  <option value="cash">{t('purchases.settle_cash')}</option>
                </select>
              </Field>
              {effectiveSettle === 'cash' && (
                <Field label={t('purchases.refund_how')}>
                  <select className="input" value={refund} onChange={(e) => setRefund(e.target.value as Refund)}>
                    {(['cash', 'cash_till', 'transfer'] as Refund[]).map((m) => <option key={m} value={m} disabled={m === 'cash_till' && !tillOpen}>{t(`purchases.refund_${m}`)}</option>)}
                  </select>
                </Field>
              )}
              <Field label={t('common.reason')} className="sm:col-span-2"><input className="input" placeholder={t('purchases.reason_ph')} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
