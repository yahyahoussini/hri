// The stock count: one place at a time (every product, or one family). Products are scanned (each scan
// adds one, a carton's code what the carton holds) or their quantity typed. Every entry is kept in the
// database at once, so a count can go on over several days and on several devices, then be applied.
import { useRef, useState } from 'react'
import { ClipboardCheck, ClipboardList, History, Play, ScanLine, Search, Trash2 } from 'lucide-react'
import { HriError, newId, rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useHasPictures } from '../../lib/pictures'
import { useScanner } from '../../lib/scanner'
import { useSession } from '../../lib/session'
import { Badge, Button, Card, Empty, Field, Modal, Note, Refused, Seg, Spinner, Stat, cx, useAction, useLoad, useToast } from '../../ui/kit'
import { Thumb } from '../../ui/ProductPicture'
import { num } from '../Catalog'

const MAX_ROWS = 300

export function CountTab() {
  const { t, date, money } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const list = useLoad(() => rpc('list_inventory_counts', { p_org: s.org, p_limit: 50 }), [s.org])
  const families = useLoad(() => rpc('list_families', { p_org: s.org }), [s.org])
  const places = s.m.warehouses
  const [open, setOpen] = useState<string | null>(null)
  const [past, setPast] = useState<any | null>(null)
  const [wh, setWh] = useState<string>(places[0]?.id ?? '')
  const [fam, setFam] = useState('')
  const [note, setNote] = useState('')
  // Made on the device: a double click on Start opens one count, not two.
  const startId = useRef(newId())
  const drafts: any[] = list.data?.drafts ?? []
  const history: any[] = list.data?.history ?? []

  // A count already open over the same products (same place; the same family, or every product on either side).
  const [busyWith, setBusyWith] = useState<any | null>(null)
  const overlapping = (place: string, family: string) => drafts.find((d) => d.warehouse_id === place && (!d.family_id || !family || d.family_id === family))

  const start = () => {
    const open = overlapping(wh, fam)
    if (open) { setBusyWith(open); return }
    return run(async () => {
      try {
        const r = await rpc('start_count_draft', { p_org: s.org, p_draft: { id: startId.current, warehouse_id: wh, family_id: fam || null, note } })
        startId.current = newId()
        setNote('')
        setOpen(r.id)
      } catch (e) {
        // Started meanwhile on another device: offer that one.
        if (e instanceof HriError && e.code === 'count_already_open' && e.detail?.id) {
          list.reload()
          setBusyWith({ id: e.detail.id, warehouse_name: e.detail.warehouse, family_name: e.detail.family ?? null })
          throw new HriError('cancelled')
        }
        throw e
      }
    })
  }

  if (open) return <CountSheet id={open} onClose={() => { setOpen(null); list.reload() }} />

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <div className="mb-1 text-[15px] font-extrabold text-ink">{t('count.start_title')}</div>
          <p className="mb-3 text-[13px] text-body">{t('count.start_sub')}</p>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (wh) void start() }}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={t('stock.warehouse')}>
                <select className="input" value={wh} onChange={(e) => setWh(e.target.value)}>
                  {places.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </Field>
              <Field label={t('catalog.family')}>
                <select className="input" value={fam} onChange={(e) => setFam(e.target.value)}>
                  <option value="">{t('count.every_product')}</option>
                  {((families.data ?? []) as any[]).filter((f) => f.is_active).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
              </Field>
            </div>
            <Field label={t('common.note')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('count.note_ph')} /></Field>
            <Button type="submit" busy={busy} disabled={!wh} icon={<Play className="h-4 w-4" />}>{t('count.start')}</Button>
          </form>
        </Card>
        <Card className="p-4">
          <div className="mb-3 text-[15px] font-extrabold text-ink">{t('count.drafts')}</div>
          {list.error ? <Refused error={list.error} /> : list.loading && !list.data ? <Spinner /> : drafts.length === 0
            ? <Empty icon={<ClipboardList className="h-5 w-5" />} title={t('count.no_drafts')} sub={t('count.no_drafts_sub')} />
            : (
              <div className="space-y-2">
                {drafts.map((d) => (
                  <div key={d.id} className="flex flex-wrap items-center gap-3 rounded-btn border border-line p-3">
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-ink">{d.warehouse_name} · {d.family_name ?? t('count.every_product')}</div>
                      <div className="text-[12.5px] text-body">{t('count.progress', { done: d.counted, total: d.total })} · {d.by_name ?? '—'} · {date(d.updated_at, true)}</div>
                      {d.note && <div className="text-[12.5px] text-body">{d.note}</div>}
                    </div>
                    <Button size="sm" onClick={() => setOpen(d.id)}>{t('count.continue')}</Button>
                  </div>
                ))}
              </div>
            )}
        </Card>
      </div>
      <Card className="overflow-hidden">
        <div className="border-b border-line p-3 text-[15px] font-extrabold text-ink">{t('count.history')}</div>
        {list.error ? <Refused error={list.error} /> : list.loading && !list.data ? <Spinner /> : history.length === 0
          ? <Empty icon={<History className="h-5 w-5" />} title={t('count.no_history')} />
          : (
            <div className="overflow-x-auto" data-scroll="table">
              <table className="w-full sm:min-w-[620px]">
                <thead><tr>
                  <th className="th">{t('common.date')}</th><th className="th">{t('stock.warehouse')}</th>
                  <th className="th hidden text-end sm:table-cell">{t('count.lines')}</th><th className="th text-end">{t('count.gaps')}</th>
                  {history.some((h) => h.value_gap != null) && <th className="th hidden text-end sm:table-cell">{t('count.value_gap')}</th>}
                  <th className="th hidden sm:table-cell">{t('stock.by')}</th>
                </tr></thead>
                <tbody>
                  {history.map((h) => (
                    <tr key={h.id} className="row cursor-pointer hover:bg-brand-tint/40" onClick={() => setPast(h)}>
                      <td className="td num whitespace-nowrap text-body">{date(h.created_at, true)}</td>
                      <td className="td"><div className="font-bold">{h.warehouse_name}</div>{h.note && <div className="text-[12px] text-body">{h.note}</div>}</td>
                      <td className="td num hidden text-end sm:table-cell">{h.lines}</td>
                      <td className="td num text-end">{Number(h.gaps) > 0 ? <Badge tone="warn">{h.gaps}</Badge> : <Badge tone="ok">0</Badge>}</td>
                      {history.some((x) => x.value_gap != null) && <td className={cx('td num hidden text-end font-bold sm:table-cell', Number(h.value_gap) < 0 ? 'text-bad' : 'text-ink')}>{h.value_gap == null ? '—' : signed(money, Number(h.value_gap))}</td>}
                      <td className="td hidden text-body sm:table-cell">{h.by_name ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </Card>
      {past && <PastCount count={past} onClose={() => setPast(null)} />}
      {busyWith && (
        <Modal title={t('count.already_open')} onClose={() => setBusyWith(null)}
          footer={<>
            <Button variant="ghost" onClick={() => setBusyWith(null)}>{t('common.cancel')}</Button>
            <Button autoFocus icon={<Play className="h-4 w-4" />} onClick={() => { const id = busyWith.id; setBusyWith(null); setOpen(id) }}>{t('count.continue_open')}</Button>
          </>}>
          <p className="text-[14px] text-body">{t('count.already_open_sub', { count: `${busyWith.warehouse_name ?? ''} · ${busyWith.family_name ?? t('count.every_product')}` })}</p>
        </Modal>
      )}
    </div>
  )
}

type View = 'left' | 'done' | 'gaps' | 'all'

/** A sum of money that may be below zero, with the same true minus sign ("−") as the quantities' gaps beside it. */
const signed = (money: (n: number) => string, n: number) => (n < 0 ? `\u200E−${money(-n)}` : money(n))

/** The product's own barcode; a product known only by its pack's code shows that code with what the pack holds. */
function CodeOf({ p }: { p: any }) {
  const own: string | null = p.barcode ?? (p.codes as any[]).find((c) => Number(c.units) === 1)?.barcode ?? null
  const pack = own ? null : (p.codes as any[])[0]
  if (!own && !pack) return null
  return <div className="num text-[12px] text-body" dir="ltr" data-code={own ?? pack.barcode}>{own ?? `${pack.barcode} ×${Number(pack.units)}`}</div>
}

function CountSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, money, qty, nm } = useI18n()
  const s = useSession()
  const toast = useToast()
  const { busy, run } = useAction()
  const draft = useLoad(() => rpc('get_count_draft', { p_org: s.org, p_draft: id }), [s.org, id])
  // What the database answered after each entry, laid over the loaded sheet: no reload, no waiting.
  const [counted, setCounted] = useState<Record<string, number | null>>({})
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [view, setView] = useState<View>('left')
  const [q, setQ] = useState('')
  const [last, setLast] = useState<null | { name: string; qty: number; unit: string }>(null)
  const [apply, setApply] = useState(false)
  const [discard, setDiscard] = useState(false)
  const d = draft.data
  const isOpen = d?.status === 'open'
  const products: any[] = ((d?.products ?? []) as any[]).map((p) => ({ ...p, counted_qty: p.id in counted ? counted[p.id] : p.counted_qty == null ? null : Number(p.counted_qty) }))
  const seeCost = products.some((p) => p.cost_price != null)
  const gapOf = (p: any) => (p.counted_qty == null ? null : Number(p.counted_qty) - Number(p.expected_qty))
  const done = products.filter((p) => p.counted_qty != null)
  const gaps = done.filter((p) => gapOf(p) !== 0)
  const valueGap = gaps.reduce((n, p) => n + gapOf(p)! * Number(p.cost_price ?? 0), 0)
  const needle = q.trim().toLowerCase()
  const shown = products
    .filter((p) => view === 'all' || (view === 'left' ? p.counted_qty == null : view === 'done' ? p.counted_qty != null : p.counted_qty != null && gapOf(p) !== 0))
    .filter((p) => !needle || p.name.toLowerCase().includes(needle) || (p.name_ar ?? '').includes(q.trim()) || p.codes.some((c: any) => c.barcode === q.trim()))

  const saveLines = async (lines: Array<Record<string, unknown>>) => {
    const r = await rpc('save_count_lines', { p_org: s.org, p_draft: id, p_lines: lines })
    setCounted((c) => {
      const next = { ...c }
      for (const l of r.lines as any[]) next[l.product_id] = l.counted_qty == null ? null : Number(l.counted_qty)
      return next
    })
    return r.lines as Array<{ product_id: string; counted_qty: number | null }>
  }

  /** A scanned or typed code: adds what the code stands for (1, or the carton's units). */
  const addCode = (code: string) => run(async () => {
    let units = 1
    let product: any = products.find((p) => p.codes.some((c: any) => { if (c.barcode === code) { units = Number(c.units); return true } return false }))
    if (!product) {
      const hit = await rpc('find_barcode', { p_org: s.org, p_code: code })
      if (!hit.found) { toast(t('catalog.unknown_code', { code }), 'bad'); return }
      units = Number(hit.units)
      product = { id: hit.product_id, name: hit.name, name_ar: hit.name_ar, unit: hit.unit }
    }
    const [line] = await saveLines([{ product_id: product.id, add: units }])
    // A product from outside the family counted here joins the sheet.
    if (!products.some((p) => p.id === product.id)) draft.reload()
    setLast({ name: nm(product), qty: Number(line.counted_qty ?? 0), unit: product.unit })
  })
  useScanner((code) => { if (!document.querySelector('[role=dialog]')) void addCode(code) }, { enabled: isOpen })

  /** Keeps a typed quantity. An emptied field takes the product back to "left to count". */
  const commit = async (p: any): Promise<boolean> => {
    const text = typed[p.id]
    if (text === undefined) return true
    const value = text.trim() === '' ? null : num(text)
    if (text.trim() !== '' && (value === null || value < 0)) { toast(t('count.bad_qty'), 'bad'); return false }
    const ok = await run(() => saveLines([{ product_id: p.id, counted_qty: value }]))
    if (!ok) return false
    setTyped((x) => { const next = { ...x }; delete next[p.id]; return next })
    return true
  }
  // A picture beside the name helps whoever counts to find the product on the shelf.
  const pics = useHasPictures()
  const focusRow = (i: number) => requestAnimationFrame(() => document.querySelector<HTMLInputElement>(`input[data-count-row="${i}"]`)?.focus())

  if (draft.error) return <Card><Refused error={draft.error} /><div className="p-4 pt-0"><Button variant="ghost" onClick={onClose}>{t('common.back')}</Button></div></Card>
  if (!d) return <Spinner />

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[18px] font-extrabold text-ink">{d.warehouse_name} · {d.family_name ?? t('count.every_product')}</div>
          <div className="text-[13px] text-body">{t('count.sheet_sub')}{d.note ? ` · ${d.note}` : ''}</div>
        </div>
        <Button variant="ghost" onClick={onClose}>{t('count.keep_draft')}</Button>
        {isOpen && <Button variant="ghost" icon={<Trash2 className="h-4 w-4" />} onClick={() => setDiscard(true)}>{t('count.discard')}</Button>}
        {isOpen && s.can('stock.manage') && <Button icon={<ClipboardCheck className="h-4 w-4" />} disabled={done.length === 0} onClick={() => setApply(true)}>{t('count.apply')}</Button>}
      </div>
      {!isOpen && <Note tone="warn">{t('err.count_closed')}</Note>}
      {isOpen && !s.can('stock.manage') && <Note tone="brand">{t('count.apply_by_manager')}</Note>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Stat tone="brand" label={t('count.counted')} value={`${done.length} / ${products.length}`} sub={t('count.left', { n: products.length - done.length })} />
        <Stat label={t('count.gaps')} value={gaps.length} sub={t('count.gaps_sub')} />
        {seeCost
          ? <Stat label={t('count.value_gap')} value={signed(money, valueGap)} sub={t('count.value_gap_sub')} />
          : <Stat label={t('count.scan_title')} value={last ? qty(last.qty, last.unit) : '—'} sub={last ? last.name : t('count.scan_sub')} />}
      </div>
      {last && seeCost && <Note tone="ok">{t('count.last_scan', { product: last.name, n: qty(last.qty, last.unit) })}</Note>}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-3">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
            <input className="input ps-9" placeholder={t('count.search')} value={q} onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.defaultPrevented) return
                e.preventDefault()
                const code = q.trim()
                if (isOpen && code && products.some((p) => p.codes.some((c: any) => c.barcode === code))) { setQ(''); void addCode(code) }
                else if (shown.length > 0) focusRow(0)
              }} />
          </div>
          <Seg value={view} onChange={setView} options={[
            { value: 'left', label: t('count.view_left') }, { value: 'done', label: t('count.view_done') },
            { value: 'gaps', label: t('count.view_gaps') }, { value: 'all', label: t('count.view_all') },
          ]} />
        </div>
        {shown.length === 0 ? (
          <Empty icon={<ScanLine className="h-5 w-5" />} title={view === 'left' && !needle ? t('count.all_counted') : t('stock.none')} sub={isOpen ? t('count.scan_sub') : undefined} />
        ) : (
          <div className="overflow-x-auto" data-scroll="table">
            <table className="w-full sm:min-w-[640px]">
              <thead><tr>
                <th className="th">{t('stock.product')}</th>
                <th className="th text-end">{t('stock.in_system')}</th>
                <th className="th text-end">{t('stock.counted')}</th>
                <th className="th text-end">{t('count.gap')}</th>
                {seeCost && <th className="th hidden text-end md:table-cell">{t('count.value')}</th>}
              </tr></thead>
              <tbody>
                {shown.slice(0, MAX_ROWS).map((p, i) => {
                  const gap = gapOf(p)
                  return (
                    <tr key={p.id} className="row">
                      <td className="td"><div className={cx(pics && 'flex items-center gap-2.5')}>{pics && <Thumb id={p.id} />}<div className="min-w-0"><div className="font-bold">{nm(p)}</div><CodeOf p={p} /></div></div></td>
                      <td className="td num text-end text-body">{qty(p.expected_qty, p.unit)}</td>
                      <td className="td text-end">
                        <input className="input num ms-auto w-20 text-end font-bold sm:w-28" dir="ltr" inputMode="decimal" data-count-row={i} disabled={!isOpen}
                          aria-label={t('count.qty_of', { product: nm(p) })}
                          value={typed[p.id] ?? (p.counted_qty == null ? '' : String(p.counted_qty))}
                          onChange={(e) => setTyped((x) => ({ ...x, [p.id]: e.target.value }))}
                          onBlur={() => { void commit(p) }}
                          onKeyDown={(e) => {
                            if (e.key !== 'Enter' || e.defaultPrevented) return
                            e.preventDefault()
                            void commit(p).then((ok) => { if (ok) focusRow(view === 'left' && typed[p.id]?.trim() ? i : i + 1) })
                          }} />
                      </td>
                      <td className={cx('td num text-end font-bold', gap == null ? 'text-mute' : gap < 0 ? 'text-bad' : gap > 0 ? 'text-ok' : 'text-body')} dir="ltr">
                        {gap == null ? '—' : gap === 0 ? '0' : `${gap > 0 ? '+' : '−'}${qty(Math.abs(gap), p.unit)}`}
                      </td>
                      {seeCost && <td className={cx('td num hidden text-end md:table-cell', gap != null && gap < 0 ? 'text-bad' : 'text-body')}>{gap == null || gap === 0 ? '—' : signed(money, gap * Number(p.cost_price ?? 0))}</td>}
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {shown.length > MAX_ROWS && <div className="border-t border-line p-3 text-center text-[13px] text-body">{t('catalog.more_rows', { n: shown.length - MAX_ROWS })}</div>}
          </div>
        )}
      </Card>
      {apply && <ApplyCount id={id} counted={done.length} left={products.length - done.length} gaps={gaps.length} valueGap={seeCost ? valueGap : null}
        onClose={() => setApply(false)} onDone={onClose} />}
      {discard && (
        <Modal title={t('count.discard')} onClose={() => setDiscard(false)}
          footer={<>
            <Button variant="ghost" onClick={() => setDiscard(false)}>{t('common.cancel')}</Button>
            <Button variant="danger" busy={busy} onClick={() => run(async () => { await rpc('discard_count_draft', { p_org: s.org, p_draft: id }); onClose() }, t('count.discarded'))}>{t('count.discard')}</Button>
          </>}>
          <p className="text-[14px] text-body">{t('count.discard_sub')}</p>
        </Modal>
      )}
    </div>
  )
}

function ApplyCount({ id, counted, left, gaps, valueGap, onClose, onDone }: { id: string; counted: number; left: number; gaps: number; valueGap: number | null; onClose: () => void; onDone: () => void }) {
  const { t, money } = useI18n()
  const s = useSession()
  const toast = useToast()
  const { busy, run } = useAction()
  const [uncounted, setUncounted] = useState<'keep' | 'zero'>('keep')
  const save = () => run(async () => {
    const r = await rpc('apply_count_draft', { p_org: s.org, p_draft: id, p_uncounted: uncounted })
    toast(t('count.applied', { n: r.gaps ?? 0 }))
    onDone()
  })
  return (
    <Modal title={t('count.apply')} sub={t('count.apply_sub')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} onClick={save}>{t('count.apply_confirm')}</Button>
      </>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-btn bg-panel p-3"><div className="text-[11px] font-bold uppercase tracking-wider text-mute">{t('count.counted')}</div><div className="num mt-1 text-[22px] font-extrabold">{counted}</div></div>
          <div className="rounded-btn bg-panel p-3"><div className="text-[11px] font-bold uppercase tracking-wider text-mute">{t('count.gaps')}</div><div className="num mt-1 text-[22px] font-extrabold">{gaps}</div></div>
        </div>
        {valueGap !== null && valueGap !== 0 && <Note tone={valueGap < 0 ? 'warn' : 'brand'}>{t('count.value_gap_note', { value: signed(money, valueGap) })}</Note>}
        {left > 0 && (
          <Field label={t('count.uncounted', { n: left })}>
            <Seg value={uncounted} onChange={setUncounted} options={[{ value: 'keep', label: t('count.uncounted_keep') }, { value: 'zero', label: t('count.uncounted_zero') }]} />
          </Field>
        )}
        {left > 0 && uncounted === 'zero' && <Note tone="warn">{t('count.uncounted_zero_note', { n: left })}</Note>}
      </div>
    </Modal>
  )
}

function PastCount({ count, onClose }: { count: any; onClose: () => void }) {
  const { t, money, qty, nm, date } = useI18n()
  const s = useSession()
  const one = useLoad(() => rpc('get_inventory_count', { p_org: s.org, p_count: count.id }), [s.org, count.id])
  const lines: any[] = one.data?.lines ?? []
  const seeCost = lines.some((l) => l.value != null)
  return (
    <Modal wide title={t('count.past_title', { place: count.warehouse_name })} sub={`${date(count.created_at, true)} · ${count.by_name ?? '—'}`} onClose={onClose}
      footer={<Button variant="ghost" onClick={onClose}>{t('common.back')}</Button>}>
      {one.error ? <Refused error={one.error} /> : one.loading && !one.data ? <Spinner /> : (
        <div className="overflow-x-auto" data-scroll="table">
          <table className="w-full min-w-[540px]">
            <thead><tr>
              <th className="th">{t('stock.product')}</th><th className="th text-end">{t('stock.in_system')}</th>
              <th className="th text-end">{t('stock.counted')}</th><th className="th text-end">{t('count.gap')}</th>
              {seeCost && <th className="th text-end">{t('count.value')}</th>}
            </tr></thead>
            <tbody>
              {lines.map((l) => {
                const gap = Number(l.difference)
                return (
                  <tr key={l.product_id} className="row">
                    <td className="td font-bold">{nm(l)}</td>
                    <td className="td num text-end text-body">{qty(l.expected_qty, l.unit)}</td>
                    <td className="td num text-end">{qty(l.counted_qty, l.unit)}</td>
                    <td className={cx('td num text-end font-bold', gap < 0 ? 'text-bad' : gap > 0 ? 'text-ok' : 'text-body')} dir="ltr">{gap === 0 ? '0' : `${gap > 0 ? '+' : '−'}${qty(Math.abs(gap), l.unit)}`}</td>
                    {seeCost && <td className="td num text-end text-body">{l.value == null || gap === 0 ? '—' : signed(money, Number(l.value))}</td>}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  )
}
