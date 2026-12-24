// Stock and products: what is on the shelves and in the depot, the product list with its three
// prices, counting, labels, imports and the trail of every movement.
// With the stock part switched off for a shop, only the product list remains.
import { useEffect, useRef, useState } from 'react'
import { ArrowLeftRight, Boxes, History, Plus, Search, SlidersHorizontal } from 'lucide-react'
import { newId, rpc } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { useHasPictures } from '../lib/pictures'
import { cleanCode, useScanner } from '../lib/scanner'
import { useSession } from '../lib/session'
import { Badge, Button, Card, Empty, Field, Modal, Note, PageHead, Refused, Seg, Spinner, Stat, cx, useAction, useLoad, useToast } from '../ui/kit'
import { Thumb } from '../ui/ProductPicture'
import { ProductForm, ProductsTab, num } from './Catalog'
import { CountTab } from './stock/Count'
import { ExpiryTab } from './stock/Expiry'
import { LabelsTab } from './stock/Labels'
import { PriceListTab } from './offers/PriceList'
import { PromosTab } from './stock/Promos'
import { ToolsTab } from './stock/Tools'
import { CameraButton } from '../ui/CameraScan'
import { HelpButton } from '../ui/Help'
import type { HelpId } from '../lib/help/topics'

type Tab = 'levels' | 'products' | 'count' | 'moves' | 'labels' | 'pricelist' | 'promos' | 'tools' | 'expiry'
/** The help video of each tab (ui/Help.tsx). */
const HELP_OF: Record<Tab, HelpId> = {
  levels: 'stock', products: 'stock.products', count: 'stock.count', moves: 'stock.moves', labels: 'stock.labels',
  pricelist: 'stock.pricelist', promos: 'stock.promos', tools: 'stock.tools', expiry: 'stock.expiry',
}

export default function Stock() {
  const { t, money, nm } = useI18n()
  const s = useSession()
  const toast = useToast()
  const { run } = useAction()
  const stockOn = s.has('stock')
  const canManage = s.can('catalog.manage')
  const tabs: Array<{ value: Tab; label: string }> = [
    ...(stockOn && s.can('stock.view') ? [{ value: 'levels' as Tab, label: t('stock.tab_levels') }] : []),
    { value: 'products', label: t('stock.tab_products') },
    ...(stockOn && s.can('stock.count') ? [{ value: 'count' as Tab, label: t('stock.tab_count') }] : []),
    ...(stockOn && s.can('stock.view') ? [{ value: 'moves' as Tab, label: t('stock.tab_moves') }] : []),
    ...(stockOn && s.can('stock.view') ? [{ value: 'expiry' as Tab, label: t('stock.tab_expiry') }] : []),
    ...(stockOn ? [{ value: 'labels' as Tab, label: t('stock.tab_labels') }] : []),
    { value: 'pricelist', label: t('offer.tab_pricelist') },
    ...(s.can('promos.manage') ? [{ value: 'promos' as Tab, label: t('promo.tab') }] : []),
    ...(stockOn && canManage ? [{ value: 'tools' as Tab, label: t('stock.tab_tools') }] : []),
  ]
  const [tab, setTab] = useState<Tab>(tabs[0].value)
  const [form, setForm] = useState<null | { product: any; startCode?: string }>(null)
  const [reloadKey, setReloadKey] = useState(0)

  // The till or a delivery met a code no product holds: it sent the reader here to create the product.
  useEffect(() => {
    let code: string | null = null
    try { code = sessionStorage.getItem('hri.scan.new'); if (code !== null) sessionStorage.removeItem('hri.scan.new') } catch { /* no storage: nothing was handed over */ }
    code = code ? cleanCode(code) : null
    if (code && canManage) { setTab('products'); setForm({ product: {}, startCode: code }) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // A scan anywhere on the screen: a known code opens its product, an unknown one starts a new product with it.
  // The count and the labels use the scanner for themselves, and so does any open dialog.
  useScanner((code) => {
    if (document.querySelector('[role=dialog]')) return
    void run(async () => {
      const hit = await rpc('find_barcode', { p_org: s.org, p_code: code })
      if (!hit.found) {
        if (canManage) setForm({ product: {}, startCode: code })
        else toast(t('catalog.unknown_code', { code }), 'bad')
        return
      }
      const rows: any[] = await rpc('list_products', { p_org: s.org, p_search: code, p_include_inactive: true })
      const product = rows.find((p) => p.id === hit.product_id)
      if (product && canManage) setForm({ product })
      else toast(t('catalog.scan_found', { product: nm(hit), price: product ? money(product.price_detail) : '—' }))
    })
  }, { enabled: !form && tab !== 'count' && tab !== 'labels' })

  return (
    // min-w-0: nothing wide inside pushes the page sideways; wide tables scroll in their own box.
    <div className="min-w-0 max-w-full">
      <PageHead kicker={t('stock.kicker')} title={t('nav.stock')} sub={stockOn ? t('stock.sub') : t('stock.sub_products')} help={<><HelpButton id={HELP_OF[tab]} /><CameraButton /></>}
        actions={tabs.length > 1 ? <div className="max-w-full overflow-x-auto"><Seg value={tab} onChange={setTab} options={tabs} /></div> : undefined} />
      {tab === 'levels' && <Levels reloadKey={reloadKey} onNew={() => setForm({ product: {} })} />}
      {tab === 'products' && <ProductsTab reloadKey={reloadKey} />}
      {tab === 'count' && <CountTab />}
      {tab === 'moves' && <Moves />}
      {tab === 'labels' && <LabelsTab />}
      {tab === 'pricelist' && <PriceListTab />}
      {tab === 'promos' && <PromosTab />}
      {tab === 'tools' && <ToolsTab />}
      {tab === 'expiry' && <ExpiryTab />}
      {form && <ProductForm key={form.product.id ?? `new-${form.startCode ?? ''}`} product={form.product} startCode={form.startCode} onClose={() => setForm(null)}
        onSaved={(keep) => { if (!keep) setForm(null); setReloadKey((k) => k + 1) }} />}
    </div>
  )
}

const LEVEL_TONE = { out: 'bad', low: 'warn', ok: 'ok' } as const
type Filter = 'all' | 'low' | 'out'

/** Low where the tills sell it while another place holds the rest: what the till shows, said in words. */
const lowWhereSold = (p: any) => p.level === 'ok' && (p.shop_level === 'low' || p.shop_level === 'out')

function LevelBadge({ p }: { p: any }) {
  const { t, qty } = useI18n()
  if (lowWhereSold(p)) {
    return <Badge tone="warn" className="whitespace-normal">{p.shop_level === 'out' ? t('stock.shop_out', { qty: qty(p.other_qty, p.unit) }) : t('stock.shop_low', { qty: qty(p.other_qty, p.unit) })}</Badge>
  }
  return <Badge tone={LEVEL_TONE[p.level as keyof typeof LEVEL_TONE]}>{t(`stock.level_${p.level}`)}</Badge>
}

function Levels({ reloadKey, onNew }: { reloadKey: number; onNew: () => void }) {
  const { t, money, qty, nm } = useI18n()
  const s = useSession()
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const ov = useLoad(() => rpc('stock_overview', { p_org: s.org, p_search: q || null, p_low_only: filter !== 'all' }), [s.org, q, filter, reloadKey])
  const [adjust, setAdjust] = useState<any | null>(null)
  const [move, setMove] = useState<any | null>(null)
  const [detail, setDetail] = useState<any | null>(null)
  const pics = useHasPictures()
  const d = ov.data
  const all: any[] = d?.products ?? []
  const products = filter === 'out' ? all.filter((p) => p.level === 'out') : all
  const whs: any[] = d?.warehouses ?? []
  const value = all.reduce((n, p) => n + Number(p.stock_value ?? 0), 0)
  const canManage = s.can('stock.manage')
  const seeCost = s.can('cost.view')
  const placeValue = (w: any) => all.reduce((n, p) => n + Math.max(Number(p.stock[w.id] ?? 0), 0) * Number(p.cost_price ?? 0), 0)
  const done = () => { setAdjust(null); setMove(null); setDetail(null); ov.reload() }
  return (
    <>
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {seeCost
          ? <Stat tone="brand" label={t('stock.value')} value={money(value)} sub={whs.length > 1 ? whs.map((w) => `${w.name} ${money(placeValue(w), false)}`).join(' · ') : t('stock.value_sub')} />
          : <Stat tone="brand" label={t('stock.products')} value={all.length} sub={t('stock.products_sub')} />}
        <Stat label={t('stock.low')} value={all.filter((p) => p.level === 'low' || lowWhereSold(p)).length} sub={t('stock.low_sub')} />
        <Stat label={t('stock.out_title')} value={all.filter((p) => p.level === 'out').length} sub={t('stock.out_sub')} />
      </div>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-3">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
            <input className="input ps-9" placeholder={t('stock.search')} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <select className="input w-auto" aria-label={t('stock.state')} value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
            <option value="all">{t('stock.filter_all')}</option>
            <option value="low">{t('stock.only_low')}</option>
            <option value="out">{t('stock.filter_out')}</option>
          </select>
          {s.can('catalog.manage') && <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={onNew}>{t('stock.new_product')}</Button>}
        </div>
        {ov.error ? <Refused error={ov.error} /> : ov.loading && !d ? <Spinner /> : products.length === 0 ? (
          <Empty icon={<Boxes className="h-5 w-5" />} title={t('stock.none')} />
        ) : (
          <div className="overflow-x-auto" data-scroll="table">
            {/* On a phone the places and the value step aside: each place's quantity goes under the name. */}
            <table className="w-full sm:min-w-[720px]">
              <thead><tr>
                <th className="th">{t('stock.product')}</th>
                {whs.map((w) => <th key={w.id} className="th hidden text-end sm:table-cell">{w.name}</th>)}
                <th className="th text-end">{t('stock.total')}</th><th className="th">{t('stock.state')}</th>
                {seeCost && <th className="th hidden text-end md:table-cell">{t('stock.value')}</th>}
                {canManage && <th className="th" />}
              </tr></thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.id} className="row cursor-pointer hover:bg-brand-tint/40" onClick={() => setDetail(p)}>
                    <td className="td"><div className={cx(pics && 'flex items-center gap-2.5')}>{pics && <Thumb id={p.id} />}<div className="min-w-0"><div className="font-bold">{nm(p)}</div><div className="text-[12px] text-body">{p.family_name}{Number(p.min_stock) > 0 ? ` · ${t('stock.min_short', { n: qty(p.min_stock) })}` : ''}</div></div></div>
                      {whs.length > 1 && <div className="text-[12px] text-body sm:hidden">{whs.map((w) => `${w.name} ${qty(p.stock[w.id] ?? 0)}`).join(' · ')}</div>}</td>
                    {whs.map((w) => <td key={w.id} className={cx('td num hidden text-end sm:table-cell', Number(p.stock[w.id] ?? 0) <= 0 && 'text-mute')}>{qty(p.stock[w.id] ?? 0)}</td>)}
                    <td className="td num whitespace-nowrap text-end text-[15px] font-extrabold">{qty(p.stock_total, p.unit)}</td>
                    <td className="td"><LevelBadge p={p} /></td>
                    {seeCost && <td className="td num hidden text-end text-body md:table-cell">{p.stock_value == null ? '—' : money(p.stock_value, false)}</td>}
                    {canManage && <td className="td"><span className="flex justify-end gap-1">
                      <button type="button" title={t('stock.adjust')} aria-label={t('stock.adjust')} className="rounded-btn p-2 text-body hover:bg-brand-tint hover:text-brand" onClick={(e) => { e.stopPropagation(); setAdjust(p) }}><SlidersHorizontal className="h-4 w-4" /></button>
                      {whs.length > 1 && <button type="button" title={t('stock.transfer')} aria-label={t('stock.transfer')} className="rounded-btn p-2 text-body hover:bg-brand-tint hover:text-brand" onClick={(e) => { e.stopPropagation(); setMove(p) }}><ArrowLeftRight className="h-4 w-4" /></button>}
                    </span></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {detail && !adjust && !move && <ProductMoves product={detail} warehouses={whs} onClose={() => setDetail(null)}
        onAdjust={canManage ? () => setAdjust(detail) : undefined} onTransfer={canManage && whs.length > 1 ? () => setMove(detail) : undefined} />}
      {adjust && <AdjustStock product={adjust} warehouses={whs} onClose={() => setAdjust(null)} onDone={done} />}
      {move && <TransferStock product={move} warehouses={whs} onClose={() => setMove(null)} onDone={done} />}
    </>
  )
}

const REASONS = ['count', 'breakage', 'expiry', 'theft'] as const
type Reason = (typeof REASONS)[number]

/** Corrects a quantity. A counting mistake sets the quantity found; breakage, expiry and theft take what was lost out, as a loss. */
function AdjustStock({ product, warehouses, onClose, onDone }: { product: any; warehouses: any[]; onClose: () => void; onDone: () => void }) {
  const { t, money, qty, nm } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [wh, setWh] = useState<string>(warehouses[0]?.id)
  const [reason, setReason] = useState<Reason>('count')
  const [count, setCount] = useState('')
  const [note, setNote] = useState('')
  // One id per opening of this dialog: a double click on Save records one loss, not two.
  const lossId = useRef(newId())
  const current = Number(product.stock[wh] ?? 0)
  const typed = num(count)
  const isLoss = reason !== 'count'
  const valid = typed !== null && (isLoss ? typed > 0 : typed >= 0)
  const tooMuch = isLoss && valid && typed! > current
  const ready = valid && !tooMuch && (isLoss || note.trim().length >= 3)
  const save = () => run(async () => {
    if (isLoss) await rpc('record_stock_loss', { p_org: s.org, p_loss: { client_uuid: lossId.current, warehouse_id: wh, product_id: product.id, qty: typed, reason, note } })
    else await rpc('adjust_stock', { p_org: s.org, p_warehouse: wh, p_product: product.id, p_new_qty: typed, p_note: note })
    onDone()
  }, t('common.saved'))
  return (
    <Modal title={t('stock.adjust')} sub={nm(product)} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!ready} onClick={save}>{t('common.save')}</Button>
      </>}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) void save() }}>
        <button type="submit" className="hidden" tabIndex={-1} aria-hidden />
        {warehouses.length > 1 && <Seg value={wh} onChange={setWh} options={warehouses.map((w) => ({ value: w.id as string, label: w.name }))} />}
        <Field label={t('common.reason')}>
          <select className="input" value={reason} onChange={(e) => { setReason(e.target.value as Reason); setCount('') }}>
            {REASONS.map((r) => <option key={r} value={r}>{t(`reason.${r}`)}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-btn bg-panel p-3"><div className="text-[11px] font-bold uppercase tracking-wider text-mute">{t('stock.in_system')}</div><div className="num mt-1 text-[22px] font-extrabold">{qty(current, product.unit)}</div></div>
          <Field label={isLoss ? t('stock.lost_qty') : t('stock.counted')}><input className="input num text-[20px] font-bold" dir="ltr" inputMode="decimal" autoFocus value={count} onChange={(e) => setCount(e.target.value)} /></Field>
        </div>
        {!isLoss && valid && typed !== current && <Note tone={typed! < current ? 'warn' : 'brand'}>{t('stock.gap', { n: `‎${typed! > current ? '+' : '−'}${qty(Math.abs(typed! - current), product.unit)}` })}</Note>}
        {tooMuch && <Note tone="warn">{t('stock.loss_too_much', { n: qty(current, product.unit) })}</Note>}
        {isLoss && valid && !tooMuch && <Note tone="warn">{product.cost_price != null
          ? t('stock.loss_value', { n: qty(current - typed!, product.unit), value: money(typed! * Number(product.cost_price)) })
          : t('stock.loss_left', { n: qty(current - typed!, product.unit) })}</Note>}
        <Field label={t('common.note')} hint={isLoss ? t('stock.loss_note_hint') : t('stock.adjust_hint')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('stock.adjust_ph')} /></Field>
      </form>
    </Modal>
  )
}

function TransferStock({ product, warehouses, onClose, onDone }: { product: any; warehouses: any[]; onClose: () => void; onDone: () => void }) {
  const { t, qty, nm } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  // Most transfers refill the shop from the depot, so that is the starting direction, unless the depot holds none
  // of it: then from the place that holds the most.
  const held = (w: any) => Number(product.stock[w.id] ?? 0)
  const anyDepot = warehouses.find((w) => w.kind === 'depot' && held(w) > 0)
  const depot = anyDepot ?? [...warehouses].sort((a, b) => held(b) - held(a))[0]
  const [from, setFrom] = useState<string>(depot.id)
  const [to, setTo] = useState<string>((warehouses.find((w) => w.id !== depot.id) ?? warehouses[0]).id)
  const [amount, setAmount] = useState('')
  const value = num(amount) ?? 0
  const available = Number(product.stock[from] ?? 0)
  const ready = value > 0 && value <= available && from !== to
  const pick = (which: 'from' | 'to') => (e: React.ChangeEvent<HTMLSelectElement>) => {
    const v = e.target.value
    if (which === 'from') { setFrom(v); if (v === to) setTo(from) } else { setTo(v); if (v === from) setFrom(to) }
  }
  const save = () => run(async () => {
    await rpc('transfer_stock', { p_org: s.org, p_transfer: { from_warehouse_id: from, to_warehouse_id: to, lines: [{ product_id: product.id, qty: value }] } })
    onDone()
  }, t('stock.transferred'))
  return (
    <Modal title={t('stock.transfer')} sub={nm(product)} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!ready} onClick={save}>{t('stock.transfer_confirm')}</Button>
      </>}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) void save() }}>
        <button type="submit" className="hidden" tabIndex={-1} aria-hidden />
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('stock.from')}><select className="input" value={from} onChange={pick('from')}>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
          <Field label={t('stock.to')}><select className="input" value={to} onChange={pick('to')}>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
        </div>
        <Field label={t('stock.qty')} hint={t('stock.available', { n: qty(available, product.unit) })}>
          <input className="input num text-[20px] font-bold" dir="ltr" inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        {value > available && <Note tone="warn">{t('stock.not_enough')}</Note>}
      </form>
    </Modal>
  )
}

/** One movement line: what happened, how many, why, who, when. */
function MoveRows({ rows, withProduct }: { rows: any[]; withProduct: boolean }) {
  const { t, tt, qty, date, nm } = useI18n()
  return (
    <div className="overflow-x-auto" data-scroll="table">
      {/* On a phone the place and the person go under the kind of movement. */}
      <table className={cx('w-full', withProduct ? 'sm:min-w-[760px]' : 'sm:min-w-[560px]')}>
        <thead><tr>
          <th className="th">{t('common.date')}</th>
          {withProduct && <th className="th">{t('stock.product')}</th>}
          <th className="th">{t('stock.move_kind')}</th><th className="th text-end">{t('stock.qty')}</th>
          <th className="th hidden sm:table-cell">{t('stock.warehouse')}</th><th className="th hidden sm:table-cell">{t('stock.by')}</th>
        </tr></thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.id} className="row">
              <td className="td num text-body sm:whitespace-nowrap">{date(m.created_at, true)}</td>
              {withProduct && <td className="td font-bold">{nm({ name: m.product_name, name_ar: m.product_name_ar })}</td>}
              <td className="td"><Badge tone={m.kind === 'loss' ? 'bad' : Number(m.qty_delta) > 0 ? 'ok' : 'neutral'}>{tt(`move.${m.kind}`, m.kind)}</Badge>
                {m.reason && <span className="ms-1.5 text-[12.5px] font-bold text-body">{tt(`reason.${m.reason}`, m.reason)}</span>}
                {m.note && <div className="mt-0.5 text-[12px] text-body">{m.note}</div>}
                <div className="mt-0.5 text-[12px] text-body sm:hidden">{m.warehouse_name}{m.by_name ? ` · ${m.by_name}` : ''}</div></td>
              <td className={cx('td num whitespace-nowrap text-end font-bold', Number(m.qty_delta) < 0 ? 'text-bad' : 'text-ok')} dir="ltr">{Number(m.qty_delta) > 0 ? '+' : '−'}{qty(Math.abs(Number(m.qty_delta)), m.unit)}</td>
              <td className="td hidden text-body sm:table-cell">{m.warehouse_name}</td>
              <td className="td hidden text-body sm:table-cell">{m.by_name ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Everything that happened to one product, with what each place holds. */
function ProductMoves({ product, warehouses, onClose, onAdjust, onTransfer }: { product: any; warehouses: any[]; onClose: () => void; onAdjust?: () => void; onTransfer?: () => void }) {
  const { t, qty, nm } = useI18n()
  const s = useSession()
  const moves = useLoad(() => rpc('list_stock_movements', { p_org: s.org, p_product: product.id, p_limit: 80 }), [s.org, product.id])
  const rows: any[] = moves.data ?? []
  return (
    <Modal wide title={nm(product)} sub={t('stock.moves_of')} onClose={onClose}
      footer={<>
        {onTransfer && <Button variant="ghost" icon={<ArrowLeftRight className="h-4 w-4" />} onClick={onTransfer}>{t('stock.transfer')}</Button>}
        {onAdjust && <Button variant="soft" icon={<SlidersHorizontal className="h-4 w-4" />} onClick={onAdjust}>{t('stock.adjust')}</Button>}
        <Button variant="ghost" onClick={onClose}>{t('common.back')}</Button>
      </>}>
      <div className="mb-4 flex flex-wrap gap-2">
        {warehouses.map((w) => (
          <div key={w.id} className="min-w-[120px] flex-1 rounded-btn bg-panel p-3">
            <div className="text-[11px] font-bold uppercase tracking-wider text-mute">{w.name}</div>
            <div className="num mt-1 text-[20px] font-extrabold">{qty(product.stock[w.id] ?? 0, product.unit)}</div>
          </div>
        ))}
      </div>
      {moves.error ? <Refused error={moves.error} /> : moves.loading && !moves.data ? <Spinner /> : rows.length === 0
        ? <Empty icon={<History className="h-5 w-5" />} title={t('stock.no_moves')} />
        : <MoveRows rows={rows} withProduct={false} />}
    </Modal>
  )
}

const KINDS = ['opening', 'sale', 'return', 'void', 'purchase', 'supplier_return', 'transfer_in', 'transfer_out', 'adjustment', 'inventory', 'loss'] as const

function Moves() {
  const { t } = useI18n()
  const s = useSession()
  const [kind, setKind] = useState('')
  const [wh, setWh] = useState('')
  const moves = useLoad(() => rpc('list_stock_movements', { p_org: s.org, p_limit: 200, p_warehouse: wh || null, p_kind: kind || null }), [s.org, kind, wh])
  const rows: any[] = moves.data ?? []
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-line p-3">
        <select className="input w-auto" aria-label={t('stock.move_kind')} value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">{t('stock.all_moves')}</option>
          {KINDS.map((k) => <option key={k} value={k}>{t(`move.${k}`)}</option>)}
        </select>
        {s.m.warehouses.length > 1 && (
          <select className="input w-auto" aria-label={t('stock.warehouse')} value={wh} onChange={(e) => setWh(e.target.value)}>
            <option value="">{t('stock.all_places')}</option>
            {s.m.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        )}
      </div>
      {moves.error ? <Refused error={moves.error} /> : moves.loading && !moves.data ? <Spinner /> : rows.length === 0
        ? <Empty icon={<History className="h-5 w-5" />} title={t('stock.no_moves')} />
        : <MoveRows rows={rows} withProduct />}
    </Card>
  )
}
