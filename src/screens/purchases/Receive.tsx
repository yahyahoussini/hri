// Receiving a delivery: the supplier's paper (number, date, payment term, prices before or with tax, its discount),
// the goods by scan or by search, by the unit or by the pack, each line's discount, free goods and expiry date,
// new selling prices when the cost moves, and what is paid now and how.
import { useMemo, useRef, useState } from 'react'
import { CircleCheck, PackagePlus, Plus, ScanLine, Search, Trash2, TriangleAlert } from 'lucide-react'
import { HriError, newId, rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { cleanCode, useScanner } from '../../lib/scanner'
import { useSession } from '../../lib/session'
import { Button, Field, Modal, Note, Seg, Spinner, useAction, useLoad } from '../../ui/kit'
import { CameraButton } from '../../ui/CameraScan'
import { HelpButton } from '../../ui/Help'
import {
  CashLimitNote, DEFAULT_MARGIN, MARGIN_KEY, PRICE_LEVELS, PayMethodFields, addDays, cents, emptyCheque, isoDay, num, paperTotals,
  pctText, payMethodReady, paymentPayload, priceAdvice, type ChequeInput, type PayMethod, type PriceLevel,
} from './shared'

export const DRAFT_KEY = 'hri.buy.draft'
const VAT_RATES = [0, 7, 10, 14, 20]

interface Pack { id: string; label: string; label_ar: string | null; units: number; barcodes: string[] }
interface Product {
  id: string; name: string; name_ar: string | null; unit: string; price: number; price_demi_gros: number | null; price_gros: number | null
  vat_rate: number; cost_price: number; stock: number; last_cost: number | null; barcodes: string[]; packagings: Pack[]
}
export interface Line {
  key: string; pid: string; pack: string; qty: string; cost: string
  disc: string; free: string; rate: string; exp: string
  prices: Partial<Record<PriceLevel, string>>; apply: Partial<Record<PriceLevel, boolean>>
}
export type Term = '0' | '15' | '30' | '60' | 'date'
export interface Draft {
  supplier: string; newName: string; wh: string; doc: string; docDate: string; term: Term; dueDate: string; lines: Line[]
  paid: string; method: PayMethod; cheque: ChequeInput; note: string
  ht: boolean; remise: string; remiseIn: 'pct' | 'dh'; paper: string
}

export const fillLine = (l: Partial<Line>): Line => ({ key: newId(), pid: '', pack: '', qty: '1', cost: '', disc: '', free: '', rate: '', exp: '', prices: {}, apply: {}, ...l })

/** A draft left when the reader went to create an unknown product; read once. */
export function takeDraft(): Draft | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY)
    sessionStorage.removeItem(DRAFT_KEY)
    if (!raw) return null
    const d = JSON.parse(raw) as Partial<Draft> & Pick<Draft, 'supplier'>
    return { ht: false, remise: '', remiseIn: 'pct', paper: '', ...d, lines: (d.lines ?? []).map(fillLine) } as Draft
  } catch { return null }
}

const readMargin = () => {
  try {
    const raw = localStorage.getItem(MARGIN_KEY)
    const v = Number(raw)
    return raw !== null && Number.isFinite(v) && v >= 0 ? v : DEFAULT_MARGIN
  } catch { return DEFAULT_MARGIN }
}

/**
 * orderId: the delivery of a supplier's order (Achats › Commandes). The form starts from the order's lines and saves
 * through receive_supplier_order, which saves the delivery the same way and ties it to the order.
 */
export function ReceiveForm({ suppliers, draft, orderId, title, onClose, onDone }: {
  suppliers: any[]; draft: Draft | null; orderId?: string; title?: string; onClose: () => void; onDone: () => void
}) {
  const { t, money, nm, qty, date, lang } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const prods = useLoad(() => rpc('purchase_products', { p_org: s.org }), [s.org])
  const products: Product[] = prods.data ?? []
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products])
  const today = isoDay()
  const defaultWh = (s.m.warehouses.find((w) => w.kind === 'depot') ?? s.m.warehouses[0])?.id ?? ''
  const [d, setD] = useState<Draft>(() => draft ?? {
    supplier: suppliers.find((x) => x.is_active)?.id ?? 'new', newName: '', wh: defaultWh, doc: '', docDate: today, term: '0', dueDate: '',
    lines: [], paid: '', method: 'cash', cheque: emptyCheque(), note: '', ht: false, remise: '', remiseIn: 'pct', paper: '',
  })
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }))
  const [q, setQ] = useState('')
  const [unknown, setUnknown] = useState<string | null>(null)
  const [dup, setDup] = useState(false)
  const [margin, setMarginState] = useState(readMargin)
  const setMargin = (v: string) => {
    const n = num(v)
    setMarginState(n === null || n < 0 ? 0 : n)
    try { localStorage.setItem(MARGIN_KEY, String(n ?? 0)) } catch { /* a private window: kept for this form only */ }
  }
  const [clientId] = useState(newId)
  const sending = useRef(false)
  const madeSupplier = useRef<string | null>(null)
  const canPrice = s.can('catalog.manage')

  // ── Adding goods ──
  const addLine = (p: Product, pack = '') => {
    setUnknown(null)
    setD((x) => {
      const same = x.lines.find((l) => l.pid === p.id && l.pack === pack)
      if (same) return { ...x, lines: x.lines.map((l) => (l === same ? { ...l, qty: String((num(l.qty) ?? 0) + 1) } : l)) }
      const units = pack ? p.packagings.find((k) => k.id === pack)?.units ?? 1 : 1
      const base = Number(p.last_cost ?? p.cost_price ?? 0)
      const cost = base > 0 ? String(cents(base * units)) : ''
      return { ...x, lines: [...x.lines, fillLine({ pid: p.id, pack, cost })] }
    })
  }
  const findCode = (code: string): { p: Product; pack: string } | null => {
    for (const p of products) {
      if (p.barcodes.includes(code)) return { p, pack: '' }
      const k = p.packagings.find((x) => x.barcodes.includes(code))
      if (k) return { p, pack: k.id }
    }
    return null
  }
  const onCode = (raw: string) => {
    const code = cleanCode(raw)
    if (!code || !prods.data) return
    const hit = findCode(code)
    if (hit) addLine(hit.p, hit.pack)
    else setUnknown(code)
  }
  useScanner(onCode, { enabled: !!prods.data })

  const needle = q.trim().toLowerCase()
  const matches = needle.length === 0 ? [] : products.filter((p) =>
    p.name.toLowerCase().includes(needle) || (p.name_ar ?? '').includes(q.trim()) ||
    p.barcodes.some((b) => b.startsWith(needle)) || p.packagings.some((k) => k.barcodes.some((b) => b.startsWith(needle)))).slice(0, 8)
  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || e.defaultPrevented) return
    e.preventDefault()
    const code = cleanCode(q)
    const hit = code ? findCode(code) : null
    if (hit) addLine(hit.p, hit.pack)
    else if (matches[0]) addLine(matches[0])
    else if (/^\d{6,}$/.test(code)) setUnknown(code)
    else return
    setQ('')
  }
  const createProduct = () => {
    if (!unknown) return
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d))
    sessionStorage.setItem('hri.scan.new', unknown)
    s.go('stock')
  }

  // ── Figures ──
  const setLine = (key: string, patch: Partial<Line>) => set({ lines: d.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) })
  const unitsOf = (l: Line) => { const p = byId.get(l.pid); return l.pack ? p?.packagings.find((k) => k.id === l.pack)?.units ?? 1 : 1 }
  const rateOf = (l: Line) => (l.rate !== '' ? Number(l.rate) : Number(byId.get(l.pid)?.vat_rate ?? 20))
  const changePack = (l: Line, pack: string) => {
    const p = byId.get(l.pid)
    const from = l.pack ? p?.packagings.find((k) => k.id === l.pack)?.units ?? 1 : 1
    const to = pack ? p?.packagings.find((k) => k.id === pack)?.units ?? 1 : 1
    const c = num(l.cost)
    setLine(l.key, { pack, cost: c === null ? l.cost : String(cents((c / from) * to)) })
  }
  const pct = (v: string) => num(v) ?? 0
  const badLines = d.lines.filter((l) => !((num(l.qty) ?? 0) > 0) || num(l.cost) === null || (num(l.cost) ?? 0) < 0
    || pct(l.disc) < 0 || pct(l.disc) > 100 || pct(l.free) < 0)
  const remise = num(d.remise) ?? 0
  const totals = paperTotals(
    d.lines.map((l) => ({ qty: num(l.qty) ?? 0, cost: num(l.cost) ?? 0, disc: pct(l.disc), free: pct(l.free), rate: rateOf(l), units: unitsOf(l) })),
    d.ht, d.remiseIn === 'dh' ? { amount: Math.max(remise, 0) } : { pct: Math.max(remise, 0) })
  const total = totals.ttc
  const paid = cents(num(d.paid) ?? 0)
  const paper = num(d.paper)
  const due = d.term === 'date' ? d.dueDate : addDays(d.docDate || today, Number(d.term))
  const noSupplier = d.supplier === 'none'
  const tillOpen = !!s.register?.open_session
  const netSum = cents(d.lines.reduce((n, l) => { const g = cents((num(l.qty) ?? 0) * (num(l.cost) ?? 0)); return n + g - cents(g * pct(l.disc) / 100) }, 0))
  const problems: string[] = []
  if (d.lines.length === 0) problems.push(t('purchases.need_lines'))
  if (badLines.length > 0) problems.push(t('purchases.need_qty_cost'))
  if (remise < 0 || (d.remiseIn === 'pct' ? remise > 100 : remise > netSum)) problems.push(t('err.bad_discount'))
  if (d.supplier === 'new' && d.newName.trim().length < 2) problems.push(t('purchases.need_supplier_name'))
  if (!d.docDate) problems.push(t('purchases.need_doc_date'))
  if (d.term === 'date' && !d.dueDate) problems.push(t('purchases.need_due_date'))
  if (due && d.docDate && due < d.docDate) problems.push(t('err.due_before_document'))
  if (paid > total) problems.push(t('purchases.paid_too_much'))
  if (noSupplier && paid < total) problems.push(t('err.supplier_required'))
  if (paid > 0 && !payMethodReady(d.method, d.cheque, tillOpen)) problems.push(d.method === 'cash_till' ? t('purchases.till_closed') : t('err.cheque_details_required'))
  if (noSupplier && paid > 0 && (d.method === 'cheque' || d.method === 'effet')) problems.push(t('err.cheque_needs_supplier'))
  const ready = problems.length === 0

  /** The new prices ticked on a line, as the database takes them. */
  const pricesOf = (l: Line) => {
    if (!canPrice) return undefined
    const out: Partial<Record<PriceLevel, number>> = {}
    for (const level of PRICE_LEVELS) {
      const v = num(l.prices[level])
      if (l.apply[level] && v !== null && v >= 0) out[level] = v
    }
    return Object.keys(out).length > 0 ? out : undefined
  }

  const save = (confirmDuplicate = false) => {
    if (sending.current || !ready) return
    sending.current = true
    run(async () => {
      let supplierId: string | null = noSupplier ? null : d.supplier
      if (d.supplier === 'new') {
        madeSupplier.current ??= (await rpc('upsert_supplier', { p_org: s.org, p_supplier: { name: d.newName.trim() } })).id as string
        supplierId = madeSupplier.current
      }
      try {
        const purchase = {
          client_uuid: clientId, supplier_id: supplierId, warehouse_id: d.wh, doc_no: d.doc.trim() || undefined,
          doc_date: d.docDate, due_date: due, note: d.note.trim() || undefined, confirm_duplicate: confirmDuplicate || undefined,
          prices_ht: d.ht || undefined,
          ...(remise > 0 ? (d.remiseIn === 'dh' ? { discount_amount: remise } : { discount_pct: remise }) : {}),
          lines: d.lines.map((l) => ({
            product_id: l.pid, qty: num(l.qty), unit_cost: num(l.cost), ...(l.pack ? { packaging_id: l.pack } : {}),
            ...(pct(l.disc) > 0 ? { discount_pct: pct(l.disc) } : {}), ...(pct(l.free) > 0 ? { free_qty: pct(l.free) } : {}),
            ...(l.rate !== '' ? { vat_rate: Number(l.rate) } : {}), ...(l.exp ? { expiry_date: l.exp } : {}),
            ...(pricesOf(l) ? { prices: pricesOf(l) } : {}),
          })),
          ...(paid > 0 ? { payment: { amount: paid, ...paymentPayload(d.method, d.cheque, s.register?.id) } } : {}),
        }
        if (orderId) await rpc('receive_supplier_order', { p_org: s.org, p_order: orderId, p_purchase: purchase })
        else await rpc('receive_purchase', { p_org: s.org, p_purchase: purchase })
      } catch (e) {
        if (e instanceof HriError && e.code === 'document_already_received') { setDup(true); return false }
        throw e
      }
      return true
    }).then((ok) => { if (ok) onDone() }).finally(() => { sending.current = false })
  }

  const priceLabel = (level: PriceLevel) => t(`level.${level}`)

  return (
    <Modal wide title={title ?? t('purchases.receive')} sub={t('purchases.receive_sub')} onClose={onClose} help={<HelpButton id="purchases.receive" />}
      footer={<>
        <div className="me-auto text-[14px] text-body">{t('purchases.total_ttc')} <b className="num text-[17px] text-ink">{money(total)}</b></div>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!ready} onClick={() => save(false)}>{t('purchases.receive_confirm')}</Button>
      </>}>
      {!prods.data ? <Spinner /> : (
        <div className="space-y-5">
          {/* The supplier's paper */}
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('purchases.supplier')}>
              <select className="input" value={d.supplier} disabled={!!orderId} onChange={(e) => set({ supplier: e.target.value })}>
                {suppliers.filter((x) => x.is_active || x.id === d.supplier).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                <option value="new">{t('purchases.new_supplier')}</option>
                <option value="none">{t('purchases.no_supplier')}</option>
              </select>
            </Field>
            {d.supplier === 'new' && <Field label={t('purchases.supplier_name')}><input className="input" value={d.newName} onChange={(e) => set({ newName: e.target.value })} /></Field>}
            <Field label={t('purchases.doc_no')}><input className="input" dir="ltr" value={d.doc} onChange={(e) => { set({ doc: e.target.value }); setDup(false) }} /></Field>
            <Field label={t('purchases.doc_date')}><input className="input" type="date" dir="ltr" value={d.docDate} onChange={(e) => set({ docDate: e.target.value })} /></Field>
            <Field label={t('purchases.term')}>
              <select className="input" value={d.term} onChange={(e) => set({ term: e.target.value as Term })}>
                {(['0', '15', '30', '60', 'date'] as Term[]).map((x) => <option key={x} value={x}>{t(`purchases.term_${x}`)}</option>)}
              </select>
            </Field>
            {d.term === 'date'
              ? <Field label={t('purchases.due_date')}><input className="input" type="date" dir="ltr" min={d.docDate} value={d.dueDate} onChange={(e) => set({ dueDate: e.target.value })} /></Field>
              : <Field label={t('purchases.due_date')}><div className="input num bg-panel">{due ? date(due) : '—'}</div></Field>}
            <Field label={t('purchases.into')}>
              <select className="input" value={d.wh} onChange={(e) => set({ wh: e.target.value })}>{s.m.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
            </Field>
            {/* Not a <label>: a label around the two tabs would give its whole text to the first one as its name. */}
            <div role="group" aria-labelledby="buy-prices-are" className="block sm:col-span-2">
              <span id="buy-prices-are" className="mb-1 block text-[12.5px] font-bold text-ink">{t('purchases.prices_are')}</span>
              <Seg value={d.ht ? 'ht' : 'ttc'} onChange={(v) => set({ ht: v === 'ht' })}
                options={[{ value: 'ttc', label: t('purchases.prices_ttc') }, { value: 'ht', label: t('purchases.prices_ht') }]} />
            </div>
          </div>
          {dup && (
            <Note tone="warn">
              <div>{t('err.document_already_received', { doc_no: d.doc.trim() })}</div>
              <Button size="sm" variant="secondary" className="mt-2" busy={busy} onClick={() => save(true)}>{t('purchases.save_anyway')}</Button>
            </Note>
          )}

          {/* The goods */}
          <div className="space-y-2">
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
              <input className="input ps-9" placeholder={t('purchases.find_product')} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onSearchKey} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-[12px] text-mute"><ScanLine className="h-3.5 w-3.5" />{t('purchases.scan_hint')}</p>
              <CameraButton label />
            </div>
            {matches.length > 0 && (
              <div className="flex flex-col divide-y divide-line overflow-hidden rounded-btn border border-line">
                {matches.map((p) => (
                  <div key={p.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                    <div className="min-w-0 flex-1"><div className="truncate text-[14px] font-bold">{nm(p)}</div><div className="text-[12px] text-body">{t('purchases.in_stock', { qty: qty(p.stock, p.unit) })}</div></div>
                    <Button size="sm" variant="soft" icon={<Plus className="h-4 w-4" />} onClick={() => { addLine(p); setQ('') }}>{t(`unit.${p.unit}`)}</Button>
                    {p.packagings.map((k) => (
                      <Button key={k.id} size="sm" variant="soft" icon={<Plus className="h-4 w-4" />} onClick={() => { addLine(p, k.id); setQ('') }}>{nm(k)}</Button>
                    ))}
                  </div>
                ))}
              </div>
            )}
            {needle.length > 1 && matches.length === 0 && <p className="text-[13px] text-body">{t('purchases.no_match')}</p>}
            {unknown && (
              <Note tone="bad">
                <div>{t('purchases.unknown_code', { code: unknown })}</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {!orderId && <Button size="sm" variant="secondary" icon={<PackagePlus className="h-4 w-4" />} onClick={createProduct}>{t('purchases.create_product')}</Button>}
                  <Button size="sm" variant="ghost" onClick={() => setUnknown(null)}>{t('common.cancel')}</Button>
                </div>
              </Note>
            )}
          </div>

          {d.lines.length > 0 && (
            <div className="space-y-2">
              {d.lines.map((l, i) => {
                const p = byId.get(l.pid)
                const real = totals.lines[i]
                if (!p || !real) return null
                const units = unitsOf(l)
                const c = num(l.cost)
                const typed = c !== null ? c / units : null
                const above = c !== null && Number(p.price) > 0 && real.unitCost > Number(p.price)
                const advice = c === null ? [] : priceAdvice(
                  { detail: Number(p.price), demi_gros: p.price_demi_gros === null ? null : Number(p.price_demi_gros), gros: p.price_gros === null ? null : Number(p.price_gros) },
                  Number(p.cost_price), real.unitCost, margin)
                return (
                  <div key={l.key} className="rounded-btn border border-line p-3" data-line={p.id}>
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1 text-[14px] font-bold">{nm(p)}</div>
                      <button type="button" aria-label={t('common.remove')} className="rounded-btn p-1.5 text-body hover:bg-bad-tint hover:text-bad"
                        onClick={() => set({ lines: d.lines.filter((x) => x.key !== l.key) })}><Trash2 className="h-4 w-4" /></button>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-[1fr_110px_140px_120px]">
                      <select className="input" aria-label={t('purchases.unit_or_pack')} value={l.pack} onChange={(e) => changePack(l, e.target.value)}>
                        <option value="">{t(`unit.${p.unit}`)}</option>
                        {p.packagings.map((k) => <option key={k.id} value={k.id}>{t('purchases.pack_of', { pack: nm(k), n: k.units })}</option>)}
                      </select>
                      <input className="input num" dir="ltr" inputMode="decimal" aria-label={t('purchases.qty')} placeholder={t('purchases.qty')} value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} />
                      <input className="input num" dir="ltr" inputMode="decimal" aria-label={t('purchases.cost')} placeholder={t('purchases.cost')} value={l.cost} onChange={(e) => setLine(l.key, { cost: e.target.value })} />
                      <div className="num self-center text-end text-[15px] font-extrabold">{money(real.total, false)}</div>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <label className="text-[12px] font-bold text-body">{t('purchases.line_discount')}
                        <input className="input num mt-1" dir="ltr" inputMode="decimal" placeholder="%" value={l.disc} onChange={(e) => setLine(l.key, { disc: e.target.value })} />
                      </label>
                      <label className="text-[12px] font-bold text-body">{t('purchases.free_qty')}
                        <input className="input num mt-1" dir="ltr" inputMode="decimal" placeholder="+" value={l.free} onChange={(e) => setLine(l.key, { free: e.target.value })} />
                      </label>
                      <label className="text-[12px] font-bold text-body">{t('purchases.vat_rate')}
                        <select className="input mt-1" value={l.rate === '' ? String(Number(p.vat_rate)) : l.rate} onChange={(e) => setLine(l.key, { rate: e.target.value })}>
                          {[...new Set([...VAT_RATES, Number(p.vat_rate)])].sort((a, b) => a - b).map((r) => <option key={r} value={String(r)}>{pctText(r, lang)} %</option>)}
                        </select>
                      </label>
                      <label className="text-[12px] font-bold text-body">{t('purchases.expiry')}
                        <input className="input mt-1" type="date" dir="ltr" value={l.exp} onChange={(e) => setLine(l.key, { exp: e.target.value })} />
                      </label>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-body">
                      <span data-last-cost>{t('purchases.last_cost')} <b className="num">{p.last_cost !== null ? money(Number(p.last_cost) * units) : Number(p.cost_price) > 0 ? money(Number(p.cost_price) * units) : '—'}</b></span>
                      <span>{t('purchases.sell_price')} <b className="num">{money(Number(p.price) * units)}</b></span>
                      {typed !== null && Math.abs(real.unitCost - typed) >= 0.00005 && (
                        <span data-real-cost>{t('purchases.real_cost', { cost: money(real.unitCost), unit: t(`unit.${p.unit}`) })}</span>
                      )}
                    </div>
                    {above && <p className="mt-1.5 flex items-center gap-1.5 text-[13px] font-bold text-bad"><TriangleAlert className="h-4 w-4" />{t('purchases.cost_above_price')}</p>}
                    {advice.length > 0 && (
                      <div className="mt-2 rounded-btn border border-warn/40 bg-warn-tint p-2.5" data-advice={p.id}>
                        <div className="text-[12.5px] font-bold text-warn">{t('purchases.prices_follow', { margin: pctText(margin, lang) })}</div>
                        <div className="mt-1.5 space-y-1.5">
                          {advice.map((a) => {
                            const value = l.prices[a.level] ?? String(a.suggested)
                            const v = num(value)
                            return (
                              <div key={a.level} className="flex flex-wrap items-center gap-2 text-[13px]">
                                <span className="min-w-[90px] font-bold">{priceLabel(a.level)}</span>
                                <span className="num text-body">{money(a.now)}</span>
                                <span className="text-mute">→</span>
                                <input className="input num h-9 w-[110px]" dir="ltr" inputMode="decimal" aria-label={t('purchases.new_price', { level: priceLabel(a.level) })}
                                  value={value} disabled={!canPrice} onChange={(e) => setLine(l.key, { prices: { ...l.prices, [a.level]: e.target.value } })} />
                                {v !== null && v > 0 && <span className="text-[12px] text-body">{t('purchases.margin_after', { pct: pctText(((v - real.unitCost) / real.unitCost) * 100, lang) })}</span>}
                                {canPrice && (
                                  <label className="ms-auto flex items-center gap-1.5 text-[12.5px] font-bold text-body">
                                    <input type="checkbox" className="h-4 w-4" aria-label={t('purchases.apply_price_of', { level: priceLabel(a.level) })} checked={!!l.apply[a.level]}
                                      onChange={(e) => setLine(l.key, { apply: { ...l.apply, [a.level]: e.target.checked }, prices: { ...l.prices, [a.level]: value } })} />
                                    {t('purchases.apply_price')}
                                  </label>
                                )}
                              </div>
                            )
                          })}
                        </div>
                        {!canPrice && <p className="mt-1.5 text-[12px] text-body">{t('purchases.prices_need_right')}</p>}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {/* The paper's totals */}
          {d.lines.length > 0 && (
            <div className="space-y-3 rounded-btn border border-line p-3" data-totals>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label={t('purchases.invoice_discount')}>
                  <div className="flex gap-2">
                    <input className="input num min-w-0 flex-1" dir="ltr" inputMode="decimal" placeholder={d.remiseIn === 'pct' ? '%' : 'DH'}
                      value={d.remise} onChange={(e) => set({ remise: e.target.value })} />
                    <select className="input w-[84px]" aria-label={t('purchases.discount_in')} value={d.remiseIn} onChange={(e) => set({ remiseIn: e.target.value as 'pct' | 'dh' })}>
                      <option value="pct">%</option><option value="dh">DH</option>
                    </select>
                  </div>
                </Field>
                <Field label={t('purchases.paper_total')} hint={t('purchases.paper_total_hint')}>
                  <input className="input num" dir="ltr" inputMode="decimal" aria-label={t('purchases.paper_total')} value={d.paper} onChange={(e) => set({ paper: e.target.value })} />
                </Field>
                <Field label={t('purchases.min_margin')}>
                  <input className="input num" dir="ltr" inputMode="decimal" value={String(margin)} onChange={(e) => setMargin(e.target.value)} />
                </Field>
              </div>
              <div className="ms-auto max-w-[380px] space-y-1 text-[13.5px]">
                <div className="flex justify-between gap-3"><span>{t('purchases.total_ht')}</span><b className="num" data-ht>{money(totals.ht)}</b></div>
                {totals.discount > 0 && <div className="flex justify-between gap-3 text-body"><span>{t('purchases.discount_line')}</span><span className="num">{'‎'}− {money(totals.discount)}</span></div>}
                {totals.vatLines.map((v) => (
                  <div key={v.rate} className="flex justify-between gap-3 text-body" data-vat={v.rate}><span>{t('purchases.vat_line', { rate: v.rate, base: money(v.base) })}</span><span className="num">{money(v.vat)}</span></div>
                ))}
                <div className="flex justify-between gap-3 border-t border-line pt-1 text-[15px]"><span className="font-bold">{t('purchases.total_ttc')}</span><b className="num" data-ttc>{money(total)}</b></div>
                {paper !== null && (cents(paper) === total
                  ? <p className="flex items-center gap-1.5 text-[12.5px] font-bold text-ok"><CircleCheck className="h-4 w-4" />{t('purchases.paper_matches')}</p>
                  : <p className="flex items-center gap-1.5 text-[12.5px] font-bold text-bad"><TriangleAlert className="h-4 w-4" />{t('purchases.paper_differs', { gap: money(cents(paper - total)) })}</p>)}
              </div>
            </div>
          )}

          {/* Paid now */}
          <div className="space-y-3 rounded-btn border border-line p-3">
            <div className="flex flex-wrap items-end gap-2">
              <Field label={t('purchases.paid_now')} hint={noSupplier ? t('purchases.no_supplier_hint') : t('purchases.paid_hint')} className="min-w-[180px] flex-1">
                <input className="input num" dir="ltr" inputMode="decimal" placeholder="0" value={d.paid} onChange={(e) => set({ paid: e.target.value })} />
              </Field>
              <Button variant="soft" disabled={total <= 0} onClick={() => set({ paid: String(total) })}>{t('purchases.pay_all')}</Button>
            </div>
            {paid > 0 && <PayMethodFields method={d.method} onMethod={(m) => set({ method: m })} cheque={d.cheque} onCheque={(c) => set({ cheque: c })} allowPaper={!noSupplier} />}
            {paid > 0 && d.supplier !== 'new' && !noSupplier && <CashLimitNote supplierId={d.supplier} amount={paid} method={d.method} />}
            {total > 0 && !noSupplier && <div className="text-[13px] text-body">{t('purchases.left_on_account', { amount: money(Math.max(cents(total - paid), 0)) })}</div>}
          </div>
          <Field label={t('common.note')}><input className="input" value={d.note} onChange={(e) => set({ note: e.target.value })} /></Field>
          {d.lines.length > 0 && !ready && <Note tone="warn">{problems[0]}</Note>}
          {d.lines.some((l) => l.exp) && <p className="text-[12px] text-mute">{t('purchases.lots_hint')}</p>}
        </div>
      )}
    </Modal>
  )
}
