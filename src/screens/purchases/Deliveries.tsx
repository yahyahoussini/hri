// The deliveries received, with what is left to pay on each, and one delivery in full.
import { useState } from 'react'
import { HandCoins, Truck, Undo2 } from 'lucide-react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Badge, Button, Card, Empty, Field, Modal, Refused, Spinner, Stat, Toggle, cx, useLoad } from '../../ui/kit'
import { PayModal } from './Pay'
import { ReturnModal } from './Return'
import { OwedLine, StateBadge, pctText } from './shared'

export function DeliveriesTab({ suppliers, version, onReceive, onChanged }: { suppliers: any[]; version: number; onReceive: () => void; onChanged: () => void }) {
  const { t, money, date } = useI18n()
  const s = useSession()
  const [supplier, setSupplier] = useState('')
  const [unpaid, setUnpaid] = useState(false)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const list = useLoad(() => rpc('list_purchases', { p_org: s.org, p_limit: 200, p_filter: { supplier_id: supplier || undefined, unpaid, from: from || undefined, to: to || undefined } }),
    [s.org, supplier, unpaid, from, to, version])
  const dues = useLoad(() => rpc('supplier_dues', { p_org: s.org }), [s.org, version])
  const [open, setOpen] = useState<string | null>(null)
  const rows: any[] = list.data ?? []
  const sum = rows.reduce((n, p) => n + Number(p.total), 0)
  const left = rows.reduce((n, p) => n + Number(p.due_remaining), 0)
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat tone="brand" label={t('purchases.bought')} value={money(sum)} sub={t('purchases.n_deliveries', { n: rows.length })} />
        <Stat label={t('buy3.left_on_shown')} value={money(left)} sub={t('purchases.on_these')} />
        <Stat label={t('purchases.state_overdue')} value={rows.filter((p) => p.state === 'overdue').length} sub={t('purchases.overdue_sub')} />
      </div>
      <OwedLine d={dues.data} />
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-end gap-3 border-b border-line p-3">
          <Field label={t('purchases.supplier')} className="min-w-[180px] flex-1">
            <select className="input" value={supplier} onChange={(e) => setSupplier(e.target.value)}>
              <option value="">{t('common.all')}</option>
              {suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </Field>
          <Field label={t('purchases.from_day')}><input className="input" type="date" dir="ltr" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label={t('purchases.to_day')}><input className="input" type="date" dir="ltr" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          <label className="flex items-center gap-2 pb-2.5 text-[13.5px] font-bold text-body"><Toggle on={unpaid} onChange={setUnpaid} label={t('purchases.only_unpaid')} />{t('purchases.only_unpaid')}</label>
        </div>
        {list.error ? <Refused error={list.error} /> : list.loading && !list.data ? <Spinner /> : rows.length === 0 ? (
          <Empty icon={<Truck className="h-5 w-5" />} title={t('purchases.none')} action={<Button onClick={onReceive}>{t('purchases.receive')}</Button>} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead><tr>
                <th className="th">{t('purchases.doc_date')}</th><th className="th">{t('purchases.supplier')}</th><th className="th text-end">{t('purchases.total')}</th>
                <th className="th text-end">{t('purchases.left_to_pay')}</th><th className="th">{t('purchases.due_date')}</th><th className="th">{t('purchases.state')}</th>
              </tr></thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id} className="row cursor-pointer hover:bg-brand-tint/40" onClick={() => setOpen(p.id)}>
                    <td className="td num text-body">{date(p.doc_date ?? p.created_at)}</td>
                    <td className="td"><div className="font-semibold">{p.supplier_name ?? t('purchases.no_supplier_short')}</div>{p.doc_no && <div className="num text-[12px] text-mute" dir="ltr">{p.doc_no}</div>}</td>
                    <td className="td num text-end font-bold">{money(p.total, false)}</td>
                    <td className={cx('td num text-end font-bold', Number(p.due_remaining) > 0 ? 'text-ink' : 'text-mute')}>{money(p.due_remaining, false)}</td>
                    <td className="td num text-body">{Number(p.due_remaining) > 0 ? date(p.due_date) : '—'}</td>
                    <td className="td"><StateBadge state={p.state} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {open && <DeliveryModal id={open} onClose={() => setOpen(null)} onChanged={() => { list.reload(); onChanged() }} />}
    </div>
  )
}

/** One delivery: its lines, what paid it, what went back, what is left. */
export function DeliveryModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { t, money, date, nm, qty, lang } = useI18n()
  const s = useSession()
  const d = useLoad(() => rpc('get_purchase', { p_org: s.org, p_purchase: id }), [id])
  const [modal, setModal] = useState<null | 'pay' | 'return'>(null)
  const p = d.data
  const done = () => { setModal(null); d.reload(); onChanged() }
  const canReturn = p && p.lines.some((l: any) => Number(l.qty) > Number(l.returned_qty))
  return (
    <Modal wide title={p ? `${p.supplier_name ?? t('purchases.no_supplier_short')}${p.doc_no ? ` · ${p.doc_no}` : ''}` : '…'}
      sub={p ? t('purchases.doc_line', { date: date(p.doc_date ?? p.created_at), due: date(p.due_date) }) : undefined} onClose={onClose}
      footer={p && <>
        <Button variant="ghost" icon={<Undo2 className="h-4 w-4" />} disabled={!canReturn} onClick={() => setModal('return')}>{t('purchases.return_goods')}</Button>
        {p.supplier_id && <Button icon={<HandCoins className="h-4 w-4" />} disabled={Number(p.due_remaining) <= 0} onClick={() => setModal('pay')}>{t('purchases.pay')}</Button>}
      </>}>
      {d.error ? <Refused error={d.error} /> : !p ? <Spinner /> : (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat tone="brand" label={t('purchases.left_to_pay')} value={money(p.due_remaining)} sub={<StateBadge state={p.state} />} />
            <Stat label={t('purchases.total')} value={money(p.total)} sub={p.warehouse_name} />
            <Stat label={t('purchases.paid')} value={money(p.paid)} sub={Number(p.credited) > 0 ? t('purchases.credited_line', { amount: money(p.credited) }) : undefined} />
          </div>
          <div>
            <h3 className="mb-2 text-[12px] font-bold uppercase tracking-wider text-mute">{t('purchases.lines')}</h3>
            <div className="overflow-x-auto rounded-btn border border-line">
              <table className="w-full min-w-[520px]">
                <thead><tr><th className="th">{t('stock.product')}</th><th className="th text-end">{t('purchases.qty')}</th><th className="th text-end">{t('purchases.unit_cost')}</th><th className="th text-end">{t('purchases.total')}</th></tr></thead>
                <tbody>
                  {p.lines.map((l: any) => (
                    <tr key={l.id} className="row">
                      <td className="td"><div className="font-semibold">{nm(l)}</div>
                        {(Number(l.free_qty) > 0 || Number(l.discount_pct) > 0 || l.expiry_date) && (
                          <div className="text-[12px] text-body">{[
                            Number(l.free_qty) > 0 ? t('purchases.free_line', { qty: qty(l.free_qty, l.unit) }) : null,
                            Number(l.discount_pct) > 0 ? t('purchases.disc_line', { pct: pctText(Number(l.discount_pct), lang) }) : null,
                            l.expiry_date ? t('purchases.expiry_line', { date: date(l.expiry_date) }) : null,
                          ].filter(Boolean).join(' · ')}</div>
                        )}
                        {Number(l.returned_qty) > 0 && <div className="text-[12px] text-warn">{t('purchases.returned_qty', { qty: qty(l.returned_qty, l.unit) })}</div>}</td>
                      <td className="td num text-end">{l.packs ? `${qty(l.packs)} × ${nm({ label: l.pack_label, label_ar: l.pack_label_ar })}` : qty(l.qty, l.unit)}</td>
                      <td className="td num text-end text-body">{money(l.unit_cost, false)}</td>
                      <td className="td num text-end font-bold">{money(l.line_total, false)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {p.total_ht !== null && (
            <div className="ms-auto max-w-[380px] space-y-1 text-[13.5px]" data-totals>
              <div className="flex justify-between gap-3"><span>{t('purchases.total_ht')}</span><b className="num">{money(p.total_ht)}</b></div>
              {Number(p.discount_amount) > 0 && <div className="flex justify-between gap-3 text-body"><span>{t('purchases.discount_line')}</span><span className="num">{'‎'}− {money(p.discount_amount)}</span></div>}
              {p.vat_lines.map((v: any) => (
                <div key={v.rate} className="flex justify-between gap-3 text-body"><span>{t('purchases.vat_line', { rate: Number(v.rate), base: money(v.base) })}</span><span className="num">{money(v.vat)}</span></div>
              ))}
              <div className="flex justify-between gap-3 border-t border-line pt-1 font-bold"><span>{t('purchases.total_ttc')}</span><span className="num">{money(p.total)}</span></div>
            </div>
          )}
          <div>
            <h3 className="mb-2 text-[12px] font-bold uppercase tracking-wider text-mute">{t('purchases.payments')}</h3>
            {p.payments.length === 0 ? <p className="text-[13.5px] text-body">{t('purchases.no_payment')}</p> : (
              <div className="space-y-1.5">
                {p.payments.map((x: any, i: number) => (
                  <div key={i} className="flex flex-wrap items-center gap-2 rounded-btn border border-line px-3 py-2 text-[13.5px]">
                    <span className="font-bold">{x.source === 'return' ? t('purchases.by_return') : x.source === 'credit' ? t('purchases.by_credit') : t(`purchases.method_${x.method}`)}</span>
                    {x.cheque_no && <span className="num text-body" dir="ltr">{x.cheque_no}{x.cheque_bank ? ` · ${x.cheque_bank}` : ''}</span>}
                    {x.cheque_due && <span className="text-body">{t('purchases.cheque_due_on', { date: date(x.cheque_due) })}</span>}
                    <span className="text-mute">{date(x.paid_on)}</span>
                    {x.status !== 'valid' && <Badge tone="bad">{t(`purchases.cheque_status_${x.status}`)}</Badge>}
                    <span className={cx('num ms-auto font-bold', x.status === 'valid' ? 'text-ok' : 'text-mute line-through')}>{money(x.amount)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          {p.note && <p className="text-[13.5px] text-body">{p.note}</p>}
          {p.created_by_name && <p className="text-[12px] text-mute">{t('purchases.received_by', { name: p.created_by_name, date: date(p.created_at, true) })}</p>}
        </div>
      )}
      {modal === 'pay' && p && <PayModal supplierId={p.supplier_id} purchase={{ id: p.id, doc_no: p.doc_no, due_remaining: Number(p.due_remaining) }} onClose={() => setModal(null)} onDone={done} />}
      {modal === 'return' && p && <ReturnModal purchaseId={p.id} onClose={() => setModal(null)} onDone={done} />}
    </Modal>
  )
}
