// The product list: three prices, packs and barcodes.
import { useState } from 'react'
import { Package, Plus, Search, Trash2 } from 'lucide-react'
import { newId, rpc } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import { Badge, Button, Card, Empty, Field, Modal, Note, Refused, Spinner, Toggle, cx, useAction, useLoad } from '../ui/kit'

const num = (v: string) => { const n = Number(String(v).replace(',', '.')); return v === '' || Number.isNaN(n) ? null : n }
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v))

// ───────── Products ─────────
export function ProductsTab() {
  const { t, money, nm } = useI18n()
  const s = useSession()
  const [q, setQ] = useState('')
  const [all, setAll] = useState(false)
  const list = useLoad(() => rpc('list_products', { p_org: s.org, p_search: q || null, p_include_inactive: all }), [s.org, q, all])
  const [edit, setEdit] = useState<any | null>(null)
  const rows: any[] = list.data ?? []
  const canEdit = s.can('catalog.manage')
  const seeCost = s.can('cost.view')
  return (
    <>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-3">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
            <input className="input ps-9" placeholder={t('stock.search')} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {canEdit && <label className="flex items-center gap-2 text-[13.5px] font-bold text-body"><Toggle on={all} onChange={setAll} label={t('catalog.show_retired')} />{t('catalog.show_retired')}</label>}
          {canEdit && <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setEdit({})}>{t('stock.new_product')}</Button>}
        </div>
        {list.error ? <Refused error={list.error} /> : list.loading && !list.data ? <Spinner /> : rows.length === 0 ? <Empty icon={<Package className="h-5 w-5" />} title={t('stock.none')} /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead><tr>
                <th className="th">{t('stock.product')}</th>
                <th className="th text-end">{t('level.detail')}</th><th className="th text-end">{t('level.demi_gros')}</th><th className="th text-end">{t('level.gros')}</th>
                {seeCost && <th className="th text-end">{t('catalog.cost')}</th>}
                <th className="th">{t('catalog.packs')}</th>
              </tr></thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id} className={cx('row', canEdit && 'cursor-pointer hover:bg-brand-tint/40', !p.is_active && 'opacity-55')} onClick={() => canEdit && setEdit(p)}>
                    <td className="td"><div className="font-bold">{nm(p)}{!p.is_active && <Badge className="ms-2">{t('catalog.retired')}</Badge>}</div>
                      <div className="text-[12px] text-body">{p.family_name}{p.barcodes?.[0] ? <span className="num" dir="ltr"> · {p.barcodes[0]}</span> : null}</div></td>
                    <td className="td num text-end font-bold">{money(p.price_detail, false)}</td>
                    <td className="td num text-end">{p.price_demi_gros == null ? '—' : money(p.price_demi_gros, false)}</td>
                    <td className="td num text-end">{p.price_gros == null ? '—' : money(p.price_gros, false)}</td>
                    {seeCost && <td className="td num text-end text-body">{p.cost_price == null ? '—' : money(p.cost_price, false)}</td>}
                    <td className="td"><span className="flex flex-wrap gap-1">{(p.packagings as any[]).map((k) => <Badge key={k.id} tone="brand">{packLabel(nm(k), k.units)}</Badge>)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {edit && <ProductForm product={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); list.reload() }} />}
    </>
  )
}

/** "Carton ×12": the size is added only when the pack's own name does not already say it. */
function packLabel(name: string, units: number | string) {
  const said = new RegExp(`[×x]\\s*${String(units).replace('.', '\\.')}(?![\\d.,])`, 'i')
  return said.test(name) ? name : `${name} ×${units}`
}

interface PackRow { id?: string; label: string; units: string; price_detail: string; price_demi_gros: string; price_gros: string; barcode: string }

export function ProductForm({ product, onClose, onSaved }: { product: any; onClose: () => void; onSaved: () => void }) {
  const { t, nm } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const isNew = !product.id
  const families = useLoad(() => rpc('list_families', { p_org: s.org }), [s.org])
  const seeCost = s.can('cost.view')
  const [f, setF] = useState({
    name: str(product.name), name_ar: str(product.name_ar), family_id: str(product.family_id), unit: product.unit ?? 'piece',
    price_detail: str(product.price_detail), price_demi_gros: str(product.price_demi_gros), price_gros: str(product.price_gros),
    cost_price: str(product.cost_price), min_stock: str(product.min_stock ?? ''), barcode: str(product.barcodes?.[0]),
    is_active: product.is_active ?? true, opening: '', opening_wh: s.register?.warehouse_id ?? s.m.warehouses[0]?.id ?? '',
  })
  const [packs, setPacks] = useState<PackRow[]>(() => ((product.packagings ?? []) as any[]).map((k) => ({
    id: k.id, label: str(k.label), units: str(k.units), price_detail: str(k.price_detail), price_demi_gros: str(k.price_demi_gros), price_gros: str(k.price_gros), barcode: str(k.barcode),
  })))
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value })
  const setPack = (i: number, k: keyof PackRow, v: string) => setPacks(packs.map((p, j) => (j === i ? { ...p, [k]: v } : p)))
  const detail = num(f.price_detail), demi = num(f.price_demi_gros), gros = num(f.price_gros)
  const orderBad = detail !== null && ((demi !== null && demi > detail) || (gros !== null && gros > (demi ?? detail)))
  const save = () => run(async () => {
    await rpc('upsert_product', { p_org: s.org, p_product: {
      id: product.id, name: f.name, name_ar: f.name_ar, family_id: f.family_id || null, unit: f.unit, sold_by_weight: f.unit === 'kg',
      price_detail: detail, price_demi_gros: demi, price_gros: gros, ...(seeCost ? { cost_price: num(f.cost_price) } : {}),
      min_stock: num(f.min_stock) ?? 0, is_active: f.is_active, barcodes: f.barcode.trim() ? [f.barcode.trim()] : [],
      packagings: packs.filter((k) => k.label.trim()).map((k) => ({ id: k.id, label: k.label, units: num(k.units), price_detail: num(k.price_detail), price_demi_gros: num(k.price_demi_gros), price_gros: num(k.price_gros), barcode: k.barcode })),
      ...(isNew && (num(f.opening) ?? 0) > 0 ? { opening_stock: { warehouse_id: f.opening_wh, qty: num(f.opening) } } : {}),
    } })
    onSaved()
  }, t('common.saved'))
  return (
    <Modal wide title={isNew ? t('stock.new_product') : t('catalog.edit')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={f.name.trim().length < 2 || detail === null || orderBad} onClick={save}>{t('common.save')}</Button>
      </>}>
      <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('catalog.name')}><input className="input" autoFocus value={f.name} onChange={set('name')} /></Field>
          <Field label={t('catalog.name_ar')}><input className="input font-ar" dir="rtl" value={f.name_ar} onChange={set('name_ar')} /></Field>
          <Field label={t('catalog.family')}>
            <select className="input" value={f.family_id} onChange={set('family_id')}>
              <option value="">—</option>
              {((families.data ?? []) as any[]).map((x) => <option key={x.id} value={x.id}>{nm(x)}</option>)}
            </select>
          </Field>
          <Field label={t('catalog.unit')}>
            <select className="input" value={f.unit} onChange={set('unit')}>{['piece', 'kg', 'l', 'm'].map((u) => <option key={u} value={u}>{t(`unit.${u}`)}</option>)}</select>
          </Field>
        </div>

        <div>
          <h3 className="mb-2 text-[12px] font-bold uppercase tracking-wider text-mute">{t('catalog.prices')}</h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label={t('level.detail')}><input className="input num font-bold" dir="ltr" inputMode="decimal" value={f.price_detail} onChange={set('price_detail')} /></Field>
            <Field label={t('level.demi_gros')}><input className="input num" dir="ltr" inputMode="decimal" value={f.price_demi_gros} onChange={set('price_demi_gros')} /></Field>
            <Field label={t('level.gros')}><input className="input num" dir="ltr" inputMode="decimal" value={f.price_gros} onChange={set('price_gros')} /></Field>
            {seeCost && <Field label={t('catalog.cost')}><input className="input num" dir="ltr" inputMode="decimal" value={f.cost_price} onChange={set('cost_price')} /></Field>}
          </div>
          {orderBad && <div className="mt-2"><Note tone="bad">{t('err.price_levels_order')}</Note></div>}
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-[12px] font-bold uppercase tracking-wider text-mute">{t('catalog.packs')}</h3>
            <Button size="sm" variant="soft" icon={<Plus className="h-4 w-4" />} onClick={() => setPacks([...packs, { label: '', units: '', price_detail: '', price_demi_gros: '', price_gros: '', barcode: '' }])}>{t('catalog.add_pack')}</Button>
          </div>
          {packs.length === 0 ? <p className="text-[13px] text-body">{t('catalog.packs_hint')}</p> : (
            <div className="space-y-2">
              {packs.map((k, i) => (
                <div key={i} className="grid grid-cols-2 gap-2 rounded-btn border border-line p-2 sm:grid-cols-[1.3fr_.7fr_1fr_1fr_1fr_1.2fr_auto]">
                  <input className="input" placeholder={t('catalog.pack_label')} value={k.label} onChange={(e) => setPack(i, 'label', e.target.value)} />
                  <input className="input num" dir="ltr" inputMode="decimal" placeholder={t('catalog.pack_units')} value={k.units} onChange={(e) => setPack(i, 'units', e.target.value)} />
                  <input className="input num" dir="ltr" inputMode="decimal" placeholder={t('level.detail')} value={k.price_detail} onChange={(e) => setPack(i, 'price_detail', e.target.value)} />
                  <input className="input num" dir="ltr" inputMode="decimal" placeholder={t('level.demi_gros')} value={k.price_demi_gros} onChange={(e) => setPack(i, 'price_demi_gros', e.target.value)} />
                  <input className="input num" dir="ltr" inputMode="decimal" placeholder={t('level.gros')} value={k.price_gros} onChange={(e) => setPack(i, 'price_gros', e.target.value)} />
                  <input className="input num" dir="ltr" placeholder={t('catalog.barcode')} value={k.barcode} onChange={(e) => setPack(i, 'barcode', e.target.value)} />
                  <button type="button" aria-label={t('common.remove')} className="rounded-btn p-2 text-body hover:bg-bad-tint hover:text-bad" onClick={() => setPacks(packs.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('catalog.barcode')}><input className="input num" dir="ltr" value={f.barcode} onChange={set('barcode')} /></Field>
          <Field label={t('catalog.min_stock')} hint={t('catalog.min_stock_hint')}><input className="input num" dir="ltr" inputMode="decimal" value={f.min_stock} onChange={set('min_stock')} /></Field>
          {isNew && s.can('stock.manage') && (
            <Field label={t('catalog.opening_stock')}>
              <div className="flex gap-2">
                <input className="input num w-24" dir="ltr" inputMode="decimal" placeholder="0" value={f.opening} onChange={set('opening')} />
                <select className="input" value={f.opening_wh} onChange={set('opening_wh')}>{s.m.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
              </div>
            </Field>
          )}
          {!isNew && (
            <label className="flex items-center gap-2 self-end pb-2 text-[13.5px] font-bold text-body"><Toggle on={f.is_active} onChange={(v) => setF({ ...f, is_active: v })} label={t('catalog.on_sale')} />{t('catalog.on_sale')}</label>
          )}
        </div>
      </div>
    </Modal>
  )
}
