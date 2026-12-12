// Receiving a delivery: the supplier's paper (number, date, payment term), the goods by scan or by search,
// by the unit or by the pack, what each cost, and what is paid now and how.
import { useMemo, useRef, useState } from 'react'
import { PackagePlus, Plus, ScanLine, Search, Trash2, TriangleAlert } from 'lucide-react'
import { HriError, newId, rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { cleanCode, useScanner } from '../../lib/scanner'
import { useSession } from '../../lib/session'
import { Button, Field, Modal, Note, Spinner, useAction, useLoad } from '../../ui/kit'
import { PayMethodFields, addDays, cents, emptyCheque, isoDay, num, payMethodReady, paymentPayload, type ChequeInput, type PayMethod } from './shared'

export const DRAFT_KEY = 'hri.buy.draft'

interface Pack { id: string; label: string; label_ar: string | null; units: number; barcodes: string[] }
interface Product { id: string; name: string; name_ar: string | null; unit: string; price: number; cost_price: number; stock: number; last_cost: number | null; barcodes: string[]; packagings: Pack[] }
interface Line { key: string; pid: string; pack: string; qty: string; cost: string }
type Term = '0' | '15' | '30' | '60' | 'date'
interface Draft {
  supplier: string; newName: string; wh: string; doc: string; docDate: string; term: Term; dueDate: string; lines: Line[]
  paid: string; method: PayMethod; cheque: ChequeInput; note: string
}

/** A draft left when the reader went to create an unknown product; read once. */
export function takeDraft(): Draft | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY)
    sessionStorage.removeItem(DRAFT_KEY)
    return raw ? JSON.parse(raw) as Draft : null
  } catch { return null }
}

export function ReceiveForm({ suppliers, draft, onClose, onDone }: { suppliers: any[]; draft: Draft | null; onClose: () => void; onDone: () => void }) {
  const { t, money, nm, qty, date } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const prods = useLoad(() => rpc('purchase_products', { p_org: s.org }), [s.org])
  const products: Product[] = prods.data ?? []
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products])
  const today = isoDay()
  const defaultWh = (s.m.warehouses.find((w) => w.kind === 'depot') ?? s.m.warehouses[0])?.id ?? ''
  const [d, setD] = useState<Draft>(() => draft ?? {
    supplier: suppliers.find((x) => x.is_active)?.id ?? 'new', newName: '', wh: defaultWh, doc: '', docDate: today, term: '0', dueDate: '',
    lines: [], paid: '', method: 'cash', cheque: emptyCheque(), note: '',
  })
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }))
  const [q, setQ] = useState('')
  const [unknown, setUnknown] = useState<string | null>(null)
  const [dup, setDup] = useState(false)
  const [clientId] = useState(newId)
  const sending = useRef(false)
  const madeSupplier = useRef<string | null>(null)

  // ── Adding goods ──
  const addLine = (p: Product, pack = '') => {
    setUnknown(null)
    setD((x) => {
      const same = x.lines.find((l) => l.pid === p.id && l.pack === pack)
      if (same) return { ...x, lines: x.lines.map((l) => (l === same ? { ...l, qty: String((num(l.qty) ?? 0) + 1) } : l)) }
      const units = pack ? p.packagings.find((k) => k.id === pack)?.units ?? 1 : 1
      const base = Number(p.last_cost ?? p.cost_price ?? 0)
      const cost = base > 0 ? String(cents(base * units)) : ''
      return { ...x, lines: [...x.lines, { key: newId(), pid: p.id, pack, qty: '1', cost }] }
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
  const changePack = (l: Line, pack: string) => {
    const p = byId.get(l.pid)
    const from = l.pack ? p?.packagings.find((k) => k.id === l.pack)?.units ?? 1 : 1
    const to = pack ? p?.packagings.find((k) => k.id === pack)?.units ?? 1 : 1
    const c = num(l.cost)
    setLine(l.key, { pack, cost: c === null ? l.cost : String(cents((c / from) * to)) })
  }
  const lineTotal = (l: Line) => cents((num(l.qty) ?? 0) * (num(l.cost) ?? 0))
  const badLines = d.lines.filter((l) => !((num(l.qty) ?? 0) > 0) || num(l.cost) === null || (num(l.cost) ?? 0) < 0)
  const total = cents(d.lines.reduce((n, l) => n + lineTotal(l), 0))
  const paid = cents(num(d.paid) ?? 0)
  const due = d.term === 'date' ? d.dueDate : addDays(d.docDate || today, Number(d.term))
  const noSupplier = d.supplier === 'none'
  const tillOpen = !!s.register?.open_session
  const problems: string[] = []
  if (d.lines.length === 0) problems.push(t('purchases.need_lines'))
  if (badLines.length > 0) problems.push(t('purchases.need_qty_cost'))
  if (d.supplier === 'new' && d.newName.trim().length < 2) problems.push(t('purchases.need_supplier_name'))
  if (!d.docDate) problems.push(t('purchases.need_doc_date'))
  if (d.term === 'date' && !d.dueDate) problems.push(t('purchases.need_due_date'))
  if (due && d.docDate && due < d.docDate) problems.push(t('err.due_before_document'))
  if (paid > total) problems.push(t('purchases.paid_too_much'))
  if (noSupplier && paid < total) problems.push(t('err.supplier_required'))
  if (paid > 0 && !payMethodReady(d.method, d.cheque, tillOpen)) problems.push(d.method === 'cash_till' ? t('purchases.till_closed') : t('err.cheque_details_required'))
  if (noSupplier && paid > 0 && (d.method === 'cheque' || d.method === 'effet')) problems.push(t('err.cheque_needs_supplier'))
  const ready = problems.length === 0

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
        await rpc('receive_purchase', { p_org: s.org, p_purchase: {
          client_uuid: clientId, supplier_id: supplierId, warehouse_id: d.wh, doc_no: d.doc.trim() || undefined,
          doc_date: d.docDate, due_date: due, note: d.note.trim() || undefined, confirm_duplicate: confirmDuplicate || undefined,
          lines: d.lines.map((l) => ({ product_id: l.pid, qty: num(l.qty), unit_cost: num(l.cost), ...(l.pack ? { packaging_id: l.pack } : {}) })),
          ...(paid > 0 ? { payment: { amount: paid, ...paymentPayload(d.method, d.cheque, s.register?.id) } } : {}),
        } })
      } catch (e) {
        if (e instanceof HriError && e.code === 'document_already_received') { setDup(true); return false }
        throw e
      }
      return true
    }).then((ok) => { if (ok) onDone() }).finally(() => { sending.current = false })
  }

  return (
    <Modal wide title={t('purchases.receive')} sub={t('purchases.receive_sub')} onClose={onClose}
      footer={<>
        <div className="me-auto text-[14px] text-body">{t('purchases.total')} <b className="num text-[17px] text-ink">{money(total)}</b></div>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!ready} onClick={() => save(false)}>{t('purchases.receive_confirm')}</Button>
      </>}>
      {!prods.data ? <Spinner /> : (
        <div className="space-y-5">
          {/* The supplier's paper */}
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('purchases.supplier')}>
              <select className="input" value={d.supplier} onChange={(e) => set({ supplier: e.target.value })}>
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
            <p className="flex items-center gap-1.5 text-[12px] text-mute"><ScanLine className="h-3.5 w-3.5" />{t('purchases.scan_hint')}</p>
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
                  <Button size="sm" variant="secondary" icon={<PackagePlus className="h-4 w-4" />} onClick={createProduct}>{t('purchases.create_product')}</Button>
                  <Button size="sm" variant="ghost" onClick={() => setUnknown(null)}>{t('common.cancel')}</Button>
                </div>
              </Note>
            )}
          </div>

          {d.lines.length > 0 && (
            <div className="space-y-2">
              {d.lines.map((l) => {
                const p = byId.get(l.pid)
                if (!p) return null
                const units = l.pack ? p.packagings.find((k) => k.id === l.pack)?.units ?? 1 : 1
                const c = num(l.cost)
                const above = c !== null && Number(p.price) > 0 && c / units > Number(p.price)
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
                      <div className="num self-center text-end text-[15px] font-extrabold">{money(lineTotal(l), false)}</div>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-body">
                      <span>{t('purchases.last_cost')} <b className="num">{p.last_cost !== null ? money(Number(p.last_cost) * units) : '—'}</b></span>
                      <span>{t('purchases.sell_price')} <b className="num">{money(Number(p.price) * units)}</b></span>
                    </div>
                    {above && <p className="mt-1.5 flex items-center gap-1.5 text-[13px] font-bold text-bad"><TriangleAlert className="h-4 w-4" />{t('purchases.cost_above_price')}</p>}
                  </div>
                )
              })}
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
            {total > 0 && !noSupplier && <div className="text-[13px] text-body">{t('purchases.left_on_account', { amount: money(Math.max(cents(total - paid), 0)) })}</div>}
          </div>
          <Field label={t('common.note')}><input className="input" value={d.note} onChange={(e) => set({ note: e.target.value })} /></Field>
          {d.lines.length > 0 && !ready && <Note tone="warn">{problems[0]}</Note>}
        </div>
      )}
    </Modal>
  )
}
