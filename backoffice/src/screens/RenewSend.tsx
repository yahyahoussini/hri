// Renews a subscription for the periods already paid (or only signs a new code from the contract),
// then shows the message with the activation link and the code, ready for WhatsApp, e-mail or copy.
import { useState } from 'react'
import { KeyRound } from 'lucide-react'
import { useI18n } from '../../../src/lib/i18n'
import { Button, Field, Modal, Note, Refused, useAction, useLoad } from '../../../src/ui/kit'
import { signFor } from '../lib/codes'
import { codeMessage } from '../lib/compose'
import { useBo, type Row } from '../ui/bits'
import { SendButtons, useCompose, type How } from '../ui/Messages'
import { KeyPassField, termsIn, useSigningKey } from './Licences'

/** How many whole periods the client's credit pays for (at least one, at most 60). */
export const periodsOf = (c: Row) => Math.max(1, Math.min(60, Math.floor(Number(c.credit ?? 0) / Math.max(Number(c.price ?? 0), 0.01))))

/** Renews what is already paid (or only signs a new code), then shows the message with the code. */
export function RenewSend({ client: c, renew, onClose, onDone }: { client: Row; renew: boolean; onClose: () => void; onDone: () => void }) {
  const { t, money, date } = useI18n()
  const s = useBo()
  const act = useAction()
  const k = useSigningKey()
  const ctx = useCompose()
  const [periods, setPeriods] = useState(() => periodsOf(c))
  const preview = useLoad(() => (renew ? s.api<Row>('bo_renew_preview', { p_client: c.id, p_periods: periods }) : Promise.resolve(null)), [periods])
  const [made, setMade] = useState<Row | null>(null)
  const go = () => act.run(async () => {
    const jwk = await k.get()
    if (renew) await s.api('bo_renew', { p_client: c.id, p_periods: periods })
    setMade(await signFor(s.api, c.id, c.licence_device ?? null, jwk))
    onDone()
  })
  const prepared = made ? codeMessage(ctx, c, made, termsIn(made), renew) : null
  const sent = (how: How) => { if (made) void s.api('bo_licence_sent', { p_id: made.id, p_how: how }).then(onDone, () => undefined) }
  return (
    <Modal wide title={made ? t('bo.code.ready', { id: made.id }) : t(renew ? 'bo.due.renew_title' : 'bo.due.make_title', { shop: c.shop_name })} onClose={onClose}
      footer={made ? <Button onClick={onClose}>{t('bo.common.close')}</Button> : (
        <>
          <Button variant="ghost" onClick={onClose}>{t('bo.common.cancel')}</Button>
          <Button busy={act.busy} icon={<KeyRound className="h-4 w-4" />} disabled={!k.info.data || (k.needPass && k.pass.length === 0)} onClick={go}>
            {t(renew ? 'bo.due.renew_send' : 'bo.due.make_send')}
          </Button>
        </>
      )}>
      {!prepared ? (
        <div className="space-y-3">
          {renew && (
            <>
              <Field label={t('bo.due.periods')}>
                <input className="input w-28" type="number" name="periods" min={1} max={60} value={periods}
                  onChange={(e) => setPeriods(Math.max(1, Math.min(60, Number(e.target.value) || 1)))} />
              </Field>
              {preview.data && (
                <p className="rounded-btn bg-panel p-2.5 text-[13.5px] font-semibold text-ink" data-testid="renew-what">
                  {t('bo.due.renew_what', { amount: money(Number(c.price) * periods), date: date(preview.data.until) })}
                </p>
              )}
              {preview.error ? <Refused error={preview.error} /> : null}
            </>
          )}
          <KeyPassField k={k} />
        </div>
      ) : (
        <div className="space-y-3">
          {!prepared.link && <Note tone="warn">{t('bo.setup.shop_url_missing')}</Note>}
          <p className="whitespace-pre-wrap break-words rounded-btn bg-panel p-3 text-[13px] text-ink" dir={prepared.lang === 'ar' ? 'rtl' : 'ltr'} data-testid="code-message">{prepared.text}</p>
          <SendButtons text={prepared.text} phone={prepared.phone} email={prepared.email} subject={prepared.subject} onSent={sent} />
          <Note tone="brand">{t('bo.msg.you_send')}</Note>
        </div>
      )}
    </Modal>
  )
}
