// Labels: products with their price and barcode, on A4 sheets of self-adhesive labels, and price
// labels for the shelf edge. Products are picked by name, by family, by scanning, or from today's deliveries.
import { useMemo, useState } from 'react'
import { PackagePlus, Printer, Search, Tags, Trash2, Truck } from 'lucide-react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useScanner } from '../../lib/scanner'
import { useSession } from '../../lib/session'
import { Button, Card, Empty, Field, Note, Refused, Seg, Spinner, cx, useAction, useLoad, useToast } from '../../ui/kit'
import { num } from '../Catalog'
import { Barcode } from './Barcode'

/** Sheets sold in Morocco's stationers: sizes in millimetres, columns and rows per A4 page. */
export const LABEL_SIZES = {
  small: { cols: 5, rows: 13, w: 38.1, h: 21.2, top: 10.7, side: 9.75 },
  medium: { cols: 3, rows: 8, w: 70, h: 37, top: 0.5, side: 0 },
  shelf: { cols: 3, rows: 7, w: 70, h: 42.3, top: 0.5, side: 0 },
} as const
export type LabelSize = keyof typeof LABEL_SIZES
type Level = 'detail' | 'demi_gros' | 'gros'

interface Pick { product: any; copies: string }

const priceOf = (p: any, level: Level) => Number((level === 'gros' ? p.price_gros ?? p.price_demi_gros : level === 'demi_gros' ? p.price_demi_gros : null) ?? p.price_detail)

export function LabelsTab() {
  const { t, money, nm } = useI18n()
  const s = useSession()
  const toast = useToast()
  const { busy, run } = useAction()
  const list = useLoad(() => rpc('list_products', { p_org: s.org, p_include_inactive: false }), [s.org])
  const families = useLoad(() => rpc('list_families', { p_org: s.org }), [s.org])
  const all = (list.data ?? []) as any[]
  const [picks, setPicks] = useState<Pick[]>([])
  const [q, setQ] = useState('')
  const [fam, setFam] = useState('')
  const [size, setSize] = useState<LabelSize>('medium')
  const [level, setLevel] = useState<Level>('detail')
  // Today's deliveries give one shelf label per product; "one per unit received" is a choice for who stickers each item.
  const [perUnit, setPerUnit] = useState(false)

  const add = (products: any[], copies = 1) => setPicks((list) => {
    const next = [...list]
    for (const p of products) {
      const i = next.findIndex((x) => x.product.id === p.id)
      if (i >= 0) next[i] = { ...next[i], copies: String((num(next[i].copies) ?? 0) + copies) }
      else next.push({ product: p, copies: String(copies) })
    }
    return next
  })

  // A scan adds one label of the product (a carton's code too: the label is for the product).
  useScanner((code) => {
    if (document.querySelector('[role=dialog]')) return
    const local = all.find((p) => (p.barcodes ?? []).includes(code) || (p.packagings ?? []).some((k: any) => k.barcode === code))
    if (local) { add([local]); return }
    void run(async () => {
      const hit = await rpc('find_barcode', { p_org: s.org, p_code: code })
      const p = hit.found ? all.find((x) => x.id === hit.product_id) : null
      if (p) add([p]); else toast(t('catalog.unknown_code', { code }), 'bad')
    })
  })

  const today = () => run(async () => {
    const rows: any[] = await rpc('received_today', { p_org: s.org })
    const found = rows.map((r) => ({ p: all.find((x) => x.id === r.product_id), n: perUnit ? Math.max(1, Math.round(Number(r.qty))) : 1 })).filter((x) => x.p)
    if (found.length === 0) { toast(t('labels.none_today'), 'bad'); return }
    for (const x of found) add([x.p], x.n)
  })

  const needle = q.trim().toLowerCase()
  const matches = needle ? all.filter((p) => p.name.toLowerCase().includes(needle) || (p.name_ar ?? '').includes(q.trim()) || (p.barcodes ?? []).includes(q.trim())).slice(0, 8) : []
  const labels = useMemo(() => picks.flatMap((x) => Array.from({ length: Math.min(Math.max(Math.round(num(x.copies) ?? 0), 0), 500) }, () => x.product)), [picks])
  const noCode = picks.filter((x) => !(x.product.barcodes ?? [])[0]).length
  const spec = LABEL_SIZES[size]
  const perPage = spec.cols * spec.rows
  const pages = Array.from({ length: Math.ceil(labels.length / perPage) }, (_, i) => labels.slice(i * perPage, (i + 1) * perPage))

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card className="p-4">
          <div className="mb-1 text-[15px] font-extrabold text-ink">{t('labels.pick')}</div>
          <p className="mb-3 text-[13px] text-body">{t('labels.pick_sub')}</p>
          {list.error ? <Refused error={list.error} /> : list.loading && !list.data ? <Spinner /> : (
            <div className="space-y-3">
              <div className="relative">
                <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
                <input className="input ps-9" placeholder={t('labels.search')} value={q} onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.defaultPrevented && matches[0]) { e.preventDefault(); add([matches[0]]); setQ('') } }} />
              </div>
              {matches.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {matches.map((p) => (
                    <button key={p.id} type="button" className="rounded-full border border-line bg-white px-3 py-1 text-[13px] font-bold text-ink hover:border-brand hover:text-brand"
                      onClick={() => { add([p]); setQ('') }}>+ {nm(p)}</button>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-end gap-2">
                <Field label={t('catalog.family')} className="min-w-[160px] flex-1">
                  <select className="input" value={fam} onChange={(e) => setFam(e.target.value)}>
                    <option value="">—</option>
                    {((families.data ?? []) as any[]).filter((f) => f.is_active).map((f) => <option key={f.id} value={f.id}>{nm(f)}</option>)}
                  </select>
                </Field>
                <Button type="button" variant="soft" size="sm" disabled={!fam} icon={<PackagePlus className="h-4 w-4" />}
                  onClick={() => add(all.filter((p) => p.family_id === fam))}>{t('labels.add_family')}</Button>
                <Button type="button" variant="ghost" size="sm" busy={busy} icon={<Truck className="h-4 w-4" />} onClick={today}>{t('labels.add_today')}</Button>
              </div>
              <label className="flex items-center gap-2 text-[13px] font-bold text-body">
                <input type="checkbox" className="h-4 w-4" checked={perUnit} onChange={(e) => setPerUnit(e.target.checked)} />
                {t('labels3.per_unit')}
              </label>
            </div>
          )}
        </Card>
        <Card className="p-4">
          <div className="mb-3 text-[15px] font-extrabold text-ink">{t('labels.options')}</div>
          <div className="space-y-3">
            <Field label={t('labels.size')}>
              <select className="input" value={size} onChange={(e) => setSize(e.target.value as LabelSize)}>
                {(Object.keys(LABEL_SIZES) as LabelSize[]).map((k) => <option key={k} value={k}>{t(`labels.size_${k}`)}</option>)}
              </select>
            </Field>
            <Field label={t('labels.price_level')}>
              <Seg value={level} onChange={setLevel} options={(['detail', 'demi_gros', 'gros'] as Level[]).map((l) => ({ value: l, label: t(`level.${l}`) }))} />
            </Field>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button icon={<Printer className="h-4 w-4" />} disabled={labels.length === 0} onClick={() => window.print()}>{t('labels.print', { n: labels.length })}</Button>
              {picks.length > 0 && <Button variant="ghost" onClick={() => setPicks([])}>{t('labels.clear')}</Button>}
            </div>
            {labels.length > 0 && <div className="text-[12.5px] text-body">{t('labels.sheets', { n: pages.length, per: perPage })}</div>}
          </div>
        </Card>
      </div>

      <Card className="overflow-hidden">
        {picks.length === 0 ? <Empty icon={<Tags className="h-5 w-5" />} title={t('labels.empty')} sub={t('labels.empty_sub')} /> : (
          <div className="overflow-x-auto" data-scroll="table">
            <table className="w-full sm:min-w-[520px]">
              <thead><tr><th className="th">{t('stock.product')}</th><th className="th text-end">{t('labels.price')}</th><th className="th text-end">{t('labels.copies')}</th><th className="th" /></tr></thead>
              <tbody>
                {picks.map((x, i) => (
                  <tr key={x.product.id} className="row">
                    <td className="td"><div className="font-bold">{nm(x.product)}</div>
                      <div className="num text-[12px] text-body" dir="ltr">{(x.product.barcodes ?? [])[0] ?? ''}</div></td>
                    <td className="td num text-end">{money(priceOf(x.product, level))}</td>
                    <td className="td text-end"><input className="input num ms-auto w-20 text-end" dir="ltr" inputMode="numeric" aria-label={t('labels.copies_of', { product: nm(x.product) })}
                      value={x.copies} onChange={(e) => setPicks((list) => list.map((y, j) => (j === i ? { ...y, copies: e.target.value } : y)))} /></td>
                    <td className="td"><button type="button" className="rounded-btn p-2 text-body hover:bg-bad-tint hover:text-bad" aria-label={t('common.remove')}
                      onClick={() => setPicks((list) => list.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {noCode > 0 && <div className="p-3"><Note tone="warn">{t('labels.no_code', { n: noCode })}</Note></div>}
      </Card>

      {labels.length > 0 && (
        <div className="overflow-x-auto rounded-card border border-line bg-panel p-3" data-scroll="sheet">
          <div className="print-sheet" data-testid="label-sheet">
            {pages.map((page, n) => (
              <div key={n} className="label-page mx-auto bg-white" style={{
                width: '210mm', height: '297mm', boxSizing: 'border-box', padding: `${LABEL_SIZES[size].top}mm ${LABEL_SIZES[size].side}mm`,
                display: 'grid', gridTemplateColumns: `repeat(${spec.cols}, ${spec.w}mm)`, gridAutoRows: `${spec.h}mm`,
                justifyContent: 'center', breakAfter: n < pages.length - 1 ? 'page' : 'auto', marginBottom: n < pages.length - 1 ? '12px' : 0,
              }}>
                {page.map((p, i) => <Label key={`${n}-${i}`} product={p} size={size} price={priceOf(p, level)} />)}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/** One label. The shelf label puts the price first, big, for reading from the aisle. */
function Label({ product, size, price }: { product: any; size: LabelSize; price: number }) {
  const { t, money, nm } = useI18n()
  const code: string | undefined = (product.barcodes ?? [])[0]
  const weight = product.unit && product.unit !== 'piece'
  const perUnit = weight ? ` / ${t(`unit.${product.unit}`)}` : ''
  if (size === 'shelf') {
    return (
      <div className="label flex flex-col justify-between overflow-hidden border border-dashed border-line p-[2.5mm] text-ink" dir="auto">
        <div className="truncate text-[11pt] font-bold leading-tight">{nm(product)}</div>
        <div className="num text-[22pt] font-extrabold leading-none" dir="ltr">{money(price)}<span className="text-[10pt] font-bold">{perUnit}</span></div>
        <div className="flex items-end justify-between gap-2">
          <span className="text-[7pt] text-body">{product.family_name ?? ''}</span>
          {code && <Barcode code={code} height={22} className="h-[10mm] w-auto" />}
        </div>
      </div>
    )
  }
  const small = size === 'small'
  return (
    <div className={cx('label flex flex-col items-center justify-between overflow-hidden text-center text-ink', small ? 'p-[1mm]' : 'p-[2mm]')} dir="auto">
      <div className={cx('w-full truncate font-bold leading-tight', small ? 'text-[6.5pt]' : 'text-[9pt]')}>{nm(product)}</div>
      {code && <Barcode code={code} height={small ? 26 : 36} className={small ? 'h-[11mm] w-auto' : 'h-[17mm] w-auto'} />}
      <div className={cx('num font-extrabold leading-none', small ? 'text-[8pt]' : 'text-[12pt]')} dir="ltr">{money(price)}{perUnit}</div>
    </div>
  )
}
