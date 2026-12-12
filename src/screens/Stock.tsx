// Stock: what is on the shelves and in the depot, the product list with its
// three prices, deliveries from suppliers, and the trail of every movement.
import { useState } from 'react'
import { ArrowLeftRight, Boxes, PackagePlus, Plus, Search, SlidersHorizontal } from 'lucide-react'
import { rpc } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import { Badge, Button, Card, Empty, Field, Modal, Note, PageHead, Refused, Seg, Spinner, Stat, Toggle, cx, useAction, useLoad } from '../ui/kit'
import { ProductForm, ProductsTab, PurchasesTab } from './Catalog'

type Tab = 'levels' | 'products' | 'purchases' | 'moves'

export default function Stock() {
  const { t } = useI18n()
  const s = useSession()
  const [tab, setTab] = useState<Tab>('levels')
  const tabs: Array<{ value: Tab; label: string }> = [
    { value: 'levels', label: t('stock.tab_levels') },
    { value: 'products', label: t('stock.tab_products') },
    ...(s.can('purchases.manage') ? [{ value: 'purchases' as Tab, label: t('stock.tab_purchases') }] : []),
    { value: 'moves', label: t('stock.tab_moves') },
  ]
  return (
    <div>
      <PageHead kicker={t('stock.kicker')} title={t('nav.stock')} sub={t('stock.sub')} actions={<Seg value={tab} onChange={setTab} options={tabs} />} />
      {tab === 'levels' && <Levels />}
      {tab === 'products' && <ProductsTab />}
      {tab === 'purchases' && <PurchasesTab />}
      {tab === 'moves' && <Moves />}
    </div>
  )
}

const LEVEL_TONE = { out: 'bad', low: 'warn', ok: 'ok' } as const

function Levels() {
  const { t, money, qty, nm } = useI18n()
  const s = useSession()
  const [q, setQ] = useState('')
  const [low, setLow] = useState(false)
  const ov = useLoad(() => rpc('stock_overview', { p_org: s.org, p_search: q || null, p_low_only: low }), [s.org, q, low])
  const [adjust, setAdjust] = useState<any | null>(null)
  const [move, setMove] = useState<any | null>(null)
  const [create, setCreate] = useState(false)
  const d = ov.data
  const products: any[] = d?.products ?? []
  const whs: any[] = d?.warehouses ?? []
  const value = products.reduce((n, p) => n + Number(p.stock_value ?? 0), 0)
  const canManage = s.can('stock.manage')
  return (
    <>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        {s.can('cost.view')
          ? <Stat tone="brand" label={t('stock.value')} value={money(value)} sub={t('stock.value_sub')} />
          : <Stat tone="brand" label={t('stock.products')} value={products.length} sub={t('stock.products_sub')} />}
        <Stat label={t('stock.low')} value={products.filter((p) => p.level === 'low').length} sub={t('stock.low_sub')} />
        <Stat label={t('stock.out_title')} value={products.filter((p) => p.level === 'out').length} sub={t('stock.out_sub')} />
      </div>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-3">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
            <input className="input ps-9" placeholder={t('stock.search')} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-[13.5px] font-bold text-body"><Toggle on={low} onChange={setLow} label={t('stock.only_low')} />{t('stock.only_low')}</label>
          {s.can('catalog.manage') && <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setCreate(true)}>{t('stock.new_product')}</Button>}
        </div>
        {ov.error ? <Refused error={ov.error} /> : ov.loading && !d ? <Spinner /> : products.length === 0 ? (
          <Empty icon={<Boxes className="h-5 w-5" />} title={t('stock.none')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead><tr>
                <th className="th">{t('stock.product')}</th>
                {whs.map((w) => <th key={w.id} className="th text-end">{w.name}</th>)}
                <th className="th text-end">{t('stock.total')}</th><th className="th">{t('stock.state')}</th>
                {s.can('cost.view') && <th className="th text-end">{t('stock.value')}</th>}
                {canManage && <th className="th" />}
              </tr></thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.id} className="row">
                    <td className="td"><div className="font-bold">{nm(p)}</div><div className="text-[12px] text-body">{p.family_name}</div></td>
                    {whs.map((w) => <td key={w.id} className={cx('td num text-end', Number(p.stock[w.id] ?? 0) <= 0 && 'text-mute')}>{qty(p.stock[w.id] ?? 0)}</td>)}
                    <td className="td num text-end text-[15px] font-extrabold">{qty(p.stock_total, p.unit)}</td>
                    <td className="td"><Badge tone={LEVEL_TONE[p.level as keyof typeof LEVEL_TONE]}>{t(`stock.level_${p.level}`)}</Badge></td>
                    {s.can('cost.view') && <td className="td num text-end text-body">{p.stock_value == null ? '—' : money(p.stock_value, false)}</td>}
                    {canManage && <td className="td"><span className="flex justify-end gap-1">
                      <button type="button" title={t('stock.adjust')} aria-label={t('stock.adjust')} className="rounded-btn p-2 text-body hover:bg-brand-tint hover:text-brand" onClick={() => setAdjust(p)}><SlidersHorizontal className="h-4 w-4" /></button>
                      {whs.length > 1 && <button type="button" title={t('stock.transfer')} aria-label={t('stock.transfer')} className="rounded-btn p-2 text-body hover:bg-brand-tint hover:text-brand" onClick={() => setMove(p)}><ArrowLeftRight className="h-4 w-4" /></button>}
                    </span></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {adjust && <AdjustStock product={adjust} warehouses={whs} onClose={() => setAdjust(null)} onDone={() => { setAdjust(null); ov.reload() }} />}
      {move && <TransferStock product={move} warehouses={whs} onClose={() => setMove(null)} onDone={() => { setMove(null); ov.reload() }} />}
      {create && <ProductForm product={{}} onClose={() => setCreate(false)} onSaved={() => { setCreate(false); ov.reload() }} />}
    </>
  )
}

function AdjustStock({ product, warehouses, onClose, onDone }: { product: any; warehouses: any[]; onClose: () => void; onDone: () => void }) {
  const { t, qty, nm } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [wh, setWh] = useState<string>(warehouses[0]?.id)
  const [count, setCount] = useState('')
  const [note, setNote] = useState('')
  const current = Number(product.stock[wh] ?? 0)
  const next = count === '' ? null : Number(count.replace(',', '.'))
  const valid = next !== null && !Number.isNaN(next) && next >= 0
  return (
    <Modal title={t('stock.adjust')} sub={nm(product)} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!valid || note.trim().length < 3} onClick={() => run(async () => {
          await rpc('adjust_stock', { p_org: s.org, p_warehouse: wh, p_product: product.id, p_new_qty: next, p_note: note })
          onDone()
        }, t('common.saved'))}>{t('common.save')}</Button>
      </>}>
      <div className="space-y-4">
        {warehouses.length > 1 && <Seg value={wh} onChange={setWh} options={warehouses.map((w) => ({ value: w.id as string, label: w.name }))} />}
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-btn bg-panel p-3"><div className="text-[11px] font-bold uppercase tracking-wider text-mute">{t('stock.in_system')}</div><div className="num mt-1 text-[22px] font-extrabold">{qty(current, product.unit)}</div></div>
          <Field label={t('stock.counted')}><input className="input num text-[20px] font-bold" dir="ltr" inputMode="decimal" autoFocus value={count} onChange={(e) => setCount(e.target.value)} /></Field>
        </div>
        {valid && next !== current && <Note tone={next! < current ? 'warn' : 'brand'}>{t('stock.gap', { n: `\u200E${next! > current ? '+' : '−'}${qty(Math.abs(next! - current), product.unit)}` })}</Note>}
        <Field label={t('common.reason')} hint={t('stock.adjust_hint')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('stock.adjust_ph')} /></Field>
      </div>
    </Modal>
  )
}

function TransferStock({ product, warehouses, onClose, onDone }: { product: any; warehouses: any[]; onClose: () => void; onDone: () => void }) {
  const { t, qty, nm } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  // Most transfers refill the shop from the depot, so that is the starting direction.
  const depot = warehouses.find((w) => w.kind === 'depot') ?? warehouses[0]
  const [from, setFrom] = useState<string>(depot.id)
  const [to, setTo] = useState<string>((warehouses.find((w) => w.id !== depot.id) ?? warehouses[0]).id)
  const [amount, setAmount] = useState('')
  const value = Number(amount.replace(',', '.')) || 0
  const available = Number(product.stock[from] ?? 0)
  const pick = (which: 'from' | 'to') => (e: React.ChangeEvent<HTMLSelectElement>) => {
    const v = e.target.value
    if (which === 'from') { setFrom(v); if (v === to) setTo(from) } else { setTo(v); if (v === from) setFrom(to) }
  }
  return (
    <Modal title={t('stock.transfer')} sub={nm(product)} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} icon={<ArrowLeftRight className="h-4 w-4" />} disabled={value <= 0 || from === to} onClick={() => run(async () => {
          await rpc('transfer_stock', { p_org: s.org, p_transfer: { from_warehouse_id: from, to_warehouse_id: to, lines: [{ product_id: product.id, qty: value }] } })
          onDone()
        }, t('stock.transferred'))}>{t('stock.transfer_confirm')}</Button>
      </>}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('stock.from')} hint={t('stock.available', { n: qty(available, product.unit) })}>
            <select className="input" value={from} onChange={pick('from')}>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
          </Field>
          <Field label={t('stock.to')}>
            <select className="input" value={to} onChange={pick('to')}>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
          </Field>
        </div>
        <Field label={t('stock.qty')}><input className="input num text-[20px] font-bold" dir="ltr" inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        {value > available && !s.m.settings.allow_negative_stock && <Note tone="bad">{t('stock.not_enough')}</Note>}
      </div>
    </Modal>
  )
}

function Moves() {
  const { t, tt, qty, date } = useI18n()
  const s = useSession()
  const list = useLoad(() => rpc('list_stock_movements', { p_org: s.org, p_limit: 120 }), [s.org])
  const rows: any[] = list.data ?? []
  return (
    <Card className="overflow-hidden">
      {list.error ? <Refused error={list.error} /> : list.loading && !list.data ? <Spinner /> : rows.length === 0 ? <Empty icon={<PackagePlus className="h-5 w-5" />} title={t('stock.no_moves')} /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px]">
            <thead><tr><th className="th">{t('common.date')}</th><th className="th">{t('stock.product')}</th><th className="th">{t('stock.warehouse')}</th><th className="th">{t('stock.move_kind')}</th><th className="th text-end">{t('stock.qty')}</th><th className="th">{t('stock.by')}</th></tr></thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id} className="row">
                  <td className="td num text-body">{date(m.created_at, true)}</td>
                  <td className="td font-semibold">{m.product_name}</td>
                  <td className="td text-body">{m.warehouse_name}</td>
                  <td className="td"><Badge tone={m.kind === 'adjustment' || m.kind === 'inventory' ? 'warn' : m.qty_delta > 0 ? 'brand' : 'neutral'}>{tt(`move.${m.kind}`, m.kind)}</Badge>{m.note ? <span className="ms-2 text-[12.5px] text-body">{m.note}</span> : null}</td>
                  <td className={cx('td num text-end font-bold', m.qty_delta > 0 ? 'text-ok' : 'text-ink')} dir="ltr">{m.qty_delta > 0 ? '+' : '−'}{qty(Math.abs(m.qty_delta))}</td>
                  <td className="td text-body">{m.by_name ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
