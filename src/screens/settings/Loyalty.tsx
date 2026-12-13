// Réglages › Fidélité (the owner only, off until switched on): points on the customer cards.
// THE RULE, kept simple and fair: a card earns 1 point for every "DH par point" paid at the counter on détail lines
// (cash, card, cheque, transfer); what goes on credit earns nothing (a credit is not money in), demi-gros
// and gros lines earn nothing (their price is already low). A point is worth "valeur d'un point" off a later ticket,
// from a minimum number of points. A return or a void takes back the points earned and gives back the points used.
import { useEffect, useState } from 'react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Button, Card, Field, Note, Refused, Spinner, Toggle, useAction, useLoad } from '../../ui/kit'

export default function LoyaltySettings() {
  const { t, money } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const st = useLoad(() => rpc<any>('loyalty_settings', { p_org: s.org }), [s.org])
  const [on, setOn] = useState(false)
  const [dh, setDh] = useState('10')
  const [value, setValue] = useState('0.1')
  const [min, setMin] = useState('50')
  useEffect(() => {
    if (!st.data) return
    setOn(!!st.data.enabled); setDh(String(st.data.dh_per_point)); setValue(String(Number(st.data.point_value))); setMin(String(st.data.min_use))
  }, [st.data])
  if (st.error) return <Refused error={st.error} />
  if (!st.data) return <Spinner />
  const n = (x: string) => Number(x.replace(',', '.'))
  const ok = n(dh) > 0 && n(value) > 0 && /^\d+$/.test(min.trim())
  const save = () => void run(async () => {
    await rpc('set_loyalty', { p_org: s.org, p_settings: { enabled: on, dh_per_point: n(dh), point_value: n(value), min_use: Number(min) } })
    st.reload()
  }, t('common.saved'))
  // An example a shopkeeper can check in their head: 100 DH paid in cash.
  const earned = ok ? Math.floor(100 / n(dh)) : 0
  return (
    <Card className="max-w-2xl p-5">
      <div data-testid="loyalty-settings" className="space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[16px] font-extrabold text-ink">{t('promo.loyalty_title')}</div>
            <div className="mt-1 text-[13.5px] text-body">{t('promo.loyalty_sub')}</div>
          </div>
          <Toggle on={on} onChange={setOn} label={t('promo.loyalty_on')} />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('promo.loyalty_dh')}><input className="input num" dir="ltr" inputMode="decimal" value={dh} onChange={(e) => setDh(e.target.value)} /></Field>
          <Field label={t('promo.loyalty_value')}><input className="input num" dir="ltr" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></Field>
          <Field label={t('promo.loyalty_min')}><input className="input num" dir="ltr" inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value)} /></Field>
        </div>
        <div className="rounded-btn bg-panel px-3 py-2.5 text-[13px] text-body">
          <p className="font-bold text-ink">{t('promo.loyalty_rule_title')}</p>
          <p className="mt-1">{t('promo.loyalty_rule')}</p>
          {ok && <p data-testid="loyalty-example" className="mt-1 font-bold text-brand">{t('promo.loyalty_example', { n: earned, value: money(Math.round(earned * n(value) * 100) / 100) })}</p>}
        </div>
        {st.data.cards > 0 && <Note tone="brand">{t('promo.loyalty_out', { n: st.data.cards, points: st.data.points_out })}</Note>}
        <div className="flex justify-end"><Button busy={busy} disabled={!ok} onClick={save}>{t('common.save')}</Button></div>
      </div>
    </Card>
  )
}
