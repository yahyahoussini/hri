// The loyalty points on a customer's card: the total, what it is worth, and its history (earned on a ticket, used,
// taken back by a return or a void, put on by the owner). Shown only when the shop gives points or the card holds some.
import { useState } from 'react'
import { Star } from 'lucide-react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Button, Field, cx, useAction, useLoad } from '../../ui/kit'

export function CustomerPoints({ customerId }: { customerId: string }) {
  const { t, money, date } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const st = useLoad(() => rpc<any>('customer_points', { p_org: s.org, p_customer: customerId, p_limit: 30 }).catch(() => null), [s.org, customerId])
  const [adjust, setAdjust] = useState(false)
  const [pts, setPts] = useState('')
  const [note, setNote] = useState('')
  const d = st.data
  if (!d || (!d.enabled && d.points === 0 && d.history.length === 0)) return null
  const owner = s.m.role === 'owner'
  const save = () => void run(async () => {
    await rpc('adjust_points', { p_org: s.org, p_customer: customerId, p_points: Number(pts), p_note: note.trim() })
    setAdjust(false); setPts(''); setNote(''); st.reload()
  }, t('common.saved'))
  return (
    <div data-testid="customer-points">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wider text-mute"><Star className="h-3.5 w-3.5 text-brand" />{t('promo.points_title')}</h3>
        {owner && !adjust && <Button size="sm" variant="ghost" onClick={() => setAdjust(true)}>{t('promo.points_adjust')}</Button>}
      </div>
      <div className="text-[15px] font-extrabold text-ink" data-testid="customer-points-total">{t('promo.points_have', { n: d.points, value: money(d.value) })}</div>
      {adjust && (
        <div className="mt-2 grid gap-2 rounded-btn border border-line p-3 sm:grid-cols-[120px_1fr_auto] sm:items-end">
          <Field label={t('promo.points_adjust_n')}><input className="input num" dir="ltr" inputMode="numeric" value={pts} onChange={(e) => setPts(e.target.value)} placeholder="+50 / -20" /></Field>
          <Field label={t('promo.points_adjust_note')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setAdjust(false)}>{t('common.cancel')}</Button>
            <Button size="sm" busy={busy} disabled={!/^[+-]?\d+$/.test(pts.trim()) || Number(pts) === 0 || note.trim().length < 3} onClick={save}>{t('common.save')}</Button>
          </div>
        </div>
      )}
      {d.history.length > 0 && (
        <ul className="mt-2 divide-y divide-line rounded-btn border border-line text-[13px]">
          {d.history.map((h: any) => (
            <li key={h.id} className="flex items-center gap-2 px-3 py-1.5">
              <span className="w-24 shrink-0 text-body">{date(h.created_at)}</span>
              <span className="min-w-0 flex-1 truncate text-ink">{t(`promo.points_kind_${h.kind}`)}{h.ticket ? <> · <span className="num" dir="ltr">{h.ticket}</span></> : null}{h.note ? ` · ${h.note}` : ''}</span>
              <span className={cx('num w-14 text-end font-bold', h.points > 0 ? 'text-ok' : 'text-bad')} dir="ltr">{h.points > 0 ? '+' : ''}{h.points}</span>
              <span className="num w-14 text-end text-body" dir="ltr">{h.balance_after}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
