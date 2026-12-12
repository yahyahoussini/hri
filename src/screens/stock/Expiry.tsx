// Expiry dates: the lots received with a date, those that expire soon and those already expired (in red),
// marked "sold" once gone through the till, or "thrown away" (taken out of the stock as a loss for expiry).
// The program does not pick lots by itself when selling.
import { useRef, useState } from 'react'
import { CalendarClock } from 'lucide-react'
import { newId, rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Badge, Button, Card, Empty, Field, Modal, Note, Refused, Seg, Spinner, TableBox, cx, useAction, useLoad, useToast } from '../../ui/kit'

const WINDOWS = ['7', '15', '30', '60', '90'] as const
type Win = (typeof WINDOWS)[number]

export function ExpiryTab() {
  const { t, qty, date, nm } = useI18n()
  const s = useSession()
  const toast = useToast()
  const { run } = useAction()
  const [days, setDays] = useState<Win>('30')
  const list = useLoad(() => rpc('list_lots', { p_org: s.org, p_days: Number(days) }), [s.org, days])
  const [throwing, setThrowing] = useState<any | null>(null)
  const canClose = s.can('stock.manage')
  const rows: any[] = list.data?.rows ?? []
  const sold = (lot: any) => run(async () => {
    await rpc('close_lot', { p_org: s.org, p_lot: lot.id, p_how: 'sold' })
    list.reload()
  }, t('expiry.marked_sold'))

  return (
    <div className="space-y-4">
      <Note tone="brand">{t('expiry.not_picked')}</Note>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-3">
          <span className="text-[13.5px] font-bold text-body">{t('expiry.within')}</span>
          <Seg value={days} onChange={setDays} options={WINDOWS.map((w) => ({ value: w, label: t('expiry.days', { n: Number(w) }) }))} />
        </div>
        {list.error ? <Refused error={list.error} /> : !list.data ? <Spinner /> : rows.length === 0 ? (
          <Empty icon={<CalendarClock className="h-5 w-5" />} title={t('expiry.none')} sub={t('expiry.none_sub')} />
        ) : (
          <TableBox>
            <table className="w-full min-w-[680px]">
              <thead><tr>
                <th className="th">{t('stock.product')}</th><th className="th">{t('expiry.date')}</th>
                <th className="th text-end">{t('expiry.received')}</th><th className="th text-end">{t('expiry.in_stock')}</th><th className="th" />
              </tr></thead>
              <tbody>
                {rows.map((l) => {
                  const left = Number(l.days_left)
                  return (
                    <tr key={l.id} className={cx('row', left < 0 && 'bg-bad-tint/50')} data-lot={l.id}>
                      <td className="td">
                        <div className="font-bold">{nm(l)}</div>
                        <div className="text-[12px] text-body">{[l.warehouse_name, l.supplier_name, l.doc_no].filter(Boolean).join(' · ')}</div>
                      </td>
                      <td className="td">
                        <div className={cx('num font-bold', left < 0 ? 'text-bad' : left <= 7 ? 'text-warn' : 'text-ink')}>{date(l.expiry_date)}</div>
                        {left < 0 ? <Badge tone="bad">{t('expiry.expired_days', { n: -left })}</Badge>
                          : left === 0 ? <Badge tone="bad">{t('expiry.today')}</Badge>
                          : <Badge tone={left <= 7 ? 'warn' : 'neutral'}>{t('expiry.in_days', { n: left })}</Badge>}
                      </td>
                      <td className="td num text-end">{qty(l.qty_received, l.unit)}</td>
                      <td className="td num text-end text-body">{qty(l.stock, l.unit)}</td>
                      <td className="td">
                        {canClose && (
                          <div className="flex justify-end gap-1.5">
                            <Button size="sm" variant="secondary" onClick={() => sold(l)}>{t('expiry.mark_sold')}</Button>
                            <Button size="sm" variant="ghost" className="text-bad" onClick={() => setThrowing(l)}>{t('expiry.mark_thrown')}</Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </TableBox>
        )}
      </Card>
      {throwing && <ThrowModal lot={throwing} onClose={() => setThrowing(null)} onDone={() => { setThrowing(null); list.reload(); toast(t('expiry.marked_thrown')) }} />}
    </div>
  )
}

/** Throwing a lot away: how much goes out of the stock, as a loss for expiry. */
function ThrowModal({ lot, onClose, onDone }: { lot: any; onClose: () => void; onDone: () => void }) {
  const { t, qty, nm } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [n, setN] = useState(String(Math.max(Math.min(Number(lot.qty_received), Number(lot.stock)), 0)))
  const [clientId] = useState(newId)
  const sending = useRef(false)
  const value = Number(n.replace(',', '.'))
  const ready = Number.isFinite(value) && value > 0
  const save = () => {
    if (sending.current || !ready) return
    sending.current = true
    run(async () => {
      await rpc('close_lot', { p_org: s.org, p_lot: lot.id, p_how: 'thrown', p_qty: value, p_client: clientId })
      onDone()
    }).finally(() => { sending.current = false })
  }
  return (
    <Modal title={t('expiry.throw_title', { name: nm(lot) })} sub={t('expiry.throw_sub')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button variant="danger" busy={busy} disabled={!ready} onClick={save}>{t('expiry.mark_thrown')}</Button>
      </>}>
      <Field label={t('expiry.thrown_qty')} hint={t('expiry.in_stock_now', { qty: qty(lot.stock, lot.unit) })}>
        <input className="input num text-[18px] font-extrabold" dir="ltr" inputMode="decimal" autoFocus aria-label={t('expiry.thrown_qty')} value={n}
          onFocus={(e) => e.target.select()} onChange={(e) => setN(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save() }} />
      </Field>
    </Modal>
  )
}
