// Safety: the signing key, the shop program's settings file, the seller's details and settings,
// the back office's own sealed copy (export and restore), and the made-up examples.
import { useState } from 'react'
import { Download, KeyRound, Upload } from 'lucide-react'
import { useI18n } from '../../../src/lib/i18n'
import { Badge, Button, Card, Field, Modal, Note, PageHead, Refused, Spinner, useAction, useLoad } from '../../../src/ui/kit'
import { MIN_PASSPHRASE } from '../lib/pass'
import { download, readFileText } from '../lib/share'
import { KEY_FILE_NAME, keyFileText } from '../lib/signing'
import { boToday, exportAll, readExportLabel, restoreAll } from '../lib/store'
import { ConfirmBox, Line, PassInput, SectionTitle, useBo, type Row } from '../ui/bits'
import { ConfigFile, KeySetup } from '../ui/KeySetup'
import { ExamplesButton } from './Today'

export function ExportBox({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { t } = useI18n()
  const s = useBo()
  const act = useAction()
  const [p1, setP1] = useState('')
  const [p2, setP2] = useState('')
  const go = () => act.run(async () => {
    const text = await exportAll(p1)
    download(`hri-backoffice-${boToday()}.hribo`, text, 'application/json')
    await s.api('bo_export_done')
    onDone()
  }, t('bo.safety.exported'))
  return (
    <Modal title={t('bo.safety.export')} onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>{t('bo.common.cancel')}</Button>
        <Button busy={act.busy} disabled={p1.length < MIN_PASSPHRASE || p1 !== p2} icon={<Download className="h-4 w-4" />} onClick={go}>{t('bo.safety.export_go')}</Button>
      </>
    }>
      <div className="space-y-3">
        <p className="text-[13.5px] text-body">{t('bo.safety.export_explain')}</p>
        <Field label={t('bo.safety.file_pass')} hint={t('bo.first.pass_hint', { n: MIN_PASSPHRASE })}><PassInput value={p1} onChange={setP1} autoFocus /></Field>
        <Field label={t('bo.first.pass_again')} hint={p2 && p1 !== p2 ? t('bo.first.pass_differ') : undefined}><PassInput value={p2} onChange={setP2} /></Field>
      </div>
    </Modal>
  )
}

function RestoreBox({ onClose }: { onClose: () => void }) {
  const { t, date } = useI18n()
  const s = useBo()
  const act = useAction()
  const [file, setFile] = useState<{ text: string; made_at: string } | null>(null)
  const [pass, setPass] = useState('')
  const [sure, setSure] = useState(false)
  const go = () => act.run(async () => {
    await restoreAll(file!.text, pass)
    s.lock()
  }, t('bo.safety.restored'))
  return (
    <Modal title={t('bo.safety.restore')} onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>{t('bo.common.cancel')}</Button>
        <Button variant="danger" busy={act.busy} disabled={!file || !pass || !sure} icon={<Upload className="h-4 w-4" />} onClick={go}>{t('bo.safety.restore_go')}</Button>
      </>
    }>
      <div className="space-y-3">
        <Note tone="bad">{t('bo.safety.restore_warning')}</Note>
        <Field label={t('bo.safety.restore_file')}>
          <input type="file" accept=".hribo,application/json" aria-label={t('bo.safety.restore_file')} className="block text-[13px]" onChange={async (e) => {
            const f = e.target.files?.[0]
            if (!f) return
            const text = await readFileText(f)
            await act.run(async () => setFile({ text, made_at: readExportLabel(text).made_at }))
          }} />
        </Field>
        {file && <div className="text-[13px] text-body">{t('bo.safety.copy_of', { date: date(file.made_at, true) })}</div>}
        <Field label={t('bo.safety.file_pass')}><PassInput value={pass} onChange={setPass} /></Field>
        <label className="flex items-start gap-2 text-[13.5px] text-ink"><input type="checkbox" className="mt-1" checked={sure} onChange={(e) => setSure(e.target.checked)} />{t('bo.safety.restore_sure')}</label>
      </div>
    </Modal>
  )
}

function SettingsForm({ data, onSaved }: { data: Row; onSaved: () => void }) {
  const { t } = useI18n()
  const s = useBo()
  const act = useAction()
  const [f, setF] = useState<Record<string, string>>({
    seller_name: data.seller_name ?? '', seller_phone: data.seller_phone ?? '', seller_whatsapp: data.seller_whatsapp ?? '', seller_email: data.seller_email ?? '',
    trial_days: String(data.trial_days), auto_lock_minutes: String(data.auto_lock_minutes), keep_backups: String(data.keep_backups),
  })
  const field = (k: string, type = 'text') => (
    <Field key={k} label={t(`bo.settings.${k}`)}>
      <input className="input" type={type} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
    </Field>
  )
  const save = () => act.run(async () => {
    await s.api('bo_settings_save', { p_settings: { ...f, trial_days: Number(f.trial_days), auto_lock_minutes: Number(f.auto_lock_minutes), keep_backups: Number(f.keep_backups) } })
    await s.refresh()
    onSaved()
  }, t('bo.common.saved'))
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {field('seller_name')}{field('seller_phone', 'tel')}{field('seller_whatsapp', 'tel')}{field('seller_email', 'email')}
        {field('trial_days', 'number')}{field('auto_lock_minutes', 'number')}{field('keep_backups', 'number')}
      </div>
      <Button busy={act.busy} onClick={save}>{t('bo.common.save')}</Button>
    </div>
  )
}

export function Safety() {
  const { t, date } = useI18n()
  const s = useBo()
  const act = useAction()
  const q = useLoad(() => s.api<Row>('bo_settings'), [])
  const [box, setBox] = useState<null | 'key' | 'export' | 'restore' | 'demo_off'>(null)
  const d = q.data
  if (q.error) return <Refused error={q.error} />
  if (!d) return <Spinner />
  const reload = () => { q.reload(); void s.refresh() }
  const copy = () => act.run(async () => {
    const k = await s.api<Row>('bo_key_get')
    download(KEY_FILE_NAME, keyFileText(k.public_key, k.sealed), 'application/json')
  })

  return (
    <div>
      <PageHead kicker={t('bo.nav.safety')} title={t('bo.safety.title')} sub={t('bo.safety.sub')} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <SectionTitle right={d.key && (d.key.is_demo ? <Badge tone="warn">{t('bo.safety.demo_key')}</Badge> : <Badge tone="ok">{t('bo.safety.own_key')}</Badge>)}>{t('bo.safety.key')}</SectionTitle>
          {d.key ? (
            <>
              <Line label={t('bo.safety.public_key')}><span className="font-mono text-[12px]" dir="ltr">{d.key.public_key.slice(0, 18)}…</span></Line>
              <Line label={t('bo.safety.key_since')}>{date(d.key.created_at)}</Line>
              {d.old_keys.length > 0 && <Line label={t('bo.safety.old_keys')}>{d.old_keys.length}</Line>}
              <div className="mt-3 flex flex-wrap gap-2">
                {!d.key.is_demo && <Button variant="secondary" busy={act.busy} icon={<Download className="h-4 w-4" />} onClick={copy}>{t('bo.key.copy_download')}</Button>}
                <Button variant="ghost" icon={<KeyRound className="h-4 w-4" />} onClick={() => setBox('key')}>{t('bo.safety.key_change')}</Button>
              </div>
              {!d.key.is_demo && <div className="mt-3"><Note tone="bad">{t('bo.key.copy_warning')}</Note></div>}
            </>
          ) : (
            <KeySetup api={s.api} onDone={reload} />
          )}
        </Card>
        <Card className="p-4">
          <SectionTitle>{t('bo.config.title')}</SectionTitle>
          {d.key ? <ConfigFile key={d.key.public_key} api={s.api} /> : <Note tone="brand">{t('bo.frame.no_key')}</Note>}
        </Card>
        <Card className="p-4">
          <SectionTitle>{t('bo.safety.copy')}</SectionTitle>
          <div className="mb-3"><Note tone="warn">{t('bo.safety.one_computer')}</Note></div>
          <p className="text-[13.5px] text-body">{d.last_export_at ? t('bo.safety.last_export', { date: date(d.last_export_at, true) }) : t('bo.frame.export_never')}</p>
          {s.me.export_due && <div className="mt-2"><Note tone="warn">{t('bo.safety.export_due')}</Note></div>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button icon={<Download className="h-4 w-4" />} onClick={() => setBox('export')}>{t('bo.safety.export')}</Button>
            <Button variant="ghost" icon={<Upload className="h-4 w-4" />} onClick={() => setBox('restore')}>{t('bo.safety.restore')}</Button>
          </div>
        </Card>
        <Card className="p-4">
          <SectionTitle>{t('bo.demo.title')}</SectionTitle>
          <p className="mb-3 text-[13.5px] text-body">{t('bo.demo.explain')}</p>
          {d.demo_loaded
            ? <Button variant="secondary" onClick={() => setBox('demo_off')}>{t('bo.demo.remove')}</Button>
            : <ExamplesButton onDone={reload} />}
        </Card>
        <Card className="p-4 lg:col-span-2">
          <SectionTitle>{t('bo.settings.title')}</SectionTitle>
          <SettingsForm data={d} onSaved={q.reload} />
        </Card>
      </div>
      {box === 'key' && (
        <Modal wide title={t('bo.safety.key_change')} onClose={() => setBox(null)}>
          <KeySetup api={s.api} replacing onDone={() => { setBox(null); reload() }} />
        </Modal>
      )}
      {box === 'export' && <ExportBox onClose={() => setBox(null)} onDone={() => { setBox(null); reload() }} />}
      {box === 'restore' && <RestoreBox onClose={() => setBox(null)} />}
      {box === 'demo_off' && <ConfirmBox danger title={t('bo.demo.remove')} text={t('bo.demo.remove_text')} okLabel={t('bo.demo.remove')} onClose={() => setBox(null)}
        onOk={async () => { await s.api('bo_demo_remove'); reload() }} />}
    </div>
  )
}
