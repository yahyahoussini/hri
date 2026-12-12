// What needs doing today, across all clients, prepared when the back office opens: each item comes with
// its message in the client's language and its one-click action; "Prepare all" does the batch.
// The seller presses send himself, in WhatsApp or his mail.
import { useMemo, useState } from 'react'
import { CalendarCheck, CheckCircle2, Download, KeyRound, ListChecks, Plus, RefreshCw, Sparkles, Zap } from 'lucide-react'
import { ActivateBox } from './Activate'
import { KeyPassField, PublishList, termsIn, useSigningKey } from './Licences'
import { ExportBox } from './Safety'
import { useI18n } from '../../../src/lib/i18n'
import { Button, Card, Empty, errorText, Field, Modal, Note, PageHead, Refused, Seg, Spinner, useAction, useLoad } from '../../../src/ui/kit'
import { signFor } from '../lib/codes'
import { codeMessage, reminder, type Ctx, type Prepared } from '../lib/compose'
import { buildDemoSet } from '../lib/demoSet'
import { boToday } from '../lib/store'
import { SectionTitle, StateBadge, useBo, type Row } from '../ui/bits'
import { SendButtons, SendSheet, useCompose, useSentMark, type How } from '../ui/Messages'

/** Fills an empty back office with the made-up clients. */
export function ExamplesButton({ onDone, variant = 'secondary' }: { onDone: () => void; variant?: 'secondary' | 'soft' }) {
  const { t } = useI18n()
  const s = useBo()
  const act = useAction()
  if (!s.can('demo')) return null
  return (
    <Button variant={variant} busy={act.busy} icon={<Sparkles className="h-4 w-4" />} onClick={() => act.run(async () => {
      await s.api('bo_demo_load', { p_data: await buildDemoSet(boToday()) })
      await s.refresh()
      onDone()
    }, t('bo.demo.loaded'))}>{t('bo.demo.load')}</Button>
  )
}

export const DUE_KINDS = ['renew_paid', 'to_make', 'unsent', 'late', 'ending', 'grace', 'trial', 'backup'] as const
type Kind = (typeof DUE_KINDS)[number]
type Tone = 'soft' | 'firm'
interface Item { kind: Kind; client: Row; offer: Row | null; licence: Row | null; tone: Tone | null; last_sent: string | null; done_today: boolean }
type Open = (what: 'code' | 'activate', i: Item) => void

/** Items that need the signing key: a renewal already paid, or a code to redo for a shop already running. */
const signs = (i: Item) => i.kind === 'renew_paid' || (i.kind === 'to_make' && i.client.licence_status === 'outdated')
const periodsOf = (c: Row) => Math.max(1, Math.min(60, Math.floor(Number(c.credit ?? 0) / Math.max(Number(c.price ?? 0), 0.01))))
const msgKind = (i: Item, tone: Tone | null = i.tone) => (i.kind === 'late' ? (tone === 'firm' ? 'late_firm' : 'late_soft') : i.kind)

/** The message of an item that needs no signing. */
function prepare(ctx: Ctx, i: Item, tone?: Tone | null): Prepared | null {
  if (i.kind === 'unsent') return i.licence ? codeMessage(ctx, i.client, i.licence, termsIn(i.licence), i.licence.reason === 'renew') : null
  if (i.kind === 'renew_paid' || i.kind === 'to_make') return null
  return reminder(ctx, i.client, msgKind(i, tone ?? i.tone), i.offer)
}

/** Renews what is already paid (or only signs a new code), then shows the message with the code. */
function CodeFlow({ item, onClose, onDone }: { item: Item; onClose: () => void; onDone: () => void }) {
  const { t, money, date } = useI18n()
  const s = useBo()
  const act = useAction()
  const k = useSigningKey()
  const ctx = useCompose()
  const c = item.client
  const renew = item.kind === 'renew_paid'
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
          <p className="whitespace-pre-wrap rounded-btn bg-panel p-3 text-[13px] text-ink" dir={prepared.lang === 'ar' ? 'rtl' : 'ltr'} data-testid="code-message">{prepared.text}</p>
          <SendButtons text={prepared.text} phone={prepared.phone} email={prepared.email} subject={prepared.subject} onSent={sent} />
          <Note tone="brand">{t('bo.msg.you_send')}</Note>
        </div>
      )}
    </Modal>
  )
}

type I18n = ReturnType<typeof useI18n>
function detailOf(i: Item, { t, money, date }: I18n): string {
  const c = i.client
  const left = c.days_left == null ? '' : c.days_left < 0 ? t('bo.common.days_ago', { n: -c.days_left }) : t('bo.common.days_left', { n: c.days_left })
  switch (i.kind) {
    case 'renew_paid': return t('bo.due.d.renew_paid', { date: date(c.paid_until), amount: money(Number(c.credit ?? 0)) })
    case 'late': return t('bo.due.d.late', { amount: money(Number(c.owed ?? 0)), date: date(c.owed_since) })
    case 'backup': return t('bo.due.d.backup', { date: c.last_backup_at ? date(c.last_backup_at) : t('bo.today.never_backup') })
    case 'unsent': return t('bo.due.d.unsent', { id: i.licence?.id ?? '' })
    case 'to_make': return t(`bo.licstat.${c.licence_status}`)
    default: return t(`bo.due.d.${i.kind}`, { date: date(c.paid_until), left })
  }
}

function DueRow({ item, onOpen, onChange }: { item: Item; onOpen: Open; onChange: () => void }) {
  const i18n = useI18n()
  const { t, date } = i18n
  const s = useBo()
  const ctx = useCompose()
  const mark = useSentMark()
  const [tone, setTone] = useState<Tone>(item.tone ?? 'soft')
  const [sheet, setSheet] = useState(false)
  const c = item.client
  const p = prepare(ctx, item, tone)
  const kind = item.kind === 'unsent' ? (item.licence?.reason === 'renew' ? 'renewed' : 'code') : msgKind(item, tone)
  const sent = (how: How) => {
    if (item.kind === 'unsent' && item.licence) void s.api('bo_licence_sent', { p_id: item.licence.id, p_how: how }).then(onChange, () => undefined)
    else { mark(c.id, kind, how); setTimeout(onChange, 300) }
  }
  return (
    <li className={`flex flex-wrap items-center gap-3 py-2.5 ${item.done_today ? 'opacity-60' : ''}`} data-testid={`due-${item.kind}`}>
      <button type="button" onClick={() => s.go('client', c.id)} className="min-w-0 flex-1 text-start hover:text-brand">
        <span className="block truncate text-[14px] font-bold text-ink">{c.shop_name}</span>
        <span className="block truncate text-[12.5px] text-body">
          {c.city ? `${c.city} · ` : ''}{detailOf(item, i18n)}
          {item.done_today ? <span className="ms-1 font-bold text-ok">· {t('bo.due.sent_today')}</span>
            : item.last_sent ? <span className="ms-1 text-mute">· {t('bo.due.last_sent', { date: date(item.last_sent) })}</span> : null}
        </span>
      </button>
      <StateBadge state={c.state} />
      {item.kind === 'late' && <Seg value={tone} onChange={setTone} options={[{ value: 'soft', label: t('bo.due.tone_soft') }, { value: 'firm', label: t('bo.due.tone_firm') }]} />}
      {signs(item) ? (
        <Button size="sm" icon={<RefreshCw className="h-4 w-4" />} onClick={() => onOpen('code', item)}>{t(item.kind === 'renew_paid' ? 'bo.due.renew_send' : 'bo.due.make_send')}</Button>
      ) : item.kind === 'to_make' ? (
        s.can('licences.sign') && <Button size="sm" icon={<Zap className="h-4 w-4" />} onClick={() => onOpen('activate', item)}>{t('bo.activate.open')}</Button>
      ) : p && (
        <div className="flex flex-wrap items-center gap-2">
          <SendButtons size="sm" text={p.text} phone={p.phone} email={p.email} subject={p.subject} onSent={sent} />
          <Button size="sm" variant="ghost" onClick={() => setSheet(true)}>{t('bo.due.see')}</Button>
        </div>
      )}
      {sheet && p && (
        <SendSheet title={t(`bo.tplname.${kind}`)} sub={c.shop_name} text={p.text} phone={p.phone} email={p.email}
          subject={p.subject} lang={p.lang} onSent={sent} onClose={() => setSheet(false)} />
      )}
    </li>
  )
}

const SHOWN = 25

function Group({ kind, items, onOpen, onChange }: { kind: Kind; items: Item[]; onOpen: Open; onChange: () => void }) {
  const { t } = useI18n()
  const [all, setAll] = useState(false)
  const shown = all ? items : items.slice(0, SHOWN)
  return (
    <Card className="p-4">
      <SectionTitle right={<span className="num text-[13px] font-bold text-mute">{items.length}</span>}>{t(`bo.due.k.${kind}`)}</SectionTitle>
      <ul className="divide-y divide-line">
        {shown.map((i) => <DueRow key={`${i.kind}-${i.client.id}`} item={i} onOpen={onOpen} onChange={onChange} />)}
      </ul>
      {items.length > shown.length && (
        <button type="button" className="pt-2 text-[12.5px] font-bold text-brand underline" onClick={() => setAll(true)}>{t('bo.today.more', { n: items.length - shown.length })}</button>
      )}
    </Card>
  )
}

/** "Prepare all": renews and signs what is already paid, then lists every message ready to go. */
function Batch({ items, onClose, onChange }: { items: Item[]; onClose: () => void; onChange: () => void }) {
  const { t, tt } = useI18n()
  const s = useBo()
  const act = useAction()
  const k = useSigningKey()
  const ctx = useCompose()
  const mark = useSentMark()
  const todo = useMemo(() => items.filter((i) => !i.done_today && (i.kind !== 'to_make' || signs(i))), [items])
  const toSign = todo.filter(signs)
  const [made, setMade] = useState<Map<string, Row> | null>(toSign.length === 0 ? new Map() : null)
  const [failed, setFailed] = useState<{ shop: string; why: string }[]>([])
  const [sent, setSent] = useState<Set<string>>(new Set())

  const go = () => act.run(async () => {
    const jwk = await k.get()
    const out = new Map<string, Row>()
    const bad: { shop: string; why: string }[] = []
    for (const i of toSign) {
      try {
        if (i.kind === 'renew_paid') await s.api('bo_renew', { p_client: i.client.id, p_periods: periodsOf(i.client) })
        out.set(`${i.kind}-${i.client.id}`, await signFor(s.api, i.client.id, i.client.licence_device ?? null, jwk))
      } catch (e) {
        bad.push({ shop: i.client.shop_name, why: errorText(e, t, tt) })
      }
    }
    setMade(out)
    setFailed(bad)
  })

  const ready: { key: string; item: Item; p: Prepared; licence: Row | null }[] = []
  if (made) {
    for (const i of todo) {
      const key = `${i.kind}-${i.client.id}`
      if (signs(i)) {
        const l = made.get(key)
        if (l) ready.push({ key, item: i, licence: l, p: codeMessage(ctx, i.client, l, termsIn(l), i.kind === 'renew_paid') })
      } else {
        const p = prepare(ctx, i)
        if (p) ready.push({ key, item: i, p, licence: i.kind === 'unsent' ? i.licence : null })
      }
    }
  }
  const onSent = (r: (typeof ready)[number], how: How) => {
    if (r.licence) void s.api('bo_licence_sent', { p_id: r.licence.id, p_how: how }).catch(() => undefined)
    else mark(r.item.client.id, msgKind(r.item), how)
    setSent((x) => new Set(x).add(r.key))
  }
  const close = () => { onChange(); onClose() }

  return (
    <Modal wide title={t('bo.due.prepare_all')} sub={made ? t('bo.due.batch_ready', { n: ready.length }) : undefined} onClose={close}
      footer={made ? <Button onClick={close}>{t('bo.common.close')}</Button> : (
        <>
          <Button variant="ghost" onClick={onClose}>{t('bo.common.cancel')}</Button>
          <Button busy={act.busy} icon={<ListChecks className="h-4 w-4" />} disabled={!k.info.data || (k.needPass && k.pass.length === 0)} onClick={go}>{t('bo.due.batch_go')}</Button>
        </>
      )}>
      <div className="space-y-3">
        <p className="text-[13.5px] text-body">{t('bo.due.batch_explain')}</p>
        {!made && <KeyPassField k={k} />}
        {failed.map((f) => <Note key={f.shop} tone="bad">{t('bo.due.batch_failed', f)}</Note>)}
        {made && (
          <ul className="space-y-2" data-testid="batch-list">
            {ready.map((r) => (
              <li key={r.key} className={`rounded-card border border-line p-3 ${sent.has(r.key) ? 'opacity-60' : ''}`}>
                <div className="mb-1 flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[14px] font-bold text-ink">{r.item.client.shop_name}</span>
                  <span className="text-[12px] text-mute">{t(`bo.due.k.${r.item.kind}`)}</span>
                  {sent.has(r.key) && <CheckCircle2 className="h-4 w-4 text-ok" />}
                </div>
                <p className="mb-2 line-clamp-3 whitespace-pre-wrap text-[12.5px] text-body" dir={r.p.lang === 'ar' ? 'rtl' : 'ltr'}>{r.p.text}</p>
                <SendButtons size="sm" text={r.p.text} phone={r.p.phone} email={r.p.email} subject={r.p.subject} onSent={(how) => onSent(r, how)} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  )
}

export function Today() {
  const { t, date } = useI18n()
  const s = useBo()
  const q = useLoad(() => s.api<Row>('bo_due'), [])
  const d = q.data
  const [activating, setActivating] = useState<Row | null | false>(false)
  const [coding, setCoding] = useState<Item | null>(null)
  const [batch, setBatch] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const items: Item[] = d?.items ?? []
  const groups = DUE_KINDS.map((k) => [k, items.filter((i) => i.kind === k)] as const).filter(([, l]) => l.length > 0)
  const open: Open = (what, i) => (what === 'code' ? setCoding(i) : setActivating(i.client))
  const left = items.filter((i) => !i.done_today).length

  return (
    <div>
      <PageHead kicker={t('bo.nav.today')} title={t('bo.today.title', { name: s.me.name.split(' ')[0] })} sub={t('bo.today.sub')}
        actions={<>
          {s.can('licences.sign') && <Button icon={<Zap className="h-4 w-4" />} onClick={() => setActivating(null)}>{t('bo.activate.open')}</Button>}
          {s.can('clients.write') && <Button variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => s.go('clients', 'new')}>{t('bo.clients.new')}</Button>}
        </>} />
      {q.error ? <Refused error={q.error} /> : !d ? <Spinner /> : d.clients === 0 && items.length === 0 ? (
        <Card>
          <Empty icon={<CalendarCheck className="h-6 w-6" />} title={t('bo.today.empty')} sub={t('bo.today.empty_sub')}
            action={<div className="flex flex-wrap justify-center gap-2">
              {s.can('clients.write') && <Button onClick={() => s.go('clients', 'new')}>{t('bo.clients.new')}</Button>}
              <ExamplesButton onDone={q.reload} />
            </div>} />
        </Card>
      ) : (
        <div className="space-y-4">
          {d.flags.no_key && s.can('key') && <Note tone="brand">{t('bo.frame.no_key')}</Note>}
          {d.flags.no_url && s.can('settings') && (
            <Note tone="warn">{t('bo.setup.shop_url_missing')} <button type="button" className="font-bold underline" onClick={() => s.go('setup')}>{t('bo.nav.setup')}</button></Note>
          )}
          {d.flags.export_due && (
            <div className="flex flex-wrap items-center gap-3 rounded-card border border-bad/30 bg-bad-tint p-4" data-testid="due-export">
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-bold text-bad">{t('bo.due.export_title')}</div>
                <div className="text-[13px] text-bad">{d.flags.last_export_at ? t('bo.frame.export_old', { date: date(d.flags.last_export_at) }) : t('bo.frame.export_never')}</div>
              </div>
              <Button variant="danger" icon={<Download className="h-4 w-4" />} onClick={() => setExporting(true)}>{t('bo.due.export_go')}</Button>
            </div>
          )}
          {d.flags.publish_list && (
            <div className="flex flex-wrap items-center gap-3 rounded-card border border-warn/30 bg-warn-tint p-4" data-testid="due-stoplist">
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-bold text-ink">{t('bo.due.stoplist_title')}</div>
                <div className="text-[13px] text-body">{t('bo.today.publish_list')}</div>
              </div>
              <Button icon={<KeyRound className="h-4 w-4" />} onClick={() => setPublishing(true)}>{t('bo.stoplist.sign_download')}</Button>
            </div>
          )}
          <Card className="p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-[16px] font-extrabold text-ink">{t('bo.due.title')}</div>
                <div className="text-[13px] text-body">{left > 0 ? t('bo.due.count', { n: left }) : t('bo.due.all_done')}</div>
              </div>
              {left > 0 && <Button icon={<ListChecks className="h-4 w-4" />} onClick={() => setBatch(true)}>{t('bo.due.prepare_all')}</Button>}
            </div>
            <p className="mt-2 text-[12.5px] text-mute" data-testid="due-how">{t('bo.due.how')}</p>
          </Card>
          <div className="grid gap-4 xl:grid-cols-2">
            {groups.map(([k, l]) => <Group key={k} kind={k} items={l} onOpen={open} onChange={q.reload} />)}
          </div>
        </div>
      )}
      {activating !== false && <ActivateBox client={activating ?? undefined} onClose={() => setActivating(false)} onDone={q.reload} />}
      {coding && <CodeFlow item={coding} onClose={() => setCoding(null)} onDone={q.reload} />}
      {batch && <Batch items={items} onClose={() => setBatch(false)} onChange={q.reload} />}
      {exporting && <ExportBox onClose={() => setExporting(false)} onDone={() => { setExporting(false); void s.refresh(); q.reload() }} />}
      {publishing && <PublishList onClose={() => setPublishing(false)} onDone={() => { setPublishing(false); q.reload() }} />}
    </div>
  )
}
