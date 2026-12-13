// Achats › Commandes: what to order from a supplier, proposed by the program from the alert levels and the pace of
// the last 4 weeks' sales, changed by the person and saved as an order (BC-2026-0001); printed on A4 or handed to
// WhatsApp (the person presses send there); received through the usual delivery form, filled with what was ordered,
// in one or several deliveries; closed when the rest will not come. The database checks every step
// (see 20261213000500_reorder.sql).
import { useMemo, useRef, useState } from 'react'
import { ClipboardList, MessageCircle, PackageCheck, Pencil, Plus, Printer, Search, Trash2, TriangleAlert, Truck, X } from 'lucide-react'
import { newId, rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Badge, Button, Card, Empty, Field, Modal, Note, Refused, Seg, Spinner, Toggle, cx, useAction, useLoad, useToast } from '../../ui/kit'
import { hasPhone } from '../customers/text'
import { OfferPrint, usePaperPrint } from '../offers/paper'
import { paperDate } from '../offers/model'
import { waLink } from '../reports/text'
import { orderQtyText, orderText } from './orderText'
import { ReceiveForm, fillLine, type Draft } from './Receive'
import { cents, emptyCheque, isoDay, num } from './shared'

export type OrderStatus = 'draft' | 'sent' | 'partial' | 'received' | 'cancelled'
const TONES: Record<OrderStatus, 'neutral' | 'brand' | 'warn' | 'ok' | 'bad'> = { draft: 'neutral', sent: 'brand', partial: 'warn', received: 'ok', cancelled: 'bad' }
const FILTERS = ['open', 'all'] as const
const DAYS_KEY = 'hri.buy.order_days'

export function OrderBadge({ status, short }: { status: OrderStatus; short?: boolean }) {
  const { t } = useI18n()
  return <Badge tone={short ? 'warn' : TONES[status] ?? 'neutral'}>{short ? t('reorder.closed_short') : t(`reorder.status.${status}`)}</Badge>
}

const readDays = () => {
  try { const v = Number(localStorage.getItem(DAYS_KEY)); return Number.isInteger(v) && v >= 1 && v <= 120 ? String(v) : '7' } catch { return '7' }
}

export function OrdersTab({ suppliers, version, onChanged }: { suppliers: any[]; version: number; onChanged: () => void }) {
  const { t, money, date } = useI18n()
  const s = useSession()
  const toast = useToast()
  const [supplier, setSupplier] = useState('')
  const [daysText, setDaysText] = useState(readDays)
  const dn = num(daysText)
  const days = dn !== null && Number.isInteger(dn) && dn >= 1 && dn <= 120 ? dn : null
  const setDays = (v: string) => {
    setDaysText(v)
    const n = num(v)
    if (n !== null && Number.isInteger(n) && n >= 1 && n <= 120) try { localStorage.setItem(DAYS_KEY, String(n)) } catch { /* kept for this screen only */ }
  }
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('open')
  const [tick, setTick] = useState(0)
  const overview = useLoad(() => rpc('reorder_overview', { p_org: s.org, p_days: days ?? 7 }), [s.org, days, version, tick])
  const list = useLoad(() => rpc('list_supplier_orders', { p_org: s.org, p_filter: { status: filter === 'all' ? null : 'open' } }), [s.org, filter, version, tick])
  const [open, setOpen] = useState<string | null>(null)
  const [edit, setEdit] = useState<any | null>(null)
  const [receive, setReceive] = useState<any | null>(null)
  const changed = () => { setTick((x) => x + 1); onChanged() }
  const ov = overview.data
  const rows: any[] = list.data ?? []
  const pick: any[] = (ov?.suppliers ?? []).filter((x: any) => x.is_active)
  const toOrder = pick.filter((x) => Number(x.suggested) > 0)
  return (
    <div className="space-y-4">
      <Card className="overflow-hidden" >
        <div className="border-b border-line px-4 py-3">
          <h2 className="text-[15px] font-extrabold text-ink">{t('reorder.prepare')}</h2>
          <p className="text-[13px] text-body">{t('reorder.prepare_sub')}</p>
        </div>
        <div className="flex flex-wrap items-end gap-3 p-4" data-testid="order-pick">
          <Field label={t('purchases.supplier')} className="min-w-[220px] flex-1">
            <select className="input" value={supplier} onChange={(e) => setSupplier(e.target.value)} aria-label={t('reorder.choose_supplier')}>
              <option value="">{t('reorder.choose_supplier')}</option>
              {pick.map((x) => (
                <option key={x.id} value={x.id}>{Number(x.suggested) > 0 ? t('reorder.supplier_option', { name: x.name, n: Number(x.suggested) }) : x.name}</option>
              ))}
            </select>
          </Field>
          <Field label={t('reorder.days')} hint={t('reorder.days_hint')} className="w-[160px]">
            <input className="input num" dir="ltr" inputMode="numeric" value={daysText} onChange={(e) => setDays(e.target.value)} aria-label={t('reorder.days')} />
          </Field>
        </div>
        {days === null && <div className="px-4 pb-4"><Note tone="warn">{t('reorder.days_bad')}</Note></div>}
        {!supplier && ov && (
          <div className="space-y-2 px-4 pb-4">
            {toOrder.length === 0 ? <p className="text-[13.5px] text-body">{t('reorder.nothing_to_order')}</p> : (
              <div className="flex flex-wrap gap-2">
                {toOrder.map((x) => (
                  <button key={x.id} type="button" data-supplier-chip={x.id} onClick={() => setSupplier(x.id)}
                    className="inline-flex items-center gap-2 rounded-btn border border-line bg-white px-3 py-2 text-start text-[13.5px] font-bold text-ink shadow-card hover:border-brand hover:text-brand">
                    <ClipboardList className="h-4 w-4 shrink-0 text-brand" />
                    <span>{x.name}</span>
                    <span className="num rounded-[6px] bg-brand-tint px-1.5 text-[12px] text-brand">{t('reorder.n_products', { n: Number(x.suggested) })}</span>
                    {Number(x.alert) > 0 && <span className="num rounded-[6px] bg-warn-tint px-1.5 text-[12px] text-warn">{t('reorder.n_alert', { n: Number(x.alert) })}</span>}
                  </button>
                ))}
              </div>
            )}
            {Number(ov.no_supplier) > 0 && <p className="text-[12.5px] text-body" data-no-supplier>{t('reorder.no_supplier_note', { n: Number(ov.no_supplier) })}</p>}
          </div>
        )}
        {supplier && days !== null && (
          <div className="border-t border-line p-4">
            <OrderEditor key={`${supplier}-${days}`} supplierId={supplier} days={days} onCancel={() => setSupplier('')}
              onSaved={(o) => { setSupplier(''); changed(); setOpen(o.id); toast(t('reorder.saved', { number: o.number })) }} />
          </div>
        )}
      </Card>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          <h2 className="flex-1 text-[15px] font-extrabold text-ink">{t('reorder.orders')}</h2>
          <Seg value={filter} onChange={setFilter} options={FILTERS.map((f) => ({ value: f, label: t(`reorder.filter_${f}`) }))} />
        </div>
        {list.error ? <Refused error={list.error} /> : list.loading && !list.data ? <Spinner /> : rows.length === 0 ? (
          <Empty icon={<ClipboardList className="h-5 w-5" />} title={t('reorder.none')} sub={t('reorder.none_sub')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px]">
              <thead><tr>
                <th className="th">{t('reorder.number')}</th><th className="th">{t('common.date')}</th><th className="th">{t('purchases.supplier')}</th>
                <th className="th">{t('reorder.state')}</th><th className="th text-end">{t('reorder.lines_col')}</th><th className="th text-end">{t('reorder.estimate')}</th>
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} data-order={r.number} className="row cursor-pointer hover:bg-brand-tint/40" onClick={() => setOpen(r.id)}>
                    <td className="td num font-bold" dir="ltr">{r.number}</td>
                    <td className="td num text-body">{date(r.created_at)}</td>
                    <td className="td">{r.supplier_name}</td>
                    <td className="td"><OrderBadge status={r.status} short={r.closed_short} /></td>
                    <td className="td num text-end">{r.lines}</td>
                    <td className="td num text-end font-bold">{money(r.total, false)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {open && !edit && !receive && (
        <OrderModal id={open} onClose={() => setOpen(null)} onChanged={changed} onEdit={setEdit} onReceive={setReceive} />
      )}
      {edit && (
        <Modal wide title={t('reorder.edit_title', { number: edit.number })} sub={edit.supplier?.name} onClose={() => setEdit(null)}>
          <OrderEditor supplierId={edit.supplier.id} days={edit.days_cover ?? days ?? 7} order={edit} onCancel={() => setEdit(null)}
            onSaved={(o) => { setEdit(null); changed(); toast(t('reorder.saved', { number: o.number })) }} />
        </Modal>
      )}
      {receive && (
        <ReceiveForm suppliers={suppliers} draft={receiveDraft(receive, s.m.warehouses)} orderId={receive.id}
          title={t('reorder.receive_title', { number: receive.number })}
          onClose={() => setReceive(null)}
          onDone={() => { setReceive(null); changed(); toast(t('reorder.received')) }} />
      )}
    </div>
  )
}

/** The delivery form, filled with what is still to come on the order: by the pack when whole packs are left. */
export function receiveDraft(o: any, warehouses: Array<{ id: string; kind?: string }>): Draft {
  const wh = (warehouses.find((w) => w.kind === 'depot') ?? warehouses[0])?.id ?? ''
  const lines = (o.lines as any[]).filter((l) => Number(l.missing) > 0).map((l) => {
    const left = Number(l.missing)
    const units = Number(l.pack_units ?? 0)
    const packs = units > 0 ? left / units : 0
    const byPack = !!l.packaging_id && units > 0 && Math.abs(packs - Math.round(packs)) < 1e-9
    return fillLine({
      pid: l.product_id, pack: byPack ? l.packaging_id : '', qty: String(byPack ? Math.round(packs) : left),
      cost: Number(l.unit_cost) > 0 ? String(cents(Number(l.unit_cost) * (byPack ? units : 1))) : '',
    })
  })
  return {
    supplier: o.supplier.id, newName: '', wh, doc: '', docDate: isoDay(), term: '0', dueDate: '', lines,
    paid: '', method: 'cash', cheque: emptyCheque(), note: o.number, ht: false, remise: '', remiseIn: 'pct', paper: '',
  }
}

// ───────── Making or changing an order ─────────
interface EdLine { key: string; pid: string; pack: string; qty: string; cost: number }

function OrderEditor({ supplierId, days, order, onCancel, onSaved }: {
  supplierId: string; days: number; order?: any; onCancel: () => void; onSaved: (o: any) => void
}) {
  const { t, money, nm, qty } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const sug = useLoad(() => rpc('reorder_suggest', { p_org: s.org, p_supplier: supplierId, p_days: days }), [s.org, supplierId, days])
  const prods = useLoad(() => rpc('purchase_products', { p_org: s.org }), [s.org])
  const products: any[] = prods.data ?? []
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products])
  const info = useMemo(() => new Map(((sug.data?.lines ?? []) as any[]).map((l) => [l.product_id, l])), [sug.data])
  const [lines, setLines] = useState<EdLine[] | null>(() => order ? (order.lines as any[]).map((l) => ({
    key: newId(), pid: l.product_id, pack: l.packaging_id ?? '', qty: String(Number(l.packaging_id ? l.packs : l.qty)), cost: Number(l.unit_cost),
  })) : null)
  // A new order starts from the suggestion, once it is in.
  if (lines === null && sug.data) {
    setLines(((sug.data.lines ?? []) as any[]).filter((l) => l.suggested).map((l) => ({
      key: newId(), pid: l.product_id, pack: l.pack?.id ?? '', qty: String(Number(l.pack ? l.packs : l.qty)), cost: Number(l.unit_cost),
    })))
  }
  const [note, setNote] = useState<string>(order?.note ?? '')
  const [wanted, setWanted] = useState<string>(order?.wanted_date ?? '')
  const [prices, setPrices] = useState<boolean>(order?.show_prices ?? false)
  const [q, setQ] = useState('')
  const [clientId] = useState(newId)
  const sending = useRef(false)

  const packOf = (l: EdLine) => (l.pack ? byId.get(l.pid)?.packagings.find((k: any) => k.id === l.pack) : null)
  const unitsOf = (l: EdLine) => Number(packOf(l)?.units ?? 1)
  const baseQty = (l: EdLine) => (num(l.qty) ?? 0) * unitsOf(l)
  const amount = (l: EdLine) => cents(baseQty(l) * l.cost)
  const total = cents((lines ?? []).reduce((n, l) => n + amount(l), 0))
  const set = (key: string, patch: Partial<EdLine>) => setLines((x) => (x ?? []).map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const changePack = (l: EdLine, pack: string) => {
    const from = unitsOf(l)
    const to = pack ? Number(byId.get(l.pid)?.packagings.find((k: any) => k.id === pack)?.units ?? 1) : 1
    const base = (num(l.qty) ?? 0) * from
    set(l.key, { pack, qty: String(to > 1 ? Math.max(Math.ceil(base / to - 1e-9), 1) : Math.round(base * 1000) / 1000) })
  }
  const add = (p: any) => {
    setQ('')
    setLines((x) => {
      const list = x ?? []
      if (list.some((l) => l.pid === p.id)) return list
      const sl = info.get(p.id)
      const pack = sl?.pack?.id ?? ''
      const cost = Number(sl?.unit_cost ?? p.last_cost ?? p.cost_price ?? 0)
      return [...list, { key: newId(), pid: p.id, pack, qty: '1', cost }]
    })
  }
  const needle = q.trim().toLowerCase()
  const matches = needle.length === 0 ? [] : products.filter((p) => p.name.toLowerCase().includes(needle) || (p.name_ar ?? '').includes(q.trim())
    || p.barcodes.some((b: string) => b.startsWith(needle))).slice(0, 8)
  // The supplier's other products, one tap away.
  const others = ((sug.data?.lines ?? []) as any[]).filter((l) => !(lines ?? []).some((x) => x.pid === l.product_id))
  const bad = (lines ?? []).some((l) => !((num(l.qty) ?? 0) > 0))
  const today = isoDay()
  const ready = !!lines && lines.length > 0 && !bad && (!wanted || wanted >= today || wanted === order?.wanted_date)

  const save = () => {
    if (!lines || sending.current || !ready) return
    sending.current = true
    run(() => rpc('save_supplier_order', { p_org: s.org, p_order: {
      ...(order ? { id: order.id } : { client_uuid: clientId }),
      supplier_id: supplierId, note: note.trim() || null, wanted_date: wanted || null, days_cover: days, show_prices: prices,
      lines: lines.map((l) => (l.pack ? { product_id: l.pid, packaging_id: l.pack, packs: num(l.qty), unit_cost: l.cost } : { product_id: l.pid, qty: num(l.qty), unit_cost: l.cost })),
    } })).then((o) => { if (o) onSaved(o) }).finally(() => { sending.current = false })
  }

  if (sug.error) return <Refused error={sug.error} />
  if (!lines || !prods.data) return <Spinner />
  return (
    <div className="space-y-4" data-testid="order-editor">
      {lines.length === 0 && <Note tone="brand">{t('reorder.nothing_for_supplier')}</Note>}
      <div className="space-y-2">
        {lines.map((l) => {
          const p = byId.get(l.pid)
          const i = info.get(l.pid)
          if (!p) return null
          return (
            <div key={l.key} className="rounded-btn border border-line p-3" data-order-line={p.name}>
              <div className="flex flex-wrap items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] font-bold text-ink">{nm(p)}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-body" data-line-info>
                    <span>{t('reorder.stock_now', { qty: qty(i?.stock ?? p.stock, p.unit) })}</span>
                    {i && <span>{Number(i.per_week) > 0 ? t('reorder.per_week', { qty: qty(i.per_week, p.unit) }) : t('reorder.no_sales')}</span>}
                    {i && Number(i.on_order) > 0 && <span>{t('reorder.on_order', { qty: qty(i.on_order, p.unit) })}</span>}
                    <span>{t('reorder.last_price', { price: money(l.cost) })}</span>
                  </div>
                </div>
                {i?.suggested && (i.alert
                  ? <Badge tone="warn">{t('reorder.why_alert', { min: qty(i.min_stock, p.unit) })}</Badge>
                  : <Badge tone="brand">{t('reorder.why_pace', { days: Number(i.days_left ?? 0) })}</Badge>)}
                <button type="button" aria-label={t('common.remove')} className="rounded-btn p-1.5 text-body hover:bg-bad-tint hover:text-bad"
                  onClick={() => setLines((x) => (x ?? []).filter((y) => y.key !== l.key))}><Trash2 className="h-4 w-4" /></button>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-[1fr_120px_140px]">
                <select className="input" aria-label={t('purchases.unit_or_pack')} value={l.pack} onChange={(e) => changePack(l, e.target.value)}>
                  <option value="">{t(`unit.${p.unit}`)}</option>
                  {(p.packagings as any[]).map((k) => <option key={k.id} value={k.id}>{t('purchases.pack_of', { pack: nm(k), n: Number(k.units) })}</option>)}
                </select>
                <input className="input num" dir="ltr" inputMode="decimal" aria-label={t('reorder.qty_of', { name: p.name })} value={l.qty}
                  onChange={(e) => set(l.key, { qty: e.target.value })} />
                <div className="num col-span-2 self-center text-end text-[15px] font-extrabold sm:col-span-1" data-amount>{money(amount(l))}</div>
              </div>
              {l.pack && (num(l.qty) ?? 0) > 0 && <div className="mt-1 text-[12px] text-body" data-units>{t('reorder.units_total', { qty: qty(baseQty(l), p.unit) })}</div>}
              {!((num(l.qty) ?? 0) > 0) && <p className="mt-1 text-[12.5px] font-bold text-bad">{t('reorder.qty_needed')}</p>}
            </div>
          )
        })}
      </div>

      <div className="space-y-2">
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
          <input className="input ps-9" placeholder={t('reorder.add_product')} aria-label={t('reorder.add_product')} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {matches.length > 0 && (
          <div className="flex flex-col divide-y divide-line overflow-hidden rounded-btn border border-line">
            {matches.map((p) => (
              <button key={p.id} type="button" onClick={() => add(p)} className="flex items-center gap-2 px-3 py-2 text-start hover:bg-brand-tint/40" data-add={p.name}>
                <Plus className="h-4 w-4 shrink-0 text-brand" /><span className="min-w-0 flex-1 truncate text-[14px] font-bold">{nm(p)}</span>
                <span className="text-[12px] text-body">{t('reorder.stock_now', { qty: qty(p.stock, p.unit) })}</span>
              </button>
            ))}
          </div>
        )}
        {needle.length > 1 && matches.length === 0 && <p className="text-[13px] text-body">{t('purchases.no_match')}</p>}
        {others.length > 0 && (
          <div>
            <div className="mb-1 text-[12px] font-bold text-mute">{t('reorder.others')}</div>
            <div className="flex flex-wrap gap-1.5">
              {others.slice(0, 24).map((o) => {
                const p = byId.get(o.product_id)
                return p ? (
                  <button key={o.product_id} type="button" onClick={() => add(p)} data-other={p.name}
                    className="inline-flex items-center gap-1 rounded-btn border border-line px-2 py-1 text-[12.5px] font-bold text-body hover:border-brand hover:text-brand">
                    <Plus className="h-3.5 w-3.5" />{nm(p)}
                  </button>
                ) : null
              })}
            </div>
          </div>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('reorder.wanted')}><input className="input" type="date" dir="ltr" min={today} value={wanted} onChange={(e) => setWanted(e.target.value)} aria-label={t('reorder.wanted')} /></Field>
        <Field label={t('common.note')} className="sm:col-span-2"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} aria-label={t('common.note')} /></Field>
      </div>
      <label className="flex items-center gap-2 text-[13.5px] font-bold text-body"><Toggle on={prices} onChange={setPrices} label={t('reorder.show_prices')} />{t('reorder.show_prices')}</label>
      {wanted && wanted < today && wanted !== order?.wanted_date && <Note tone="warn">{t('err.order_date_past')}</Note>}
      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <div className="me-auto text-[14px] text-body">{t('reorder.estimate')} <b className="num text-[17px] text-ink" data-total>{money(total)}</b></div>
        <Button variant="ghost" onClick={onCancel}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!ready} onClick={save} icon={<ClipboardList className="h-4 w-4" />}>{order ? t('reorder.save_changes') : t('reorder.save')}</Button>
      </div>
    </div>
  )
}

// ───────── One order ─────────
function OrderModal({ id, onClose, onChanged, onEdit, onReceive }: {
  id: string; onClose: () => void; onChanged: () => void; onEdit: (o: any) => void; onReceive: (o: any) => void
}) {
  const { t, lang, date, qty, nm } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const load = useLoad(() => rpc('get_supplier_order', { p_org: s.org, p_order: id }), [s.org, id])
  const [prices, setPrices] = useState<boolean | null>(null)
  const [cancel, setCancel] = useState(false)
  usePaperPrint()
  const o = load.data
  const status = o?.status as OrderStatus | undefined
  const showPrices = prices ?? !!o?.show_prices
  const sendable = status === 'draft' || status === 'sent'
  const act = (fn: () => Promise<unknown>, ok?: string) => run(async () => { await fn(); load.reload(); onChanged() }, ok)
  const markSent = (via: 'print' | 'whatsapp') => {
    if (status === 'draft') void act(() => rpc('mark_order_sent', { p_org: s.org, p_order: id, p_via: via }), t('reorder.marked_sent'))
  }
  const text = o ? orderText(o, lang, showPrices) : ''
  const phone = o?.supplier?.phone
  return (
    <Modal wide title={o ? `${t('reorder.paper_title')} ${o.number}` : t('reorder.paper_title')} sub={o ? <OrderBadge status={o.status} short={o.closed_short} /> : undefined} onClose={onClose}
      footer={o && (
        <div className="flex w-full flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" icon={<Printer className="h-4 w-4" />} onClick={() => { window.print(); markSent('print') }}>{t('reorder.print')}</Button>
          {status !== 'cancelled' && (
            <a href={waLink(hasPhone(phone) ? phone : '', text)} target="_blank" rel="noopener noreferrer" data-testid="order-wa" onClick={() => markSent('whatsapp')}
              className="inline-flex items-center justify-center gap-2 rounded-btn bg-brand-tint px-3 py-1.5 text-[13px] font-bold text-brand hover:bg-brand-lav/60">
              <MessageCircle className="h-4 w-4" />{t('reorder.whatsapp')}
            </a>
          )}
          {sendable && <Button variant="ghost" size="sm" icon={<Pencil className="h-4 w-4" />} onClick={() => onEdit(o)}>{t('reorder.edit')}</Button>}
          {sendable && <Button variant="ghost" size="sm" icon={<X className="h-4 w-4" />} onClick={() => setCancel(true)}>{t('reorder.cancel_order')}</Button>}
          {status === 'partial' && <Button variant="ghost" size="sm" busy={busy} icon={<PackageCheck className="h-4 w-4" />}
            onClick={() => act(() => rpc('close_supplier_order', { p_org: s.org, p_order: id }), t('reorder.closed'))}>{t('reorder.close')}</Button>}
          <span className="flex-1" />
          {(sendable || status === 'partial') && <Button size="sm" icon={<Truck className="h-4 w-4" />} onClick={() => onReceive(o)}>{t('reorder.receive')}</Button>}
        </div>
      )}>
      {load.error ? <Refused error={load.error} /> : !o ? <Spinner /> : (
        <div className="space-y-3">
          {cancel && (
            <Note tone="bad">
              <div>{t('reorder.cancel_confirm', { number: o.number })}</div>
              <div className="mt-2 flex gap-2">
                <Button size="sm" variant="danger" busy={busy} onClick={() => { setCancel(false); void act(() => rpc('cancel_supplier_order', { p_org: s.org, p_order: id }), t('reorder.cancelled')) }}>{t('reorder.cancel_yes')}</Button>
                <Button size="sm" variant="ghost" onClick={() => setCancel(false)}>{t('common.cancel')}</Button>
              </div>
            </Note>
          )}
          {status === 'draft' && <Note tone="brand">{t('reorder.draft_note')}</Note>}
          {status === 'sent' && o.sent_at && <p className="text-[13px] text-body">{o.sent_via === 'whatsapp' ? t('reorder.sent_wa_on', { date: date(o.sent_at, true) }) : t('reorder.sent_print_on', { date: date(o.sent_at, true) })}</p>}
          {!hasPhone(phone) && <p className="flex items-center gap-1.5 text-[12.5px] text-warn"><TriangleAlert className="h-4 w-4" />{t('reorder.no_phone')}</p>}
          {(status === 'partial' || status === 'received') && (
            <div className="overflow-x-auto rounded-btn border border-line" data-testid="order-progress">
              <table className="w-full min-w-[480px]">
                <thead><tr><th className="th">{t('stock.product')}</th><th className="th text-end">{t('reorder.ordered')}</th><th className="th text-end">{t('reorder.came')}</th><th className="th text-end">{t('reorder.missing')}</th></tr></thead>
                <tbody>
                  {(o.lines as any[]).map((l) => (
                    <tr key={l.id} className="row" data-progress={l.name}>
                      <td className="td font-semibold">{nm(l)}</td>
                      <td className="td num text-end">{qty(l.qty, l.unit)}</td>
                      <td className="td num text-end">{qty(l.received, l.unit)}</td>
                      <td className={cx('td num text-end font-bold', Number(l.missing) > 0 ? 'text-bad' : 'text-mute')}>{Number(l.missing) > 0 ? qty(l.missing, l.unit) : '—'}</td>
                    </tr>
                  ))}
                  {(o.extras as any[]).map((l) => (
                    <tr key={l.product_id} className="row" data-extra={l.name}>
                      <td className="td"><span className="font-semibold">{nm(l)}</span> <Badge>{t('reorder.not_ordered')}</Badge></td>
                      <td className="td num text-end">—</td><td className="td num text-end">{qty(l.qty, l.unit)}</td><td className="td num text-end text-mute">—</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="border-t border-line px-3 py-2 text-[12.5px] text-body">{t('reorder.deliveries_line', { n: (o.deliveries as any[]).length, list: (o.deliveries as any[]).map((d) => d.doc_no || paperDate(d.doc_date)).join(', ') })}</p>
            </div>
          )}
          <label className="flex items-center gap-2 text-[13px] font-bold text-body"><Toggle on={showPrices} onChange={setPrices} label={t('reorder.show_prices')} />{t('reorder.show_prices')}</label>
          <div className="overflow-x-auto"><OrderSheet o={o} prices={showPrices} /></div>
          <OfferPrint><OrderSheet o={o} prices={showPrices} /></OfferPrint>
        </div>
      )}
    </Modal>
  )
}

// ───────── The paper ─────────
export function OrderSheet({ o, prices }: { o: any; prices: boolean }) {
  const { t, money, date, dir, lang } = useI18n()
  const shop = o.shop ?? {}
  const sup = o.supplier ?? {}
  const name = (l: any) => (lang === 'ar' ? l.name_ar || l.name : l.name)
  return (
    <div dir={dir} data-sheet="order" className="offer-sheet mx-auto w-full min-w-[560px] max-w-[794px] rounded-btn border border-line bg-white p-5 text-[13px] text-ink">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="text-[20px] font-extrabold tracking-tight" data-shop>{shop.name}</div>
          {(shop.address || shop.city) && <div className="text-body">{[shop.address, shop.city].filter(Boolean).join(', ')}</div>}
          {shop.phone && <div className="text-body">{t('common.phone')} <span dir="ltr">{shop.phone}</span></div>}
          {shop.ice && <div className="text-[12px] text-body" data-ice>ICE <span dir="ltr">{shop.ice}</span></div>}
        </div>
        <div className="text-end">
          <div className="text-[22px] font-extrabold uppercase tracking-tight text-brand">{t('reorder.paper_title')}</div>
          <div className="num text-[16px] font-extrabold" dir="ltr" data-number>{o.number}</div>
          <div className="text-body">{t('reorder.made_on', { date: date(o.created_at) })}</div>
          {o.wanted_date && <div className="font-bold text-brand" data-wanted>{t('reorder.wanted_line', { date: paperDate(o.wanted_date) })}</div>}
        </div>
      </div>
      <div className="mt-4 rounded-btn border border-ink/25 p-3 sm:max-w-[60%]">
        <div className="text-[10.5px] font-bold uppercase tracking-wider text-body">{t('purchases.supplier')}</div>
        <div className="mt-0.5 text-[15px] font-extrabold" data-supplier>{sup.name}</div>
        {[sup.city, sup.phone, sup.ice ? `ICE ${sup.ice}` : null].filter(Boolean).map((x: string) => <div key={x} className="text-[12.5px] text-body"><span dir="auto">{x}</span></div>)}
      </div>
      <table className="mt-4 w-full border-collapse">
        <thead>
          <tr className="border-y-2 border-ink text-[11.5px] uppercase tracking-wide">
            <th className="py-1.5 pe-2 text-start">{t('invoice.designation')}</th>
            <th className="px-2 py-1.5 text-start">{t('reorder.code_col')}</th>
            <th className="px-2 py-1.5 text-end">{t('reorder.qty_col')}</th>
            {prices && <th className="px-2 py-1.5 text-end">{t('reorder.price_col')}</th>}
            {prices && <th className="py-1.5 ps-2 text-end">{t('offer.line_amount')}</th>}
          </tr>
        </thead>
        <tbody>
          {(o.lines as any[]).map((l) => (
            <tr key={l.id} className="border-b border-line align-top" data-line={l.name}>
              <td className="py-1.5 pe-2 font-semibold" data-name>{name(l)}</td>
              <td className="num px-2 py-1.5 text-body" dir="ltr" data-code>{l.supplier_ref || l.barcode || '—'}</td>
              <td className="num px-2 py-1.5 text-end font-bold" data-qty>{orderQtyText(l, lang)}</td>
              {prices && <td className="num px-2 py-1.5 text-end">{money(Number(l.unit_cost) * Number(l.pack_units && l.packs ? l.pack_units : 1), false)}</td>}
              {prices && <td className="num py-1.5 ps-2 text-end font-semibold">{money(l.amount, false)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {prices && <div className="mt-3 text-end text-[15px] font-extrabold" data-total>{t('reorder.total_line', { amount: money(o.total) })}</div>}
      {o.note && <div className="mt-3 whitespace-pre-line rounded-btn bg-panel px-3 py-2 text-[12.5px]" data-note>{o.note}</div>}
      <div className="mt-8 grid grid-cols-2 gap-6 text-[11.5px] text-body">
        <div>{t('reorder.lines_count', { n: (o.lines as any[]).length })}</div>
        <div className="border-t border-ink/40 pt-1 text-center">{t('reorder.stamp')}</div>
      </div>
    </div>
  )
}
