// First start: the owner's account, then the signing key, then the settings file for the shop program.
import { useState } from 'react'
import { useI18n } from '../../../src/lib/i18n'
import { Button, Card, Field, Note, useAction } from '../../../src/ui/kit'
import { MIN_PASSPHRASE, newSecret } from '../lib/pass'
import { call, isRemote } from '../lib/store'
import { PassInput } from '../ui/bits'
import { LangSwitch, Wordmark } from '../ui/Frame'
import { ConfigFile, KeySetup } from '../ui/KeySetup'
import { ShopUrlForm } from './Setup'

export function FirstStart({ onDone }: { onDone: (id: string, email: string) => Promise<void> }) {
  const { t } = useI18n()
  const act = useAction()
  const [step, setStep] = useState<'account' | 'key' | 'config'>('account')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [p1, setP1] = useState('')
  const [p2, setP2] = useState('')
  const [id, setId] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const remote = isRemote()

  const api = <T,>(fn: string, args: Record<string, unknown> = {}) => call<T>(fn, { p_actor: id, ...args })
  const ok = name.trim().length >= 2 && /.@./.test(email) && p1.length >= MIN_PASSPHRASE && p1 === p2 && (!remote || code.trim().length >= 8)

  const create = () => act.run(async () => {
    const secret = await newSecret(p1)
    const r = await call<{ id: string }>('bo_setup_owner', { p_name: name, p_email: email, p_salt: secret.salt, p_iterations: secret.iterations, p_hash: secret.hash,
      ...(remote ? { p_setup_code: code.trim() } : {}) })
    setId(r.id)
    setStep('key')
  })

  const steps = ['account', 'key', 'config'] as const
  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <div className="mb-6 flex items-center justify-between gap-3"><Wordmark /><LangSwitch /></div>
      <ol className="mb-4 flex gap-2 text-[12.5px] font-bold">
        {steps.map((s, i) => (
          <li key={s} className={s === step ? 'text-brand' : 'text-mute'}>{i + 1}. {t(`bo.first.step_${s}`)}</li>
        ))}
      </ol>
      <Card className="p-5">
        {step === 'account' && (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (ok) void create() }}>
            <h1 className="text-[22px] font-extrabold text-ink">{t('bo.first.title')}</h1>
            <p className="text-[14px] text-body">{t('bo.first.sub')}</p>
            {remote && (
              <Field label={t('bo.first.setup_code')} hint={t('bo.first.setup_code_hint')}>
                <PassInput name="setup-code" value={code} onChange={setCode} />
              </Field>
            )}
            <Field label={t('bo.first.name')}><input className="input" name="name" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
            <Field label={t('bo.first.email')} hint={t('bo.first.email_hint')}>
              <input className="input" name="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label={t('bo.first.pass')} hint={p1.length > 0 && p1.length < MIN_PASSPHRASE ? t('bo.first.pass_short', { n: MIN_PASSPHRASE }) : t('bo.first.pass_hint', { n: MIN_PASSPHRASE })}>
              <PassInput name="pass" value={p1} onChange={setP1} />
            </Field>
            <Field label={t('bo.first.pass_again')} hint={p2.length > 0 && p1 !== p2 ? t('bo.first.pass_differ') : undefined}>
              <PassInput name="pass-2" value={p2} onChange={setP2} />
            </Field>
            <Button type="submit" busy={act.busy} disabled={!ok} arrow>{t('bo.first.create')}</Button>
          </form>
        )}
        {step === 'key' && id && (
          <div className="space-y-3">
            <h1 className="text-[22px] font-extrabold text-ink">{t('bo.first.key_title')}</h1>
            <p className="text-[14px] text-body">{t('bo.first.key_sub')}</p>
            <KeySetup api={api} onDone={() => setStep('config')} />
          </div>
        )}
        {step === 'config' && id && (
          <div className="space-y-4">
            <h1 className="text-[22px] font-extrabold text-ink">{t('bo.first.config_title')}</h1>
            <ShopUrlForm api={api} value={null} onSaved={() => undefined} />
            <ConfigFile api={api} />
            <Note tone="brand">{t('bo.first.config_later')}</Note>
            <Button arrow busy={act.busy} onClick={() => act.run(() => onDone(id, email.trim().toLowerCase()))}>{t('bo.first.enter')}</Button>
          </div>
        )}
      </Card>
    </div>
  )
}
