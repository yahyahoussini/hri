// Clients' backups: received (label read first), kept under the client, handed back, and opened read-only
// to see that shop's figures, only with the client's agreement on file and a journal line each time.
import { useState } from 'react'
import { DatabaseBackup, Download, Eye, Upload } from 'lucide-react'
import { HriError, newId } from '../../../src/lib/api'
import { BackupError, readBackupLabel, type BackupLabel } from '../../../src/lib/backupFile'
import { useI18n } from '../../../src/lib/i18n'
import { Badge, Button, Card, Empty, Field, Modal, Note, PageHead, Refused, Spinner, Stat, useAction, useLoad } from '../../../src/ui/kit'
import { readShopFigures, unpackClientBackup, type ShopFigures } from '../lib/clientData'
import { download, readFileText } from '../lib/share'
import { ConfirmBox, Line, PassInput, SectionTitle, sizeText, useBo, type Row } from '../ui/bits'
import { Bars, Columns, NumberTable, monthLabel } from '../ui/charts'

/** Imports a backup file: its label is shown first, then it goes under its client. */
export function BackupImport({ client, onClose, onDone }: { client?: Row; onClose: () => void; onDone: () => void }) {
  const { t, date } = useI18n()
  const s = useBo()
  const act = useAction()
  const [file, setFile] = useState<{ name: string; text: string; label: BackupLabel } | null>(null)
  const [bad, setBad] = useState(false)
  const [needClient, setNeedClient] = useState(false)
  const [pick, setPick] = useState(client?.id ?? '')
  const clients = useLoad(() => (client ? Promise.resolve(null) : s.api<Row>('bo_clients', { p_filter: {} })), [])
  const id = useState(newId)[0]

  const read = async (f: File) => {
    setBad(false); setFile(null); setNeedClient(false)
    const text = await readFileText(f)
    try {
      setFile({ name: f.name, text, label: readBackupLabel(text) })
    } catch (e) {
      if (e instanceof BackupError) setBad(true); else throw e
    }
  }
  const save = () => act.run(async () => {
    if (!file) return
    try {
      const r = await s.api<Row>('bo_backup_import', {
        p_backup: { id, file_name: file.name, label: file.label, size_bytes: file.text.length, content: file.text }, p_client: pick || null,
      })
      onDone()
      return r
    } catch (e) {
      if (e instanceof HriError && e.code === 'bo_backup_client_needed') { setNeedClient(true); return undefined }
      throw e
    }
  }, t('bo.backups.received'))

  const counts = file ? Object.entries(file.label.counts ?? {}) : []
  return (
    <Modal title={t('bo.backups.import')} sub={client?.shop_name} onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>{t('bo.common.cancel')}</Button>
        <Button busy={act.busy} disabled={!file || (needClient && !pick)} onClick={save}>{t('bo.backups.keep')}</Button>
      </>
    }>
      <div className="space-y-3">
        <p className="text-[13.5px] text-body">{t('bo.backups.import_explain')}</p>
        <Field label={t('bo.backups.file')}>
          <input type="file" accept=".hribak,application/json" aria-label={t('bo.backups.file')} className="block text-[13px]"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f) }} />
        </Field>
        {bad && <Note tone="bad">{t('err.bo_backup_unreadable')}</Note>}
        {file && (
          <Card className="p-3">
            <SectionTitle>{t('bo.backups.label')}</SectionTitle>
            <Line label={t('bo.backups.shop')}>{file.label.shop.name}{file.label.shop.city ? ` · ${file.label.shop.city}` : ''}</Line>
            <Line label={t('bo.backups.made_at')}>{date(file.label.made_at, true)}</Line>
            <Line label={t('bo.backups.version')}>{file.label.app_version || '—'}</Line>
            <Line label={t('bo.backups.device')}>{file.label.device ?? '—'}</Line>
            <Line label={t('bo.backups.licence')}>{file.label.licence_id ?? '—'}</Line>
            <Line label={t('bo.backups.sealed')}>{file.label.sealed ? t('bo.common.yes') : t('bo.common.no')}</Line>
            {counts.length > 0 && <Line label={t('bo.backups.counts')}>{counts.map(([k, v]) => `${k}: ${v}`).join(' · ')}</Line>}
          </Card>
        )}
        {file && !client && clients.data && (
          <Field label={t('bo.backups.which_client')} hint={needClient ? undefined : t('bo.backups.which_client_hint')}>
            <select className="input" value={pick} onChange={(e) => setPick(e.target.value)}>
              <option value="">{t('bo.backups.auto_client')}</option>
              {clients.data.clients.map((c: Row) => <option key={c.id} value={c.id}>{c.shop_name}{c.city ? ` · ${c.city}` : ''}</option>)}
            </select>
          </Field>
        )}
        {needClient && <Note tone="warn">{t('bo.backups.first_time', { shop: file?.label.shop.name ?? '' })}</Note>}
      </div>
    </Modal>
  )
}

/** A shop's figures, read from its backup in a separate copy that is locked for reading. */
function ShopView({ backup, onClose }: { backup: Row; onClose: () => void }) {
  const { t, money, date, qty } = useI18n()
  const s = useBo()
  const [pass, setPass] = useState('')
  const [opened, setOpened] = useState<Row | null>(null)
  const [figures, setFigures] = useState<ShopFigures | null>(null)
  const act = useAction()
  const open = () => act.run(async () => {
    const o = opened ?? await s.api<Row>('bo_backup_open', { p_id: backup.id })
    setOpened(o)
    if (o.sealed && !pass) return
    const { archive } = await unpackClientBackup(o.content, pass || undefined)
    setFigures(await readShopFigures(archive, o.label?.shop?.org_id ?? ''))
  })
  const f = figures
  return (
    <Modal wide title={t('bo.view.title', { shop: backup.shop_name })} sub={t('bo.view.sub', { date: date(backup.made_at, true) })} onClose={onClose}>
      {!f ? (
        <div className="space-y-3">
          <Note tone="brand">{t('bo.view.explain')}</Note>
          {opened?.sealed && (
            <Field label={t('bo.view.shop_pass')} hint={t('bo.view.shop_pass_hint')}><PassInput value={pass} onChange={setPass} autoFocus /></Field>
          )}
          <Button busy={act.busy} disabled={!!opened?.sealed && !pass} icon={<Eye className="h-4 w-4" />} onClick={open}>{t('bo.view.open')}</Button>
        </div>
      ) : (
        <div className="space-y-4">
          <Note tone="ok">{t('bo.view.read_only')}</Note>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Stat tone="brand" label={t('bo.view.sales_30')} value={money(f.totals.sales_30)} sub={t('bo.view.tickets', { n: f.totals.tickets_30 })} />
            <Stat label={t('bo.view.sales_all')} value={money(f.totals.sales_all)} sub={t('bo.view.tickets', { n: f.counts.tickets })} />
            <Stat label={t('bo.view.stock_value')} value={money(f.totals.stock_value)} sub={t('bo.view.products', { n: f.counts.products })} />
            <Stat label={t('bo.view.customers_owe')} value={money(f.totals.customers_owe)} sub={t('bo.view.customers', { n: f.counts.customers })} />
            <Stat label={t('bo.view.suppliers_owed')} value={money(f.totals.suppliers_owed)} sub={t('bo.view.suppliers', { n: f.counts.suppliers })} />
            <Stat label={t('bo.view.staff')} value={f.counts.staff} sub={f.last_sale ? t('bo.view.last_sale', { date: date(f.last_sale) }) : t('bo.view.no_sale')} />
          </div>
          <div>
            <SectionTitle>{t('bo.view.by_month')}</SectionTitle>
            <Columns items={f.by_month.map((m) => ({ month: m.month, value: m.total, text: money(m.total, false) }))} />
            <NumberTable head={[t('bo.common.month'), t('bo.view.sales'), t('bo.view.tickets_col')]} rows={f.by_month.map((m) => [monthLabel(m.month), money(m.total), m.tickets])} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <SectionTitle>{t('bo.view.top')}</SectionTitle>
              <Bars empty={t('bo.view.no_sale')} items={f.top_products.map((p) => ({ label: p.name, value: p.total, text: money(p.total) }))} />
              <NumberTable head={[t('bo.view.product'), t('bo.view.qty'), t('bo.view.sales')]} rows={f.top_products.map((p) => [p.name, qty(p.qty), money(p.total)])} />
            </div>
            <div>
              <SectionTitle>{t('bo.view.debtors')}</SectionTitle>
              <NumberTable head={[t('bo.view.customer'), t('bo.view.balance')]} rows={f.debtors.map((d) => [d.name, money(d.balance)])} />
              <div className="mt-4"><SectionTitle>{t('bo.view.creditors')}</SectionTitle></div>
              <NumberTable head={[t('bo.view.supplier'), t('bo.view.balance')]} rows={f.creditors.map((d) => [d.name, money(d.balance)])} />
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}

export function BackupList({ rows, onChange, showShop }: { rows: Row[]; onChange: () => void; showShop?: boolean }) {
  const { t, date } = useI18n()
  const s = useBo()
  const act = useAction()
  const [view, setView] = useState<Row | null>(null)
  const [removing, setRemoving] = useState<Row | null>(null)
  if (rows.length === 0) return <Empty icon={<DatabaseBackup className="h-6 w-6" />} title={t('bo.backups.none')} sub={t('bo.backups.none_sub')} />
  const give = (b: Row) => act.run(async () => {
    const r = await s.api<Row>('bo_backup_file', { p_id: b.id })
    download(r.file_name, r.content, 'application/json')
    onChange()   // the journal has a new line
  })
  return (
    <>
      {!s.can('backups.open') && <div className="mb-2"><Note tone="brand">{t('bo.backups.open_who')}</Note></div>}
      <ul className="divide-y divide-line">
        {rows.map((b) => (
          <li key={b.id} className="flex flex-wrap items-center gap-3 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                {showShop && <button type="button" className="font-bold text-ink hover:text-brand" onClick={() => s.go('client', b.client_id)}>{b.shop_name}</button>}
                <span className="font-semibold text-ink">{date(b.made_at, true)}</span>
                {b.sealed && <Badge>{t('bo.backups.sealed_badge')}</Badge>}
              </div>
              <div className="text-[12.5px] text-mute">{b.file_name} · {sizeText(b.size_bytes, t)} · {t('bo.backups.received_on', { date: date(b.received_at) })}</div>
              {s.can('backups.open') && !b.agreed && <div className="text-[12.5px] font-semibold text-warn">{t('bo.backups.need_agreement')}</div>}
            </div>
            {s.can('backups.open') && <Button size="sm" variant="secondary" busy={act.busy} disabled={!b.agreed} icon={<Download className="h-3.5 w-3.5" />} onClick={() => give(b)}>{t('bo.backups.hand_back')}</Button>}
            {s.can('backups.open') && <Button size="sm" variant="soft" disabled={!b.agreed} icon={<Eye className="h-3.5 w-3.5" />} onClick={() => setView(b)}>{t('bo.backups.open')}</Button>}
            {s.can('backups.write') && <Button size="sm" variant="ghost" onClick={() => setRemoving(b)}>{t('bo.common.remove')}</Button>}
          </li>
        ))}
      </ul>
      {view && <ShopView backup={view} onClose={() => { setView(null); onChange() }} />}
      {removing && <ConfirmBox danger title={t('bo.backups.remove_title')} text={t('bo.backups.remove_text')} okLabel={t('bo.common.remove')} onClose={() => setRemoving(null)}
        onOk={async () => { await s.api('bo_backup_remove', { p_id: removing.id }); onChange() }} />}
    </>
  )
}

export function Backups() {
  const { t, date } = useI18n()
  const s = useBo()
  const q = useLoad(() => s.api<Row>('bo_backups'), [])
  const [importing, setImporting] = useState(false)
  const d = q.data
  return (
    <div>
      <PageHead kicker={t('bo.nav.backups')} title={t('bo.backups.title')} sub={t('bo.backups.sub')}
        actions={s.can('backups.write') ? <Button icon={<Upload className="h-4 w-4" />} onClick={() => setImporting(true)}>{t('bo.backups.import')}</Button> : undefined} />
      {q.error ? <Refused error={q.error} /> : !d ? <Spinner /> : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <Stat tone="brand" label={t('bo.backups.files')} value={d.backups.length} />
            <Stat label={t('bo.backups.space')} value={sizeText(Number(d.total_bytes) || 1, t)} />
            <Stat label={t('bo.backups.keep_n')} value={d.keep} />
          </div>
          <Card className="overflow-x-auto p-4">
            <SectionTitle>{t('bo.backups.by_client')}</SectionTitle>
            {d.clients.length === 0 ? <div className="text-[13.5px] text-mute">{t('bo.clients.empty')}</div> : (
              <table className="w-full min-w-[560px] text-[13.5px]">
                <thead><tr className="border-b border-line text-[11.5px] uppercase tracking-wider text-mute">
                  <th className="py-2 text-start font-bold">{t('bo.clients.col_shop')}</th>
                  <th className="py-2 text-start font-bold">{t('bo.backups.last')}</th>
                  <th className="py-2 text-end font-bold">{t('bo.backups.files')}</th>
                  <th className="py-2 text-end font-bold">{t('bo.backups.agreement')}</th>
                </tr></thead>
                <tbody>
                  {d.clients.map((c: Row) => (
                    <tr key={c.id} className="border-b border-line last:border-b-0">
                      <td className="py-2"><button type="button" className="font-semibold text-ink hover:text-brand" onClick={() => s.go('client', c.id)}>{c.shop_name}</button>
                        {!c.takes_backup && <span className="ms-2 text-[12px] text-mute">{t('bo.backups.no_part')}</span>}</td>
                      <td className={`py-2 ${c.days === null || c.days > 30 ? 'text-warn' : 'text-body'}`}>{c.last_backup_at ? `${date(c.last_backup_at)} · ${t('bo.common.days_ago', { n: c.days })}` : t('bo.today.never_backup')}</td>
                      <td className="num py-2 text-end">{c.count}</td>
                      <td className="py-2 text-end">{c.agreed ? <Badge tone="ok">{t('bo.common.yes')}</Badge> : <Badge>{t('bo.common.no')}</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <Card className="p-4">
            <SectionTitle>{t('bo.backups.all')}</SectionTitle>
            <BackupList rows={d.backups} onChange={q.reload} showShop />
          </Card>
        </div>
      )}
      {importing && <BackupImport onClose={() => setImporting(false)} onDone={() => { setImporting(false); q.reload() }} />}
    </div>
  )
}
