// Réglages › Licence › Liaison avec le vendeur. Shown only when the settings file names the seller's server.
// Where the link stands, what the seller receives through it (said in plain words, so the owner knows),
// the payment waiting or the button to start one, and the two things only the owner can do here: type the
// reference the seller gave, and ask for the link again after the seller cut it.
import { useState } from 'react'
import { Cable, CreditCard, RefreshCw } from 'lucide-react'
import { useI18n } from '../../lib/i18n'
import { useRuntime } from '../../lib/local/runtime'
import type { LinkState } from '../../lib/local/serverLink'
import type { LocalShop } from '../../lib/local/shop'
import { useSession } from '../../lib/session'
import { Badge, Button, Card, Field, Note, useAction } from '../../ui/kit'

const TONE: Record<LinkState, 'ok' | 'warn' | 'bad' | 'brand' | 'neutral'> = { linked: 'ok', waiting: 'brand', refused: 'bad', no_ref: 'warn', new: 'neutral' }

export function SellerLink({ shop }: { shop: LocalShop }) {
  const { t, date, money } = useI18n()
  const s = useSession()
  useRuntime()
  const { busy, run } = useAction()
  const [ref, setRef] = useState('')
  const link = shop.link
  if (!link) return null
  const f = link.facts
  const owner = s.can('org.manage')
  const linked = f.state === 'linked'
  const paid = linked && f.contract && (f.contract.kind === 'monthly' || f.contract.kind === 'yearly') ? f.contract : null

  const check = () => run(async () => { await link.visit(); await s.reload() }, t('link.checked'))
  const again = () => run(async () => { await link.askAgain() }, t('link.asked'))
  const saveRef = () => run(async () => { await link.setRef(ref); setRef('') })
  const pay = () => run(async () => { await link.askToPay(1) }, t('link.pay_made'))

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Cable className="h-5 w-5 text-brand" />
        <span className="text-[15px] font-extrabold text-ink">{t('link.title')}</span>
        <Badge tone={TONE[f.state]}>{t(`link.state_${f.state}`)}</Badge>
      </div>
      <p className="mt-2 text-[13.5px] text-body">{t('link.sub')}</p>
      {f.shop_name && linked && <div className="mt-2 text-[14px] font-bold text-ink">{f.shop_name}</div>}
      <p className="mt-1 text-[13px] text-body">{f.last_ok ? t('link.last_ok', { date: date(f.last_ok, true) }) : t('link.never')}</p>

      {f.problem && <div className="mt-3"><Note tone="warn">{t('link.unreachable')}</Note></div>}
      {f.state === 'waiting' && <div className="mt-3"><Note tone="brand">{t('link.waiting_text', { device: shop.device })}</Note></div>}
      {f.state === 'refused' && (
        <div className="mt-3 space-y-3">
          <Note tone="bad">{t('link.refused_text')}</Note>
          {owner && <Button variant="secondary" busy={busy} onClick={again}>{t('link.ask_again')}</Button>}
        </div>
      )}
      {f.state === 'no_ref' && owner && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Field label={t('link.ref_label')} hint={t('link.ref_hint')} className="min-w-[220px] flex-1">
            <input className="input font-mono uppercase" dir="ltr" maxLength={14} spellCheck={false} autoComplete="off" value={ref} onChange={(e) => setRef(e.target.value)} />
          </Field>
          <Button busy={busy} disabled={ref.replace(/[^A-Za-z0-9]/g, '').length < 4} onClick={saveRef}>{t('link.ref_save')}</Button>
        </div>
      )}

      {linked && (
        <div className="mt-4">
          <div className="text-[13px] font-semibold text-ink">{t('link.gets_title')}</div>
          <ul className="mt-1.5 list-disc space-y-1 ps-5 text-[13px] text-body">
            <li>{t('link.gets_basic')}</li>
            <li>{f.watch ? t('link.gets_watch') : t('link.gets_no_watch')}</li>
            {f.reports && <li>{t('link.gets_reports')}</li>}
            {f.reports_wa && <li>{t('link.gets_reports_wa')}</li>}
            {f.backup && <li>{t('link.gets_backup')}</li>}
          </ul>
        </div>
      )}

      {paid && (
        <div className="mt-4 border-t border-line pt-4">
          {paid.paid_until && <div className="text-[13.5px] font-semibold text-ink">{t('link.contract', { kind: t(`local.kind_${paid.kind}`), date: date(paid.paid_until) })}</div>}
          {f.pay ? (
            <div className="mt-3 space-y-3">
              <Note tone="brand">{t('link.pay_asked', { amount: money(f.pay.amount, true), from: f.pay.from ? date(f.pay.from) : '…', until: f.pay.until ? date(f.pay.until) : '…' })}</Note>
              {f.pay.url ? (
                <div>
                  <a href={f.pay.url} target="_blank" rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-2 rounded-btn bg-brand px-4 py-2.5 text-[14px] font-bold text-white transition hover:bg-brand-dark active:translate-y-px">
                    <CreditCard className="h-4 w-4" />{t('link.pay_online')}
                  </a>
                  <p className="mt-1.5 text-[12.5px] text-body">{t('link.pay_online_hint')}</p>
                </div>
              ) : <p className="text-[13px] text-body">{t('link.pay_offline')}</p>}
            </div>
          ) : paid.can_pay && owner ? (
            <div className="mt-3"><Button variant="secondary" busy={busy} icon={<CreditCard className="h-4 w-4" />} onClick={pay}>{t('link.pay_start')}</Button></div>
          ) : null}
        </div>
      )}

      <div className="mt-4">
        <Button variant="ghost" size="sm" busy={busy} icon={<RefreshCw className="h-4 w-4" />} onClick={check}>{t('link.check_now')}</Button>
      </div>
    </Card>
  )
}
