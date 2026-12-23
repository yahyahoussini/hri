// Activation in two clicks: the seller pastes what the shop sent (its whole message, or only the computer's
// code); the client is found by the reference in the HRI-REQ line; his contract is shown; "Sign and send"
// signs the code and shows the message ready for WhatsApp, e-mail or copy, with the activation link and the
// code in plain. The signing passphrase is asked once, then the key stays open while he works.
import { useEffect, useMemo, useState } from 'react'
import { KeyRound } from 'lucide-react'
import { useI18n } from '../../../src/lib/i18n'
import { Button, Field, Modal, Note, Refused, Spinner, useAction } from '../../../src/ui/kit'
import { signFor } from '../lib/codes'
import { codeMessage } from '../lib/compose'
import { parseRequest } from '../lib/links'
import { SectionTitle, StateBadge, useBo, type Row } from '../ui/bits'
import { SendButtons, useCompose } from '../ui/Messages'
import { KeyPassField, licenceWords, termsIn, useSigningKey } from './Licences'

export function ActivateBox({ client, onClose, onDone }: { client?: Row; onClose: () => void; onDone?: () => void }) {
  const { t, date } = useI18n()
  const s = useBo()
  const act = useAction()
  const k = useSigningKey()
  const ctx = useCompose()
  const [text, setText] = useState('')
  const asked = useMemo(() => parseRequest(text), [text])
  const [found, setFound] = useState<Row | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [made, setMade] = useState<Row | null>(null)

  useEffect(() => {
    setFound(null); setError(null)
    if (!asked) return
    let alive = true
    const h = setTimeout(() => {
      s.api<Row>('bo_activation_find', { p_ref: asked.ref, p_code: asked.code, p_client: client?.id ?? null })
        .then((r) => { if (alive) setFound(r) }, (e) => { if (alive) setError(e) })
    }, 150)
    return () => { alive = false; clearTimeout(h) }
  }, [asked?.ref, asked?.code, client?.id])   // eslint-disable-line react-hooks/exhaustive-deps

  const c: Row | null = found?.client ?? null
  // One till: the code is good on this computer only. Several: on any of the shop's computers.
  const device = c && Number(c.tills) === 1 ? found!.code : null
  const sign = () => act.run(async () => {
    if (!found || !c) return
    const jwk = await k.get()
    if (!found.device_known) await s.api('bo_device_save', { p_client: c.id, p_code: found.code, p_name: null, p_id: null })
    setMade(await signFor(s.api, c.id, device, jwk))
    onDone?.()
  })
  const sent = (how: string) => { if (made) void s.api('bo_licence_sent', { p_id: made.id, p_how: how }).then(() => onDone?.(), () => undefined) }
  const prepared = made && c ? codeMessage(ctx, c, made, termsIn(made)) : null

  return (
    <Modal wide title={made ? t('bo.code.ready', { id: made.id }) : t('bo.activate.title')} sub={c?.shop_name ?? client?.shop_name} onClose={onClose} footer={made ? (
      <Button onClick={onClose}>{t('bo.common.close')}</Button>
    ) : (
      <>
        <Button variant="ghost" onClick={onClose}>{t('bo.common.cancel')}</Button>
        <Button busy={act.busy} icon={<KeyRound className="h-4 w-4" />} disabled={!found || !k.info.data || (k.needPass && k.pass.length === 0)} onClick={sign}>{t('bo.activate.sign_send')}</Button>
      </>
    )}>
      {!made ? (
        <div className="space-y-3">
          <Field label={t('bo.activate.paste')} hint={t('bo.activate.paste_hint')}>
            <textarea className="input h-28 font-mono text-[12.5px]" dir="ltr" name="request" value={text} onChange={(e) => setText(e.target.value)} autoFocus />
          </Field>
          {text.trim() && !asked && <Note tone="warn">{t('bo.activate.not_read')}</Note>}
          {error ? <Refused error={error} /> : null}
          {asked && !found && !error && <Spinner />}
          {found && c && (
            <div className="space-y-2 rounded-card border border-line p-3">
              <SectionTitle right={<StateBadge state={c.state} />}>{c.shop_name}</SectionTitle>
              <div className="text-[13px] text-body">{[c.owner_name, c.city, t('bo.activate.ref', { ref: c.ref })].filter(Boolean).join(' · ')}</div>
              <p className="rounded-btn bg-panel p-2.5 text-[13.5px] font-semibold text-ink">{licenceWords(t, date, { ...c, device, until: c.paid_until, grace: c.grace_days })}</p>
              <div className="text-[12.5px] text-body">
                {t('bo.activate.computer', { code: found.code })}{' · '}{found.device_known ? t('bo.activate.known') : t('bo.activate.new_device')}
              </div>
            </div>
          )}
          {found && <KeyPassField k={k} />}
        </div>
      ) : prepared && (
        <div className="space-y-3">
          {made.demo_key && <Note tone="warn">{t('bo.code.demo_signed')}</Note>}
          {!prepared.link && <Note tone="warn">{t('bo.setup.shop_url_missing')}</Note>}
          <p className="whitespace-pre-wrap break-words rounded-btn bg-panel p-3 text-[13px] text-ink" dir={prepared.lang === 'ar' ? 'rtl' : 'ltr'} data-testid="code-message">{prepared.text}</p>
          <textarea readOnly dir="ltr" aria-label={t('bo.code.code')} className="input h-20 font-mono text-[12px]" value={made.code} onFocus={(e) => e.currentTarget.select()} />
          <SendButtons text={prepared.text} phone={prepared.phone} email={prepared.email} subject={prepared.subject} onSent={sent} />
          <Note tone="brand">{t('bo.msg.you_send')}</Note>
        </div>
      )}
    </Modal>
  )
}
