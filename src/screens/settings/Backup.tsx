// Réglages › Sauvegarde. On the shop's own computer the whole shop is one file:
// "back up now" hands it over (sealed with a passphrase if one is given), "restore" puts a
// file back after showing what it holds. With the backup part on, a copy is also written by
// itself into a folder the owner chose (after each till day is closed and at least once a day),
// keeping the last fourteen.
import { useEffect, useState } from 'react'
import { ArchiveRestore, Download, FolderOpen, HardDriveDownload, Image as ImageIcon, ShieldCheck, Upload } from 'lucide-react'
import { HriError } from '../../lib/api'
import { BackupError, readBackupLabel, type BackupLabel } from '../../lib/backupFile'
import { useI18n } from '../../lib/i18n'
import { canPickFolder, folderPermission, pickFolder, readFileText, saveFile, type FolderHandle } from '../../lib/local/files'
import { runtime, useRuntime } from '../../lib/local/runtime'
import { KEEP_BACKUPS, type LocalShop } from '../../lib/local/shop'
import { usePictureBook } from '../../lib/pictures'
import { useSession } from '../../lib/session'
import { Badge, Button, Card, Field, Modal, Note, errorText, useAction, useLoad, useToast } from '../../ui/kit'

const DAY = 86_400_000

/** A backup's problem, or a refusal, as a sentence. */
function useProblemText() {
  const { t, tt } = useI18n()
  return (e: unknown) => (e instanceof BackupError ? t(`local.backup_${e.problem}`) : errorText(e, t, tt))
}

export default function BackupSettings() {
  const { t } = useI18n()
  const s = useSession()
  const rt = useRuntime()
  const shop = s.mode === 'local' ? rt.shop : null
  if (!shop) {
    return <Card className="max-w-2xl p-5"><Note tone="brand">{t(s.mode === 'cloud' ? 'local.backup_cloud' : 'local.backup_demo')}</Note></Card>
  }
  return (
    <div className="grid max-w-5xl gap-4 lg:grid-cols-2">
      <BackupNow shop={shop} />
      <RestoreCard />
      <AutoBackup shop={shop} />
      <SafetyCopies shop={shop} />
    </div>
  )
}

/** The products' pictures on this computer, and which copies carry them. Nothing is shown to a shop without pictures. */
function PicturesLine() {
  const { t, qty } = useI18n()
  const book = usePictureBook()
  const n = book.count
  const use = useLoad(() => book.usage(), [book, n])
  if (!n || !use.data) return null
  const bytes = use.data.bytes
  const size = bytes >= 1_000_000 ? t('pic.mb', { v: qty(Math.round(bytes / 100_000) / 10) }) : t('pic.kb', { v: qty(Math.max(1, Math.round(bytes / 1000))) })
  return (
    <div data-testid="backup-pictures" className="mt-3 flex items-start gap-2 rounded-btn bg-panel/60 px-3 py-2.5 text-[13px] text-body">
      <ImageIcon className="mt-0.5 h-4 w-4 shrink-0 text-brand" aria-hidden />
      <div><span className="font-semibold text-ink">{t('pic.backup_line', { n: use.data.count, size })}</span> {t('pic.backup_where')}</div>
    </div>
  )
}

function BackupNow({ shop }: { shop: LocalShop }) {
  const { t, date } = useI18n()
  const { busy, run } = useAction()
  const [pass, setPass] = useState('')
  const [pass2, setPass2] = useState('')
  const last = shop.summary?.last_backup
  const old = !last || Date.now() - Date.parse(last.at) > 3 * DAY
  const mismatch = pass !== '' && pass2 !== '' && pass !== pass2
  const short = pass !== '' && pass.length < 8
  return (
    <Card className="p-5">
      <div className="flex items-center gap-2 text-[15px] font-extrabold text-ink"><HardDriveDownload className="h-4 w-4 text-brand" />{t('local.backup_now_title')}</div>
      <p className="mt-1 text-[13.5px] text-body">{t('local.backup_now_sub')}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-[13.5px]">
        <span className="font-semibold text-ink">{t('local.backup_last')}</span>
        {last ? <Badge tone={old ? 'warn' : 'ok'}>{date(last.at, true)} · {t(`local.backup_kind_${last.kind}`)}</Badge> : <Badge tone="warn">{t('local.backup_never')}</Badge>}
      </div>
      <PicturesLine />
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label={t('local.passphrase')} hint={t('local.passphrase_hint')}><input className="input" type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} /></Field>
        <Field label={t('local.passphrase_again')}><input className="input" type="password" autoComplete="new-password" value={pass2} disabled={!pass} onChange={(e) => setPass2(e.target.value)} /></Field>
      </div>
      {(mismatch || short) && <div className="mt-3"><Note tone="warn">{t(short ? 'local.passphrase_short' : 'local.passphrase_mismatch')}</Note></div>}
      <Button className="mt-4" icon={<Download className="h-4 w-4" />} busy={busy} disabled={short || (pass !== '' && pass !== pass2)}
        onClick={() => run(async () => {
          await shop.mayManage()
          const b = await shop.makeBackup(pass || undefined)
          const how = await saveFile(b.name, b.text)
          if (how === 'cancelled') throw new HriError('cancelled')
          await shop.backupDone(b.label.made_at, 'manual')
          setPass(''); setPass2('')
        }, t('local.backup_saved'))}>
        {t('local.backup_now')}
      </Button>
    </Card>
  )
}

function RestoreCard() {
  const { t } = useI18n()
  const [file, setFile] = useState<File | null>(null)
  return (
    <Card className="p-5">
      <div className="flex items-center gap-2 text-[15px] font-extrabold text-ink"><ArchiveRestore className="h-4 w-4 text-brand" />{t('local.restore_title')}</div>
      <p className="mt-1 text-[13.5px] text-body">{t('local.restore_sub')}</p>
      <label className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-btn border-2 border-ink px-4 py-2.5 text-[14px] font-bold text-ink hover:bg-panel">
        <Upload className="h-4 w-4" />{t('local.choose_file')}
        <input type="file" className="sr-only" aria-label={t('local.restore_title')} accept=".hribak,application/octet-stream,application/json"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setFile(f) }} />
      </label>
      {file && <RestoreDialog file={file} onClose={() => setFile(null)} onDone={() => setFile(null)} />}
    </Card>
  )
}

/**
 * Shows what a backup file holds, asks its passphrase when it is sealed and the shop's name as
 * confirmation, then replaces everything on this computer by it. Everybody is signed out afterwards.
 */
export function RestoreDialog({ file, onClose, onDone }: { file: File; onClose: () => void; onDone: () => void }) {
  const { t, date } = useI18n()
  const toast = useToast()
  const problemText = useProblemText()
  const shop = runtime.shop!
  const [text, setText] = useState<string | null>(null)
  const [label, setLabel] = useState<BackupLabel | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [pass, setPass] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let alive = true
    readFileText(file).then((x) => {
      if (!alive) return
      try { setLabel(readBackupLabel(x)); setText(x) } catch (e) { setProblem(problemText(e)) }
    }, (e) => { if (alive) setProblem(problemText(e)) })
    return () => { alive = false }
  }, [file]) // eslint-disable-line react-hooks/exhaustive-deps
  // The shop's name typed as a confirmation: accents, curly apostrophes, doubled spaces and capitals do not count.
  const same = (a: string, b: string) => sameName(a) === sameName(b)
  const ready = !!label && !!text && same(confirm, label.shop.name) && (!label.sealed || pass !== '')
  const other = !!label && !!shop.org && label.shop.org_id !== shop.org && shop.hasData
  const go = async () => {
    if (!ready || busy) return
    setBusy(true); setProblem(null)
    try {
      await shop.restore(text!, { passphrase: pass || undefined, replaceOtherShop: true })
      toast(t('local.restore_done'))
      // What became of the products' pictures: said only when the file had some.
      const pics = shop.restoredPictures
      if (pics?.state === 'back') toast(t('pic.restore_back', { n: pics.n }))
      else if (pics?.state === 'unreadable') toast(t('pic.restore_unreadable'), 'bad')
      onDone()
    } catch (e) {
      setProblem(problemText(e))
    } finally { setBusy(false) }
  }
  const counts = label?.counts ?? {}
  return (
    <Modal title={t('local.restore_title')} sub={file.name} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button variant="danger" busy={busy} disabled={!ready} onClick={() => void go()}>{t('local.restore_go')}</Button>
      </>}>
      <div className="space-y-4">
        {label && (
          <div className="rounded-btn border border-line p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[16px] font-extrabold text-ink">{label.shop.name}</span>
              {label.shop.city && <span className="text-[13px] text-body">{label.shop.city}</span>}
              {label.sealed && <Badge tone="brand"><ShieldCheck className="h-3 w-3" />{t('local.sealed')}</Badge>}
            </div>
            <div className="mt-1 text-[13px] text-body">{t('local.restore_made', { date: date(label.made_at, true) })}</div>
            <div className="mt-2 flex flex-wrap gap-2 text-[12.5px]">
              <Badge>{t('local.count_sales', { n: counts.sales ?? 0 })}</Badge>
              <Badge>{t('local.count_products', { n: counts.products ?? 0 })}</Badge>
              <Badge>{t('local.count_customers', { n: counts.customers ?? 0 })}</Badge>
              {Number(counts.pictures) > 0 && <Badge>{t('local.count_pictures', { n: counts.pictures })}</Badge>}
            </div>
          </div>
        )}
        {label && <Note tone="warn">{t(other ? 'local.restore_other' : 'local.restore_replaces', { name: label.shop.name })}</Note>}
        {label?.sealed && <Field label={t('local.passphrase')}><input className="input" type="password" autoComplete="off" value={pass} onChange={(e) => setPass(e.target.value)} /></Field>}
        {label && (
          <Field label={t('local.restore_confirm', { name: label.shop.name })}>
            <input className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void go() }} />
          </Field>
        )}
        {problem && <Note tone="bad">{problem}</Note>}
      </div>
    </Modal>
  )
}

function AutoBackup({ shop }: { shop: LocalShop }) {
  const { t, date } = useI18n()
  const { busy, run } = useAction()
  const on = !!shop.summary?.shop?.backup_part
  const state = useLoad(async () => {
    const folder = await shop.backupFolder()
    return { folder, permission: folder ? await folderPermission(folder) : null, sealed: !!(await shop.backupPassphrase()) }
  }, [shop, shop.version])
  const [pass, setPass] = useState('')
  const auto = shop.summary?.auto_backup
  const folder: FolderHandle | null = state.data?.folder ?? null
  const title = <div className="flex items-center gap-2 text-[15px] font-extrabold text-ink"><FolderOpen className="h-4 w-4 text-brand" />{t('local.auto_title')}</div>
  if (!on) return <Card className="p-5">{title}<div className="mt-3"><Note tone="brand">{t('local.auto_off')}</Note></div></Card>
  return (
    <Card className="p-5">
      {title}
      <p className="mt-1 text-[13.5px] text-body">{t('local.auto_sub', { n: KEEP_BACKUPS })}</p>
      <div className="mt-3 space-y-2 text-[13.5px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-ink">{t('local.auto_folder')}</span>
          {folder ? <Badge tone={state.data?.permission === 'granted' ? 'ok' : 'warn'}>{folder.name}</Badge> : <Badge tone="warn">{t('local.auto_no_folder')}</Badge>}
        </div>
        {auto && (
          <div className="text-body">
            {t('local.auto_last', { date: date(auto.at, true) })} · {t(`local.auto_folder_${auto.folder}`)}
            {auto.server !== 'off' && <> · {t(`local.auto_server_${auto.server}`)}</>}
          </div>
        )}
      </div>
      {!canPickFolder() && <div className="mt-3"><Note tone="warn">{t('local.auto_no_picker')}</Note></div>}
      {folder && state.data && state.data.permission !== 'granted' && <div className="mt-3"><Note tone="warn">{t('local.auto_permission')}</Note></div>}
      <div className="mt-4 flex flex-wrap gap-2">
        {canPickFolder() && <Button size="sm" variant="secondary" icon={<FolderOpen className="h-4 w-4" />} busy={busy} onClick={() => run(async () => {
          await shop.mayManage()
          const picked = await pickFolder()
          if (!picked) throw new HriError('cancelled')
          await shop.setBackupFolder(picked)
        }, t('local.auto_folder_set'))}>{t(folder ? 'local.auto_change_folder' : 'local.auto_choose_folder')}</Button>}
        {folder && state.data && state.data.permission !== 'granted' && <Button size="sm" variant="soft" busy={busy} onClick={() => run(async () => {
          await folderPermission(folder, true)
          state.reload()
        })}>{t('local.auto_allow')}</Button>}
        {folder && <Button size="sm" busy={busy} onClick={() => run(async () => {
          await shop.mayManage()
          const r = await shop.autoBackup('asked')
          state.reload()
          if (!r || r.folder !== 'saved') throw new Error(t(`local.auto_folder_${r?.folder ?? 'none'}`))
        }, t('local.backup_saved'))}>{t('local.auto_now')}</Button>}
      </div>
      <div className="mt-4 border-t border-line pt-3">
        <div className="text-[13px] font-semibold text-ink">{t(state.data?.sealed ? 'local.auto_sealed' : 'local.auto_plain')}</div>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <Field label={t('local.passphrase')} className="min-w-[200px] flex-1"><input className="input" type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} /></Field>
          <Button size="sm" variant="secondary" busy={busy} disabled={pass.length < 8} onClick={() => run(async () => {
            await shop.mayManage()
            await shop.setBackupPassphrase(pass)
            setPass('')
          }, t('common.saved'))}>{t('common.save')}</Button>
          {state.data?.sealed && <Button size="sm" variant="ghost" busy={busy} onClick={() => run(async () => {
            await shop.mayManage()
            await shop.setBackupPassphrase(null)
          }, t('common.saved'))}>{t('local.auto_unseal')}</Button>}
        </div>
      </div>
    </Card>
  )
}

/** The copies kept by themselves before the last upgrade of the program and before the last restore. */
function SafetyCopies({ shop }: { shop: LocalShop }) {
  const { t } = useI18n()
  const { busy, run } = useAction()
  const kept = useLoad(async () => ({ upgrade: !!(await shop.vault.get('safety:upgrade')), restore: !!(await shop.vault.get('safety:restore')) }), [shop, shop.version])
  const list = (['upgrade', 'restore'] as const).filter((k) => kept.data?.[k])
  if (list.length === 0) return null
  return (
    <Card className="p-5">
      <div className="flex items-center gap-2 text-[15px] font-extrabold text-ink"><ShieldCheck className="h-4 w-4 text-brand" />{t('local.safety_title')}</div>
      <p className="mt-1 text-[13.5px] text-body">{t('local.safety_sub')}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {list.map((k) => (
          <Button key={k} size="sm" variant="secondary" icon={<Download className="h-4 w-4" />} busy={busy} onClick={() => run(async () => {
            const b = await shop.safetyCopy(k)
            if (!b) throw new HriError('cancelled')
            if ((await saveFile(b.name, b.text)) === 'cancelled') throw new HriError('cancelled')
          }, t('local.backup_saved'))}>{t(`local.safety_${k}`)}</Button>
        ))}
      </div>
    </Card>
  )
}

/** A shop's name as typed by hand: no accents or Arabic vowel marks, plain apostrophes, single spaces, small letters. */
export function sameName(x: string): string {
  return x.normalize('NFD').replace(/\p{M}/gu, '').replace(/[’‘`´]/g, "'").replace(/\s+/g, ' ').trim().toLocaleLowerCase()
}
