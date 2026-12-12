// The signing key: made here, imported from a sealed copy, or (chosen on purpose) the public demonstration key.
// And the settings file the shop program needs to trust that key.
import { useState } from 'react'
import { Copy, KeyRound, FileUp, FlaskConical, Download } from 'lucide-react'
import { HriError } from '../../../src/lib/api'
import { useI18n } from '../../../src/lib/i18n'
import { DEMO_PUBLIC_KEY } from '../../../src/lib/licenceDemoKey'
import { Button, cx, Field, Note, Refused, Spinner, useAction, useLoad, useToast } from '../../../src/ui/kit'
import { MIN_PASSPHRASE } from '../lib/pass'
import { copyText, download, readFileText } from '../lib/share'
import { KEY_FILE_NAME, keyFileText, keysMetaLine, makeKey, readKeyFile, shopConfigText } from '../lib/signing'
import { isRemote, serverFacts } from '../lib/store'
import type { Sealed } from '../../../src/lib/strongbox'
import { PassInput } from './bits'

type Api = <T = any>(fn: string, args?: Record<string, unknown>) => Promise<T>

/** Choosing and saving the signing key. `replacing` warns that shops will need the new settings file. */
export function KeySetup({ api, replacing, onDone }: { api: Api; replacing?: boolean; onDone: () => void }) {
  const { t } = useI18n()
  const act = useAction()
  const [way, setWay] = useState<'make' | 'import' | 'demo'>('make')
  const [p1, setP1] = useState('')
  const [p2, setP2] = useState('')
  const [made, setMade] = useState<{ publicKey: string; sealed: Sealed } | null>(null)
  const [saved, setSaved] = useState(false)
  const [kept, setKept] = useState(false)
  const [fileText, setFileText] = useState<string | null>(null)
  const [fileName, setFileName] = useState('')
  const [understood, setUnderstood] = useState(false)

  const shortPass = p1.length > 0 && p1.length < MIN_PASSPHRASE
  const differ = p2.length > 0 && p1 !== p2

  const make = () => act.run(async () => {
    const k = await makeKey(p1)
    await api('bo_key_save', { p_public_key: k.publicKey, p_sealed: k.sealed, p_is_demo: false })
    setMade(k)
  })
  const saveCopy = () => {
    if (!made) return
    download(KEY_FILE_NAME, keyFileText(made.publicKey, made.sealed), 'application/json')
    setSaved(true)
  }
  const importIt = () => act.run(async () => {
    const k = await readKeyFile(fileText ?? '', p1)
    await api('bo_key_save', { p_public_key: k.publicKey, p_sealed: k.sealed, p_is_demo: false })
    onDone()
  }, t('bo.key.imported'))
  const demo = () => act.run(async () => {
    await api('bo_key_save', { p_public_key: DEMO_PUBLIC_KEY, p_sealed: null, p_is_demo: true })
    onDone()
  })

  if (made) {
    return (
      <div className="space-y-4">
        <Note tone="ok">{t('bo.key.made')}</Note>
        <Note tone="bad"><b>{t('bo.key.copy_warning_title')}</b> {t('bo.key.copy_warning')}</Note>
        <Button variant="secondary" icon={<Download className="h-4 w-4" />} onClick={saveCopy}>{t('bo.key.copy_download')}</Button>
        <label className="flex items-start gap-2 text-[14px] text-ink">
          <input type="checkbox" className="mt-1" checked={kept} disabled={!saved} onChange={(e) => setKept(e.target.checked)} />
          <span>{t('bo.key.copy_kept')}</span>
        </label>
        <Button disabled={!kept} arrow onClick={onDone}>{t('bo.common.continue')}</Button>
      </div>
    )
  }

  const ways: Array<{ id: typeof way; icon: typeof KeyRound; title: string; sub: string }> = [
    { id: 'make', icon: KeyRound, title: t('bo.key.way_make'), sub: t('bo.key.way_make_sub') },
    { id: 'import', icon: FileUp, title: t('bo.key.way_import'), sub: t('bo.key.way_import_sub') },
    { id: 'demo', icon: FlaskConical, title: t('bo.key.way_demo'), sub: t('bo.key.way_demo_sub') },
  ]
  return (
    <div className="space-y-4">
      {replacing && <Note tone="bad">{t('bo.key.replace_warning')}</Note>}
      <div className="grid gap-2 sm:grid-cols-3">
        {ways.map((w) => (
          <button key={w.id} type="button" onClick={() => { setWay(w.id); setP1(''); setP2('') }} aria-pressed={way === w.id}
            className={cx('rounded-card border-2 p-3 text-start transition', way === w.id ? 'border-brand bg-brand-tint' : 'border-line bg-white hover:border-brand-lav')}>
            <w.icon className="mb-1.5 h-5 w-5 text-brand" />
            <div className="text-[14px] font-extrabold text-ink">{w.title}</div>
            <div className="mt-0.5 text-[12.5px] text-body">{w.sub}</div>
          </button>
        ))}
      </div>

      {way === 'make' && (
        <div className="space-y-3">
          <p className="text-[13.5px] text-body">{t('bo.key.make_explain', { n: MIN_PASSPHRASE })}</p>
          <Field label={t('bo.key.sign_pass')} hint={shortPass ? t('bo.first.pass_short', { n: MIN_PASSPHRASE }) : undefined}>
            <PassInput name="sign-pass" value={p1} onChange={setP1} />
          </Field>
          <Field label={t('bo.key.sign_pass_again')} hint={differ ? t('bo.first.pass_differ') : undefined}>
            <PassInput name="sign-pass-2" value={p2} onChange={setP2} />
          </Field>
          <Button busy={act.busy} disabled={p1.length < MIN_PASSPHRASE || p1 !== p2} onClick={make}>{t('bo.key.make_button')}</Button>
        </div>
      )}

      {way === 'import' && (
        <div className="space-y-3">
          <Field label={t('bo.key.file')}>
            <input type="file" accept=".json,application/json" className="block text-[13px]" aria-label={t('bo.key.file')}
              onChange={async (e) => {
                const f = e.target.files?.[0]
                if (!f) return
                setFileName(f.name)
                setFileText(await readFileText(f))
              }} />
          </Field>
          {fileName && <div className="text-[12.5px] text-mute">{fileName}</div>}
          <Field label={t('bo.key.sign_pass')}><PassInput name="sign-pass" value={p1} onChange={setP1} /></Field>
          <Button busy={act.busy} disabled={!fileText || p1.length === 0} onClick={importIt}>{t('bo.key.import_button')}</Button>
        </div>
      )}

      {way === 'demo' && (
        <div className="space-y-3">
          <Note tone="bad">{t('bo.key.demo_warning')}</Note>
          <label className="flex items-start gap-2 text-[14px] text-ink">
            <input type="checkbox" className="mt-1" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />
            <span>{t('bo.key.demo_understood')}</span>
          </label>
          <Button variant="secondary" busy={act.busy} disabled={!understood} onClick={demo}>{t('bo.key.demo_button')}</Button>
        </div>
      )}
    </div>
  )
}

/**
 * What the shop program needs to trust this back office's codes: the line for its index.html (read first)
 * and the hri-config.json next to it. Both list the key in use and every earlier key of this back office,
 * so codes signed before a key was replaced keep working.
 */
export function ConfigFile({ api }: { api: Api }) {
  const { t } = useI18n()
  const act = useAction()
  const toast = useToast()
  const q = useLoad(() => api<any>('bo_settings'), [])
  const s = q.data
  const keys: string[] = s?.trusted_keys ?? []
  const line = keysMetaLine(keys)
  const go = () => act.run(async () => {
    if (!s?.key || keys.length === 0) throw new HriError('bo_no_key')
    // Served by the seller's server: the file also tells the shop where that server is.
    const server = isRemote() ? ((await serverFacts())?.public_url || location.origin) : null
    download('hri-config.json', shopConfigText(keys, s.trial_days,
      { name: s.seller_name, phone: s.seller_phone, whatsapp: s.seller_whatsapp, email: s.seller_email }, server), 'application/json')
  })
  if (q.error) return <Refused error={q.error} />
  if (!s) return <Spinner />
  if (!s.key) return <Note tone="brand">{t('bo.frame.no_key')}</Note>
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="text-[14px] font-extrabold text-ink">{t('bo.config.meta_title')}</div>
        <p className="text-[13.5px] text-body">{t('bo.config.meta_where')} {t('bo.config.meta_why')}</p>
        <textarea readOnly dir="ltr" aria-label={t('bo.config.meta_title')} className="input h-20 font-mono text-[12px]" value={line} onFocus={(e) => e.currentTarget.select()} />
        <Button variant="secondary" icon={<Copy className="h-4 w-4" />} onClick={async () => {
          if (await copyText(line)) toast(t('bo.config.meta_copied')); else toast(t('bo.code.copy_failed'), 'bad')
        }}>{t('bo.config.meta_copy')}</Button>
      </div>
      <div className="space-y-2">
        <div className="text-[14px] font-extrabold text-ink">hri-config.json</div>
        <p className="text-[13.5px] text-body">{t('bo.config.explain')}</p>
        <Button variant="secondary" busy={act.busy} icon={<Download className="h-4 w-4" />} onClick={go}>{t('bo.config.download')}</Button>
      </div>
      {keys.length > 1 && <Note tone="brand">{t('bo.config.old_keys', { n: keys.length - 1 })}</Note>}
    </div>
  )
}
