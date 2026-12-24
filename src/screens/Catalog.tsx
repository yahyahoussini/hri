// The product list and the product form. A product enters the system by the barcode printed on it:
// the form opens with the cursor in the barcode field, and a scan anywhere in it adds the code.
import { useEffect, useMemo, useRef, useState } from 'react'
import { FolderTree, Package, Plus, ScanLine, Search, Sparkles, Trash2, X, Zap } from 'lucide-react'
import { HriError, rpc } from '../lib/api'
import { codeKind, isInternalEan } from '../lib/barcode'
import { useI18n } from '../lib/i18n'
import { forgetUrl, pictureUrl, usePictureBook, usePictureUrl, type Picture } from '../lib/pictures'
import { cleanCode, useScanner } from '../lib/scanner'
import { useSession } from '../lib/session'
import { Badge, Button, Card, Empty, Field, Modal, Note, Refused, Spinner, Toggle, cx, useAction, useLoad, useToast } from '../ui/kit'
import { PictureField, Thumb } from '../ui/ProductPicture'
import { useUsualSupplier } from './purchases/UsualSupplier'
import { Barcode } from './stock/Barcode'
import { CameraButton } from '../ui/CameraScan'
import { HelpButton } from '../ui/Help'

export const num = (v: string) => { const n = Number(String(v).replace(/\s/g, '').replace(',', '.')); return String(v).trim() === '' || Number.isNaN(n) ? null : n }
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v))
/** A field holds something that is not a number. */
const notNumber = (v: string) => v.trim() !== '' && num(v) === null
const UNITS = ['piece', 'kg', 'l', 'm'] as const
const VAT_RATES = [0, 7, 10, 14, 20]
const MAX_ROWS = 300

export const packLabel = (name: string, units: number | string) => /×\s*\d+\s*$/.test(name) ? name : `${name} ×${Number(units)}`

// ───────── Products ─────────
export function ProductsTab({ reloadKey = 0 }: { reloadKey?: number }) {
  const { t, money, qty, nm } = useI18n()
  const s = useSession()
  const [q, setQ] = useState('')
  const [all, setAll] = useState(false)
  const [family, setFamily] = useState('')
  const [noCode, setNoCode] = useState(false)
  const [noPic, setNoPic] = useState(false)
  const book = usePictureBook()
  const pics = book.count > 0
  const list = useLoad(() => rpc('list_products', { p_org: s.org, p_search: q || null, p_include_inactive: all }), [s.org, q, all, reloadKey])
  const families = useLoad(() => rpc('list_families', { p_org: s.org }), [s.org, reloadKey])
  const [edit, setEdit] = useState<null | { product: any; chain?: boolean }>(null)
  const [fams, setFams] = useState(false)
  const canEdit = s.can('catalog.manage')
  const seeCost = s.can('cost.view')
  const seeStock = s.has('stock') && s.can('stock.view')
  const rows = useMemo(() => ((list.data ?? []) as any[]).filter((p) => (!family || p.family_id === family) && (!noCode || (p.barcodes ?? []).length === 0) && (!noPic || !pics || !book.has(p.id))),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- book.count stands for the book's content
    [list.data, family, noCode, noPic, pics, book, book.count])
  const shown = rows.slice(0, MAX_ROWS)
  return (
    <>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-3">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
            <input className="input ps-9" placeholder={t('catalog.search')} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <select className="input w-auto" aria-label={t('catalog.family')} value={family} onChange={(e) => setFamily(e.target.value)}>
            <option value="">{t('catalog.all_families')}</option>
            {((families.data ?? []) as any[]).map((f) => <option key={f.id} value={f.id}>{nm(f)}</option>)}
          </select>
          <label className="flex items-center gap-2 text-[13.5px] font-bold text-body"><Toggle on={noCode} onChange={setNoCode} label={t('catalog.only_no_code')} />{t('catalog.only_no_code')}</label>
          {pics && canEdit && <label className="flex items-center gap-2 text-[13.5px] font-bold text-body"><Toggle on={noPic} onChange={setNoPic} label={t('pic.only_without')} />{t('pic.only_without')}</label>}
          {canEdit && <label className="flex items-center gap-2 text-[13.5px] font-bold text-body"><Toggle on={all} onChange={setAll} label={t('catalog.show_retired')} />{t('catalog.show_retired')}</label>}
          {canEdit && <Button size="sm" variant="ghost" icon={<FolderTree className="h-4 w-4" />} onClick={() => setFams(true)}>{t('catalog.families')}</Button>}
          {canEdit && <Button size="sm" variant="soft" icon={<Zap className="h-4 w-4" />} onClick={() => setEdit({ product: {}, chain: true })}>{t('catalog.chain')}</Button>}
          {canEdit && <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setEdit({ product: {} })}>{t('stock.new_product')}</Button>}
        </div>
        {list.error ? <Refused error={list.error} /> : list.loading && !list.data ? <Spinner /> : rows.length === 0 ? <Empty icon={<Package className="h-5 w-5" />} title={t('stock.none')} sub={canEdit ? t('catalog.scan_hint') : undefined} /> : (
          <div className="overflow-x-auto" data-scroll="table">
            {/* On a phone: the name, the retail price and the stock; the other prices go under the name. */}
            <table className="w-full sm:min-w-[760px]">
              <thead><tr>
                <th className="th">{t('stock.product')}</th>
                <th className="th text-end">{t('level.detail')}</th><th className="th hidden text-end sm:table-cell">{t('level.demi_gros')}</th><th className="th hidden text-end sm:table-cell">{t('level.gros')}</th>
                {seeCost && <th className="th hidden text-end sm:table-cell">{t('catalog.cost')}</th>}
                {seeStock && <th className="th text-end">{t('stock.total')}</th>}
                <th className="th hidden md:table-cell">{t('catalog.packs')}</th>
              </tr></thead>
              <tbody>
                {shown.map((p) => (
                  <tr key={p.id} className={cx('row', canEdit && 'cursor-pointer hover:bg-brand-tint/40', !p.is_active && 'opacity-55')} onClick={() => canEdit && setEdit({ product: p })}>
                    <td className="td"><div className={cx(pics && 'flex items-center gap-2.5')}>{pics && <Thumb id={p.id} />}<div className="min-w-0">
                      <div className="font-bold">{nm(p)}{!p.is_active && <Badge className="ms-2">{t('catalog.retired')}</Badge>}</div>
                      <div className="text-[12px] text-body">{p.family_name}{p.barcodes?.[0]
                        ? <span className="num" dir="ltr"> · {p.barcodes[0]}{p.barcodes.length > 1 ? ` +${p.barcodes.length - 1}` : ''}</span>
                        : <Badge tone="warn" className="ms-1">{t('catalog.no_code')}</Badge>}</div>
                      <div className="num text-[12px] text-body sm:hidden">{t('level.demi_gros')} {p.price_demi_gros == null ? '—' : money(p.price_demi_gros, false)} · {t('level.gros')} {p.price_gros == null ? '—' : money(p.price_gros, false)}</div>
                    </div></div></td>
                    <td className="td num whitespace-nowrap text-end font-bold">{money(p.price_detail, false)}</td>
                    <td className="td num hidden text-end sm:table-cell">{p.price_demi_gros == null ? '—' : money(p.price_demi_gros, false)}
                      {p.price_demi_gros != null && p.demi_gros_from != null && <span className="block text-[11px] font-normal text-body">{t('catalog.from_qty', { n: qty(Number(p.demi_gros_from)) })}</span>}</td>
                    <td className="td num hidden text-end sm:table-cell">{p.price_gros == null ? '—' : money(p.price_gros, false)}
                      {p.price_gros != null && p.gros_from != null && <span className="block text-[11px] font-normal text-body">{t('catalog.from_qty', { n: qty(Number(p.gros_from)) })}</span>}</td>
                    {seeCost && <td className="td num hidden text-end text-body sm:table-cell">{p.cost_price == null ? '—' : money(p.cost_price, false)}</td>}
                    {seeStock && <td className="td num whitespace-nowrap text-end">{p.track_stock ? qty(p.stock_total, p.unit) : '—'}</td>}
                    <td className="td hidden md:table-cell"><span className="flex flex-wrap gap-1">{(p.packagings as any[]).map((k) => <Badge key={k.id} tone="brand">{packLabel(nm(k), k.units)}</Badge>)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > MAX_ROWS && <div className="border-t border-line p-3 text-center text-[13px] text-body">{t('catalog.more_rows', { n: rows.length - MAX_ROWS })}</div>}
          </div>
        )}
      </Card>
      {edit && <ProductForm key={edit.product.id ?? 'new'} product={edit.product} chain={edit.chain} onClose={() => setEdit(null)}
        onSaved={(keep) => { if (!keep) setEdit(null); list.reload(); families.reload() }}
        onOpenOther={(id) => { const other = ((list.data ?? []) as any[]).find((p) => p.id === id); if (other) setEdit({ product: other }) }} />}
      {fams && <FamiliesModal onClose={() => { setFams(false); families.reload(); list.reload() }} />}
    </>
  )
}

// ───────── One product ─────────
interface PackDraft { id?: string; label: string; units: string; price_detail: string; price_demi_gros: string; price_gros: string; barcode: string }
interface FormState {
  name: string; name_ar: string; family_id: string; unit: string; weight: boolean; vat: string
  price_detail: string; price_demi_gros: string; price_gros: string; cost_price: string; min_stock: string; is_active: boolean
  /** The price by quantity: from how many units the demi-gros, then the gros price, apply by themselves at the till. */
  demi_gros_from: string; gros_from: string
}

export interface ProductFormProps {
  product: any
  /** A code just scanned that no product holds yet: the form starts with it. */
  startCode?: string
  /** First set-up: after each save the form empties itself for the next product. */
  chain?: boolean
  onClose: () => void
  /** keep = the form stays open (chain entry). */
  onSaved: (keep?: boolean) => void
  /** The reader wants to see the product that already holds a scanned code. */
  onOpenOther?: (productId: string) => void
}

export function ProductForm({ product, startCode, chain: chainStart = false, onClose, onSaved, onOpenOther }: ProductFormProps) {
  const { t, money, nm } = useI18n()
  const s = useSession()
  const toast = useToast()
  const { busy, run } = useAction()
  const families = useLoad(() => rpc('list_families', { p_org: s.org }), [s.org])
  const isNew = !product.id
  const seeCost = s.can('cost.view')
  const stockOn = s.has('stock') && s.can('stock.manage')
  const places = s.m.warehouses
  const usual = useUsualSupplier(product.id)
  const start = (keep?: Partial<FormState>): FormState => ({
    name: str(product.name), name_ar: str(product.name_ar), family_id: str(product.family_id), unit: product.unit ?? 'piece',
    weight: product.sold_by_weight ?? false, vat: str(product.vat_rate ?? s.m.settings.default_vat_rate ?? 20),
    price_detail: str(product.price_detail), price_demi_gros: str(product.price_demi_gros), price_gros: str(product.price_gros),
    cost_price: str(product.cost_price), min_stock: str(product.min_stock ?? ''), is_active: product.is_active ?? true,
    demi_gros_from: str(product.demi_gros_from), gros_from: str(product.gros_from), ...keep,
  })
  const [f, setF] = useState<FormState>(() => start())
  const [codes, setCodes] = useState<string[]>(() => product.barcodes ?? (startCode ? [startCode] : []))
  const [codeInput, setCodeInput] = useState('')
  const [taken, setTaken] = useState<null | { code: string; name: string; id: string }>(null)
  const [packs, setPacks] = useState<PackDraft[]>(() => ((product.packagings ?? []) as any[]).map((k) => ({
    id: k.id, label: k.label, units: str(k.units), price_detail: str(k.price_detail), price_demi_gros: str(k.price_demi_gros), price_gros: str(k.price_gros), barcode: str(k.barcode),
  })))
  const [opening, setOpening] = useState<Record<string, string>>({})
  const [chain, setChain] = useState(chainStart)
  const [newFamily, setNewFamily] = useState<string | null>(null)
  const [done, setDone] = useState(0)
  // The picture: kept as it is, replaced by a new one, or removed; written beside the database once the product is saved.
  const book = usePictureBook()
  const savedPicture = usePictureUrl(product.id)
  const [pic, setPic] = useState<{ op: 'keep' } | { op: 'put'; picture: Picture; url: string } | { op: 'remove' }>({ op: 'keep' })
  const draftUrl = pic.op === 'put' ? pic.url : null
  useEffect(() => () => forgetUrl(draftUrl), [draftUrl])
  const pictureShown = pic.op === 'put' ? pic.url : pic.op === 'remove' ? null : savedPicture
  const codeRef = useRef<HTMLInputElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const priceRef = useRef<HTMLInputElement>(null)
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((x) => ({ ...x, [k]: v }))
  const setPack = (i: number, k: keyof PackDraft, v: string) => setPacks((list) => list.map((p, j) => (j === i ? { ...p, [k]: v } : p)))

  useEffect(() => { (startCode ? nameRef : codeRef).current?.focus() }, [startCode])

  /** Takes a scanned or typed code: refused with the owner's name when another product holds it. */
  const addCode = async (raw: string) => {
    const code = cleanCode(raw)
    setCodeInput('')
    setTaken(null)
    if (!code) return
    if (codes.includes(code) || packs.some((k) => k.barcode.trim() === code)) { nameRef.current?.focus(); return }
    const hit = await run(() => rpc('find_barcode', { p_org: s.org, p_code: code }))
    if (!hit) return
    if (hit.found && hit.product_id !== product.id) { setTaken({ code, name: hit.name, id: hit.product_id }); return }
    setCodes((c) => (c.includes(code) ? c : [...c, code]))
    if (!f.name.trim()) nameRef.current?.focus(); else if (!f.price_detail.trim()) priceRef.current?.focus()
  }
  useScanner((code) => { void addCode(code) })

  const makeCode = () => run(async () => {
    const r = await rpc('next_internal_barcode', { p_org: s.org })
    setCodes((c) => [...c, r.barcode])
    nameRef.current?.focus()
  })

  const cost = num(f.cost_price)
  const marginOf = (v: string, fallback?: string) => {
    const price = num(v) ?? (fallback !== undefined ? num(fallback) : null)
    if (!seeCost || cost === null || cost <= 0 || price === null || price <= 0) return null
    return price < cost
      ? <span className="font-bold text-warn">{t('catalog.below_cost')}</span>
      : t('catalog.margin', { amount: money(price - cost), pct: Math.round(((price - cost) / price) * 100) })
  }
  const d = num(f.price_detail), dg = num(f.price_demi_gros), g = num(f.price_gros)
  const order = d !== null && ((dg !== null && dg > d) || (g !== null && g > (dg ?? d)))
  const df = dg === null ? null : num(f.demi_gros_from), gf = g === null ? null : num(f.gros_from)
  const stepsOrder = df !== null && gf !== null && gf < df
  // Only a code entered now is questioned: one already saved is what the product carries.
  const wrongCheck = codes.find((c) => codeKind(c) === 'wrong_check' && !(product.barcodes ?? []).includes(c))

  const save = () => run(async () => {
    if ([f.price_detail, f.price_demi_gros, f.price_gros, f.demi_gros_from, f.gros_from, f.cost_price, f.min_stock, f.vat, ...Object.values(opening),
      ...packs.flatMap((k) => [k.units, k.price_detail, k.price_demi_gros, k.price_gros])].some(notNumber)) {
      toast(t('catalog.bad_number'), 'bad')
      return
    }
    const typed = cleanCode(codeInput)
    const barcodes = typed && !codes.includes(typed) ? [...codes, typed] : codes
    let familyId: string | null = f.family_id || null
    if (newFamily !== null && newFamily.trim()) familyId = (await rpc('upsert_family', { p_org: s.org, p_family: { name: newFamily.trim() } })).id
    let saved: { id?: string } | null = null
    try {
      saved = await rpc('upsert_product', { p_org: s.org, p_product: {
        id: product.id, name: f.name, name_ar: f.name_ar, family_id: familyId, unit: f.unit, sold_by_weight: f.weight, vat_rate: num(f.vat),
        price_detail: num(f.price_detail), price_demi_gros: num(f.price_demi_gros), price_gros: num(f.price_gros),
        demi_gros_from: df, gros_from: gf,
        ...(seeCost ? { cost_price: num(f.cost_price) } : {}),
        min_stock: num(f.min_stock) ?? 0, is_active: f.is_active, barcodes,
        packagings: packs.filter((k) => k.label.trim() || k.units.trim()).map((k) => ({
          id: k.id, label: k.label, units: num(k.units), price_detail: num(k.price_detail), price_demi_gros: num(k.price_demi_gros), price_gros: num(k.price_gros), barcode: cleanCode(k.barcode),
        })),
        ...(isNew && stockOn ? { opening_stocks: Object.entries(opening).map(([warehouse_id, v]) => ({ warehouse_id, qty: num(v) ?? 0 })).filter((o) => o.qty > 0) } : {}),
      } })
    } catch (e) {
      // The database names the product that already holds the code: say it in the form, where the code is.
      if (e instanceof HriError && e.code === 'barcode_taken' && e.detail?.product) {
        setTaken({ code: String(e.detail.barcode), name: String(e.detail.product), id: String(e.detail.product_id) })
        throw new HriError('cancelled')
      }
      throw e
    }
    // The product is in; its picture follows, under the product's id.
    const pid = saved?.id ?? product.id
    if (pid) await usual.save(pid)
    let kept = true
    if (pid && pic.op !== 'keep') {
      try { if (pic.op === 'put') await book.put(pid, pic.picture); else await book.remove(pid) } catch { kept = false }
    }
    if (kept) toast(t('common.saved')); else toast(t('pic.not_kept'), 'bad')
    if (chain && isNew) {
      // Next product: the family, the unit and the VAT rate usually stay the same along a shelf.
      setF({ ...start(), name: '', name_ar: '', price_detail: '', price_demi_gros: '', price_gros: '', demi_gros_from: '', gros_from: '', cost_price: '', min_stock: '',
        family_id: familyId ?? '', unit: f.unit, weight: f.weight, vat: f.vat })
      setCodes([]); setCodeInput(''); setPacks([]); setOpening({}); setNewFamily(null); setTaken(null); setPic({ op: 'keep' }); usual.reset()
      setDone((n) => n + 1)
      families.reload()
      onSaved(true)
      codeRef.current?.focus()
    } else onSaved()
  })

  const priceField = (k: 'price_detail' | 'price_demi_gros' | 'price_gros', level: 'detail' | 'demi_gros' | 'gros') => (
    <Field label={t(`level.${level}`)} hint={marginOf(f[k], k === 'price_detail' ? undefined : f.price_detail)}>
      <input ref={k === 'price_detail' ? priceRef : undefined} className="input num" dir="ltr" inputMode="decimal" value={f[k]} onChange={(e) => set(k, e.target.value)}
        placeholder={k === 'price_detail' ? '' : t('catalog.same_as_retail')} />
    </Field>
  )

  return (
    <Modal wide title={isNew ? t('stock.new_product') : t('catalog.edit')}
      sub={isNew && chain ? t('catalog.chain_sub', { n: done }) : isNew ? t('catalog.scan_first') : nm(product)} onClose={onClose} help={<HelpButton id="stock.product" />}
      footer={<>
        {isNew && <label className="me-auto flex items-center gap-2 text-[13px] font-bold text-body"><Toggle on={chain} onChange={setChain} label={t('catalog.chain')} />{t('catalog.chain')}</label>}
        <Button variant="ghost" onClick={onClose}>{chain && done > 0 ? t('common.done') : t('common.cancel')}</Button>
        <Button busy={busy} onClick={save}>{chain && isNew ? t('catalog.save_next') : t('common.save')}</Button>
      </>}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <button type="submit" className="hidden" tabIndex={-1} aria-hidden />
        {/* Barcodes first: scan, and the code is in. */}
        <div className="rounded-btn border border-line p-3">
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t('catalog.barcode')} className="min-w-[200px] flex-1" hint={t('catalog.barcode_hint')}>
              <div className="relative">
                <ScanLine className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
                <input ref={codeRef} data-scan="own" className="input num ps-9" dir="ltr" inputMode="numeric" autoComplete="off" value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value)} placeholder={t('catalog.barcode_ph')}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addCode(codeInput) } }} />
              </div>
            </Field>
            <CameraButton label />
            <Button type="button" variant="soft" size="sm" icon={<Sparkles className="h-4 w-4" />} onClick={makeCode}>{t('catalog.make_code')}</Button>
          </div>
          {codes.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <div className="flex flex-wrap gap-1.5">
                {codes.map((c) => (
                  <span key={c} className="inline-flex items-center gap-1 rounded-full bg-panel px-2.5 py-1 text-[13px] font-bold text-ink">
                    <span className="num" dir="ltr">{c}</span>
                    {isInternalEan(c) && <Badge tone="brand">{t('catalog.internal')}</Badge>}
                    <button type="button" className="rounded-full p-0.5 text-body hover:bg-line" aria-label={t('catalog.remove_code', { code: c })} onClick={() => setCodes((list) => list.filter((x) => x !== c))}><X className="h-3.5 w-3.5" /></button>
                  </span>
                ))}
              </div>
              <Barcode code={codes[0]} className="h-12 w-auto" height={34} />
            </div>
          )}
          {taken && (
            <div className="mt-3"><Note tone="warn">
              {t('catalog.code_taken', { code: taken.code, product: taken.name })}
              {onOpenOther && <button type="button" className="ms-2 font-bold underline" onClick={() => onOpenOther(taken.id)}>{t('catalog.open_it')}</button>}
            </Note></div>
          )}
          {wrongCheck && <div className="mt-3"><Note tone="warn">{t('catalog.code_check', { code: wrongCheck })}</Note></div>}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('catalog.name')}><input ref={nameRef} className="input" value={f.name} onChange={(e) => set('name', e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !f.price_detail.trim()) { e.preventDefault(); priceRef.current?.focus() } }} /></Field>
          <Field label={t('catalog.name_ar')}><input className="input" dir="rtl" lang="ar" value={f.name_ar} onChange={(e) => set('name_ar', e.target.value)} /></Field>
          <Field label={t('catalog.family')}>
            {newFamily === null ? (
              <select className="input" value={f.family_id} onChange={(e) => { if (e.target.value === '+') setNewFamily(''); else set('family_id', e.target.value) }}>
                <option value="">—</option>
                {((families.data ?? []) as any[]).filter((x) => x.is_active || x.id === f.family_id).map((x) => <option key={x.id} value={x.id}>{nm(x)}</option>)}
                <option value="+">{t('catalog.new_family')}</option>
              </select>
            ) : (
              <div className="flex gap-2">
                <input className="input" autoFocus value={newFamily} onChange={(e) => setNewFamily(e.target.value)} placeholder={t('catalog.family_name')} />
                <Button type="button" variant="ghost" size="sm" onClick={() => setNewFamily(null)}>{t('common.cancel')}</Button>
              </div>
            )}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('catalog.unit')}>
              <select className="input" value={f.unit} onChange={(e) => setF((x) => ({ ...x, unit: e.target.value, weight: e.target.value === 'kg' ? true : e.target.value === 'piece' ? false : x.weight }))}>
                {UNITS.map((u) => <option key={u} value={u}>{t(`unit.${u}`)}</option>)}
              </select>
            </Field>
            {/* A shop outside VAT is not asked for a rate; the product keeps the one it has. */}
            {s.m.settings.vat_subject !== false && (
              <Field label={t('catalog.vat')}>
                <select className="input num" value={String(Number(f.vat))} onChange={(e) => set('vat', e.target.value)}>
                  {[...new Set([...VAT_RATES, Number(f.vat) || 0])].sort((a, b) => a - b).map((r) => <option key={r} value={String(r)}>{r} %</option>)}
                </select>
              </Field>
            )}
          </div>
        </div>
        <label className="flex items-center gap-2 text-[13.5px] font-bold text-body"><Toggle on={f.weight} onChange={(v) => set('weight', v)} label={t('catalog.by_weight')} />{t('catalog.by_weight')}</label>

        <PictureField url={pictureShown} onPicked={(picture) => setPic({ op: 'put', picture, url: pictureUrl(picture) })} onRemove={() => setPic({ op: 'remove' })} />

        <div>
          <div className="mb-1.5 text-[13px] font-bold text-ink">{t('catalog.prices')}</div>
          <div className={cx('grid gap-3', seeCost ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3')}>
            {priceField('price_detail', 'detail')}
            {priceField('price_demi_gros', 'demi_gros')}
            {priceField('price_gros', 'gros')}
            {seeCost && <Field label={t('catalog.cost')}><input className="input num" dir="ltr" inputMode="decimal" value={f.cost_price} onChange={(e) => set('cost_price', e.target.value)} /></Field>}
          </div>
          {order && <div className="mt-2"><Note tone="warn">{t('err.price_levels_order')}</Note></div>}
          {/* The price by quantity: the till lowers the price by itself once the ticket holds that many. */}
          <div className="mt-3 rounded-btn bg-panel/60 p-3">
            <div className="text-[13px] font-bold text-ink">{t('catalog.steps')}</div>
            <p className="mb-2 mt-0.5 text-[12.5px] text-body">{t('catalog.steps_hint')}</p>
            <div className="grid grid-cols-2 gap-3">
              {(['demi_gros', 'gros'] as const).map((lv) => {
                const k = lv === 'demi_gros' ? 'demi_gros_from' : 'gros_from'
                const off = (lv === 'demi_gros' ? dg : g) === null
                return (
                  <Field key={lv} label={t('catalog.step_from', { level: t(`level.${lv}`) })}>
                    <input className="input num" dir="ltr" inputMode="decimal" disabled={off} value={off ? '' : f[k]} onChange={(e) => set(k, e.target.value)}
                      placeholder={off ? t('catalog.step_needs_price') : t(`unit.${f.unit}`)} />
                  </Field>
                )
              })}
            </div>
            {stepsOrder && <div className="mt-2"><Note tone="warn">{t('err.price_steps_order')}</Note></div>}
          </div>
        </div>

        <div>
          <div className="mb-1 text-[13px] font-bold text-ink">{t('catalog.packs')}</div>
          <p className="mb-2 text-[12.5px] text-body">{t('catalog.packs_hint')}</p>
          <div className="space-y-2">
            {packs.map((k, i) => (
              <div key={k.id ?? `new-${i}`} className="grid grid-cols-12 gap-2 rounded-btn bg-panel/60 p-2">
                <input className="input col-span-8 sm:col-span-4" value={k.label} onChange={(e) => setPack(i, 'label', e.target.value)} placeholder={t('catalog.pack_label')} aria-label={t('catalog.pack_name')} />
                <input className="input num col-span-4 sm:col-span-2" dir="ltr" inputMode="decimal" value={k.units} onChange={(e) => setPack(i, 'units', e.target.value)} placeholder={t('catalog.pack_units')} aria-label={t('catalog.pack_units')} />
                <input className="input num col-span-10 sm:col-span-5" dir="ltr" data-scan="own" value={k.barcode} onChange={(e) => setPack(i, 'barcode', e.target.value)} placeholder={t('catalog.pack_code')} aria-label={t('catalog.pack_code')}
                  onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} />
                <button type="button" className="col-span-2 flex items-center justify-center rounded-btn text-body hover:bg-bad-tint hover:text-bad sm:col-span-1" aria-label={t('common.remove')} onClick={() => setPacks((list) => list.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>
                <input className="input num col-span-4" dir="ltr" inputMode="decimal" value={k.price_detail} onChange={(e) => setPack(i, 'price_detail', e.target.value)} placeholder={t('level.detail')} aria-label={t('level.detail')} />
                <input className="input num col-span-4" dir="ltr" inputMode="decimal" value={k.price_demi_gros} onChange={(e) => setPack(i, 'price_demi_gros', e.target.value)} placeholder={t('level.demi_gros')} aria-label={t('level.demi_gros')} />
                <input className="input num col-span-4" dir="ltr" inputMode="decimal" value={k.price_gros} onChange={(e) => setPack(i, 'price_gros', e.target.value)} placeholder={t('level.gros')} aria-label={t('level.gros')} />
              </div>
            ))}
          </div>
          <Button type="button" variant="ghost" size="sm" className="mt-2" icon={<Plus className="h-4 w-4" />}
            onClick={() => setPacks((list) => [...list, { label: '', units: '', price_detail: '', price_demi_gros: '', price_gros: '', barcode: '' }])}>{t('catalog.add_pack')}</Button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('catalog.min_stock')} hint={t('catalog.min_stock_hint')}><input className="input num" dir="ltr" inputMode="decimal" value={f.min_stock} onChange={(e) => set('min_stock', e.target.value)} /></Field>
          {isNew && stockOn && (
            <div>
              <div className="mb-1.5 text-[13px] font-bold text-ink">{t('catalog.opening_stock')}</div>
              <div className="space-y-2">
                {places.map((w) => (
                  <label key={w.id} className="flex items-center gap-2 text-[13.5px] text-body">
                    <span className="min-w-0 flex-1 truncate">{w.name}</span>
                    <input className="input num w-28" dir="ltr" inputMode="decimal" aria-label={t('catalog.opening_in', { place: w.name })} value={opening[w.id] ?? ''} onChange={(e) => setOpening((o) => ({ ...o, [w.id]: e.target.value }))} />
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
        {usual.node}
        <label className="flex items-center gap-2 text-[13.5px] font-bold text-body"><Toggle on={f.is_active} onChange={(v) => set('is_active', v)} label={t('catalog.on_sale')} />{t('catalog.on_sale')}</label>
      </form>
    </Modal>
  )
}

// ───────── Families ─────────
function FamiliesModal({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const list = useLoad(() => rpc('list_families', { p_org: s.org }), [s.org])
  const [rows, setRows] = useState<Record<string, { name: string; name_ar: string }>>({})
  const [fresh, setFresh] = useState({ name: '', name_ar: '' })
  const families = (list.data ?? []) as any[]
  const value = (x: any) => rows[x.id] ?? { name: x.name, name_ar: x.name_ar ?? '' }
  const changed = (x: any) => rows[x.id] !== undefined && (rows[x.id].name !== x.name || rows[x.id].name_ar !== (x.name_ar ?? ''))
  const saveRow = (x: any, extra: Record<string, unknown> = {}) => run(async () => {
    await rpc('upsert_family', { p_org: s.org, p_family: { id: x.id, ...value(x), ...extra } })
    setRows((r) => { const next = { ...r }; delete next[x.id]; return next })
    list.reload()
  }, t('common.saved'))
  const add = () => run(async () => {
    await rpc('upsert_family', { p_org: s.org, p_family: { name: fresh.name, name_ar: fresh.name_ar } })
    setFresh({ name: '', name_ar: '' })
    list.reload()
  }, t('common.saved'))
  return (
    <Modal title={t('catalog.families')} sub={t('catalog.families_sub')} onClose={onClose} footer={<Button variant="ghost" onClick={onClose}>{t('common.done')}</Button>}>
      {list.error ? <Refused error={list.error} /> : list.loading && !list.data ? <Spinner /> : (
        <div className="space-y-2">
          {families.map((x) => (
            <div key={x.id} className={cx('flex flex-wrap items-center gap-2', !x.is_active && 'opacity-60')}>
              <input className="input min-w-[120px] flex-1" aria-label={t('catalog.family_name')} value={value(x).name} onChange={(e) => setRows((r) => ({ ...r, [x.id]: { ...value(x), name: e.target.value } }))} />
              <input className="input min-w-[120px] flex-1" dir="rtl" lang="ar" aria-label={t('catalog.name_ar')} value={value(x).name_ar} onChange={(e) => setRows((r) => ({ ...r, [x.id]: { ...value(x), name_ar: e.target.value } }))} />
              <span className="num w-10 text-end text-[12.5px] text-body" title={t('stock.products')}>{x.products}</span>
              <Toggle on={x.is_active} disabled={busy} onChange={(v) => saveRow(x, { is_active: v })} label={t('catalog.family_active', { family: x.name })} />
              {changed(x) && <Button size="sm" busy={busy} onClick={() => saveRow(x)}>{t('common.save')}</Button>}
            </div>
          ))}
          <form className="flex flex-wrap items-center gap-2 border-t border-line pt-3" onSubmit={(e) => { e.preventDefault(); void add() }}>
            <input className="input min-w-[120px] flex-1" placeholder={t('catalog.family_name')} value={fresh.name} onChange={(e) => setFresh((x) => ({ ...x, name: e.target.value }))} />
            <input className="input min-w-[120px] flex-1" dir="rtl" lang="ar" placeholder={t('catalog.name_ar')} value={fresh.name_ar} onChange={(e) => setFresh((x) => ({ ...x, name_ar: e.target.value }))} />
            <Button type="submit" size="sm" busy={busy} disabled={!fresh.name.trim()} icon={<Plus className="h-4 w-4" />}>{t('catalog.add_family')}</Button>
          </form>
        </div>
      )}
    </Modal>
  )
}
