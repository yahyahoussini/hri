// Catalogue tools: bring a whole product list in from a spreadsheet (pasted cells or a CSV file) with a
// preview that says what is wrong with each row; take the catalogue and the stock out as CSV files;
// change many prices at once, after seeing every new price.
import { useState } from 'react'
import { Download, FileUp, Percent, Upload } from 'lucide-react'
import { HriError, rpc } from '../../lib/api'
import { csvFile, parseTable } from '../../lib/barcode'
import { translate, useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Badge, Button, Card, Field, Note, Seg, Toggle, cx, useAction, useLoad, useToast } from '../../ui/kit'
import { num } from '../Catalog'

type Part = 'import' | 'export' | 'prices'

export function ToolsTab() {
  const { t } = useI18n()
  const [part, setPart] = useState<Part>('import')
  return (
    <div className="space-y-4">
      <Seg value={part} onChange={setPart} options={[
        { value: 'import', label: t('tools.import') }, { value: 'export', label: t('tools.export') }, { value: 'prices', label: t('tools.prices') },
      ]} />
      {part === 'import' && <ImportPart />}
      {part === 'export' && <ExportPart />}
      {part === 'prices' && <PricesPart />}
    </div>
  )
}

// ───────── Import ─────────
// The two quantities of the price by quantity come last: a pasted table with no header keeps its eleven columns.
export const COLUMNS = ['barcode', 'name', 'name_ar', 'family', 'unit', 'price_detail', 'price_demi_gros', 'price_gros', 'cost_price', 'stock', 'min_stock',
  'demi_gros_from', 'gros_from'] as const
type Column = (typeof COLUMNS)[number]

/** A header cell made comparable: no case, no accents, no spaces or signs. */
const squash = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9؀-ۿ]/g, '')

/** What other spreadsheets call the columns, beside our own names in the three languages. */
const ALIASES: Record<Column, string[]> = {
  barcode: ['code', 'codebarre', 'codesbarres', 'ean', 'ean13', 'gencod', 'gtin', 'upc', 'barcode', 'الباركود', 'الكود'],
  name: ['nom', 'designation', 'libelle', 'produit', 'article', 'name', 'product', 'الاسم', 'المنتج', 'السلعة'],
  name_ar: ['nomarabe', 'nomar', 'arabe', 'namear', 'arabicname', 'arabic'],
  family: ['famille', 'categorie', 'rayon', 'family', 'category', 'العائلة', 'الصنف'],
  unit: ['unite', 'unit', 'الوحدة'],
  price_detail: ['prix', 'prixdetail', 'detail', 'prixvente', 'pv', 'price', 'retail', 'retailprice', 'التقسيط', 'الثمن'],
  price_demi_gros: ['demigros', 'prixdemigros', 'semiwholesale', 'نصفالجملة'],
  price_gros: ['gros', 'prixgros', 'wholesale', 'الجملة'],
  cost_price: ['prixachat', 'pa', 'cout', 'cost', 'costprice', 'ثمنالشراء'],
  stock: ['stock', 'quantite', 'qte', 'qty', 'quantity', 'المخزون', 'الكمية'],
  min_stock: ['stockmin', 'minimum', 'seuil', 'alerte', 'minstock', 'stockminimum', 'minimumstock', 'seuildalerte', 'الحدالأدنى'],
  demi_gros_from: ['qtedemigros', 'quantitedemigros', 'demigrosdes', 'palierdemigros', 'seuildemigros', 'semiwholesalefrom', 'semiwholesaleqty', 'كميةنصفالجملة', 'عتبةنصفالجملة'],
  gros_from: ['qtegros', 'quantitegros', 'grosdes', 'paliergros', 'seuilgros', 'qteminigros', 'wholesalefrom', 'wholesaleqty', 'كميةالجملة', 'عتبةالجملة'],
}
function columnOf(cell: string): Column | null {
  const k = squash(cell)
  if (!k) return null
  for (const c of COLUMNS) {
    const own = (['fr', 'ar', 'en'] as const).map((l) => squash(translate(l, `tools.col_${c}`) ?? ''))
    if (own.includes(k) || ALIASES[c].includes(k)) return c
  }
  return null
}

/** Rows of cells into the rows the database reads. The first row is a header when it names two columns or more. */
export function toImportRows(table: string[][]): { rows: Array<Record<Column, string>>; header: boolean } {
  if (table.length === 0) return { rows: [], header: false }
  const named = table[0].map(columnOf)
  const header = named.filter(Boolean).length >= 2
  const order: Array<Column | null> = header ? named : [...COLUMNS]
  const rows = (header ? table.slice(1) : table).map((cells) => {
    const row = Object.fromEntries(COLUMNS.map((c) => [c, ''])) as Record<Column, string>
    order.forEach((c, i) => { if (c && cells[i] !== undefined) row[c] = cells[i] })
    return row
  })
  return { rows, header }
}

function ImportPart() {
  const { t, nm } = useI18n()
  const s = useSession()
  const toast = useToast()
  const { busy, run } = useAction()
  const [text, setText] = useState('')
  const [preview, setPreview] = useState<any | null>(null)
  const [wh, setWh] = useState<string>(s.m.warehouses[0]?.id ?? '')
  const canStock = s.has('stock') && s.can('stock.manage')
  const parsed = toImportRows(parseTable(text))

  const pickFile = async (file: File | undefined) => {
    if (!file) return
    if (file.size > 5_000_000) { toast(t('tools.file_too_big'), 'bad'); return }
    setText(await file.text())
    setPreview(null)
  }
  const send = (dry: boolean) => run(async () => {
    const r = await rpc('import_products', { p_org: s.org, p_rows: parsed.rows, p_dry_run: dry, p_warehouse: canStock ? wh || null : null })
    if (dry) { setPreview(r); return }
    toast(t('tools.imported', { created: r.created, updated: r.updated }))
    setPreview(null)
    setText('')
  })
  const sample = [COLUMNS.map((c) => t(`tools.col_${c}`)).join('\t'), '6111234567896\tThé vert 250 g\tأتاي 250 غ\tÉpicerie\tpiece\t19,50\t18\t17,50\t15\t48\t12\t6\t20'].join('\n')

  return (
    <Card className="p-4">
      <div className="mb-1 text-[15px] font-extrabold text-ink">{t('tools.import_title')}</div>
      <p className="mb-3 text-[13px] text-body">{t('tools.import_sub')}</p>
      <div className="mb-3 flex flex-wrap gap-1.5">{COLUMNS.map((c) => <Badge key={c} tone={c === 'name' || c === 'price_detail' ? 'brand' : 'neutral'}>{t(`tools.col_${c}`)}</Badge>)}</div>
      <div className="space-y-3">
        <textarea className="input min-h-[140px] font-mono text-[12.5px]" dir="auto" value={text} placeholder={sample} aria-label={t('tools.paste')}
          onChange={(e) => { setText(e.target.value); setPreview(null) }} />
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-btn bg-brand-tint px-3 py-1.5 text-[13px] font-bold text-brand hover:bg-brand-lav/60">
            <FileUp className="h-4 w-4" />{t('tools.choose_file')}
            <input type="file" accept=".csv,.txt,.tsv,text/csv,text/plain" className="hidden" onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = '' }} />
          </label>
          {canStock && s.m.warehouses.length > 1 && (
            <select className="input w-auto" aria-label={t('tools.stock_place')} value={wh} onChange={(e) => setWh(e.target.value)}>
              {s.m.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          )}
          <span className="text-[12.5px] text-body">{parsed.rows.length > 0 ? t(parsed.header ? 'tools.rows_header' : 'tools.rows_plain', { n: parsed.rows.length }) : ''}</span>
          <Button variant="soft" className="ms-auto" busy={busy} disabled={parsed.rows.length === 0} onClick={() => send(true)}>{t('tools.check')}</Button>
        </div>
        {preview && (
          <>
            <div className="flex flex-wrap gap-2">
              <Badge tone="ok">{t('tools.will_create', { n: preview.created })}</Badge>
              <Badge tone="brand">{t('tools.will_update', { n: preview.updated })}</Badge>
              {preview.families_created > 0 && <Badge tone="brand">{t('tools.new_families', { n: preview.families_created })}</Badge>}
              {preview.errors > 0 && <Badge tone="bad">{t('tools.bad_rows', { n: preview.errors })}</Badge>}
            </div>
            {preview.errors > 0 && <Note tone="warn">{t('tools.fix_first')}</Note>}
            <div className="max-h-[420px] overflow-auto rounded-btn border border-line" data-scroll="table">
              <table className="w-full min-w-[560px]">
                <thead><tr><th className="th">{t('tools.line')}</th><th className="th">{t('stock.product')}</th><th className="th">{t('catalog.barcode')}</th><th className="th">{t('tools.result')}</th></tr></thead>
                <tbody>
                  {(preview.rows as any[]).map((r) => (
                    <tr key={r.line} className={cx('row', r.action === 'error' && 'bg-bad-tint/40')}>
                      <td className="td num text-body">{r.line + (parsed.header ? 1 : 0)}</td>
                      <td className="td font-bold">{nm(r) || '—'}</td>
                      <td className="td num text-body" dir="ltr">{r.barcode ?? ''}</td>
                      <td className="td">
                        {r.action === 'error'
                          ? <span className="text-[13px] font-bold text-bad">{(r.errors as string[]).map((c) => t(`import.err_${c}`)).join(' · ')}</span>
                          : <span className="flex flex-wrap items-center gap-1.5">
                              <Badge tone={r.action === 'create' ? 'ok' : 'brand'}>{t(r.action === 'create' ? 'tools.action_create' : 'tools.action_update')}</Badge>
                              {r.new_family && <span className="text-[12px] text-body">{t('tools.new_family')}</span>}
                              {r.stock_ignored && <span className="text-[12px] text-body">{t('tools.stock_ignored')}</span>}
                              {r.step_ignored && <span className="text-[12px] text-body">{t('tools.step_ignored')}</span>}
                            </span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end">
              <Button busy={busy} disabled={preview.errors > 0 || preview.created + preview.updated === 0} icon={<Upload className="h-4 w-4" />} onClick={() => send(false)}>
                {t('tools.import_go', { n: preview.created + preview.updated })}
              </Button>
            </div>
          </>
        )}
      </div>
    </Card>
  )
}

// ───────── Export ─────────
function download(name: string, text: string) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

function ExportPart() {
  const { t, lang } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const n = (v: unknown) => (v === null || v === undefined || v === '' ? '' : lang === 'en' ? String(Number(v)) : String(Number(v)).replace('.', ','))
  const day = new Date().toISOString().slice(0, 10)
  const seeCost = s.can('cost.view')
  const seeStock = s.has('stock') && s.can('stock.view')

  const catalogue = () => run(async () => {
    const rows: any[] = await rpc('list_products', { p_org: s.org, p_include_inactive: false })
    const cols = COLUMNS.filter((c) => (c !== 'cost_price' || seeCost) && (c !== 'stock' || seeStock))
    download(`catalogue-${day}.csv`, csvFile([
      cols.map((c) => t(`tools.col_${c}`)),
      ...rows.map((p) => cols.map((c) => c === 'barcode' ? (p.barcodes ?? [])[0] ?? '' : c === 'family' ? p.family_name ?? ''
        : c === 'stock' ? (p.track_stock ? n(p.stock_total) : '') : c === 'name' || c === 'name_ar' || c === 'unit' ? p[c] ?? '' : n(p[c]))),
    ]))
  }, t('tools.exported'))

  const stock = () => run(async () => {
    const o = await rpc('stock_overview', { p_org: s.org })
    const whs: any[] = o.warehouses
    download(`stock-${day}.csv`, csvFile([
      [t('tools.col_name'), t('tools.col_family'), ...whs.map((w) => w.name), t('stock.total'), t('tools.col_min_stock'), ...(seeCost ? [t('tools.col_cost_price'), t('stock.value')] : [])],
      ...(o.products as any[]).map((p) => [p.name, p.family_name ?? '', ...whs.map((w) => n(p.stock[w.id] ?? 0)), n(p.stock_total), n(p.min_stock),
        ...(seeCost ? [n(p.cost_price), n(p.stock_value)] : [])]),
    ]))
  }, t('tools.exported'))

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Card className="p-4">
        <div className="mb-1 text-[15px] font-extrabold text-ink">{t('tools.export_catalogue')}</div>
        <p className="mb-3 text-[13px] text-body">{t('tools.export_catalogue_sub')}</p>
        <Button variant="soft" busy={busy} icon={<Download className="h-4 w-4" />} onClick={catalogue}>{t('tools.download')}</Button>
      </Card>
      {seeStock && (
        <Card className="p-4">
          <div className="mb-1 text-[15px] font-extrabold text-ink">{t('tools.export_stock')}</div>
          <p className="mb-3 text-[13px] text-body">{t('tools.export_stock_sub')}</p>
          <Button variant="soft" busy={busy} icon={<Download className="h-4 w-4" />} onClick={stock}>{t('tools.download')}</Button>
        </Card>
      )}
    </div>
  )
}

// ───────── Many prices at once ─────────
type Level = 'detail' | 'demi_gros' | 'gros'
const LEVELS: Level[] = ['detail', 'demi_gros', 'gros']
const STEPS = ['0', '0.05', '0.1', '0.5', '1']

function PricesPart() {
  const { t, money, nm } = useI18n()
  const s = useSession()
  const toast = useToast()
  const { busy, run } = useAction()
  const families = useLoad(() => rpc('list_families', { p_org: s.org }), [s.org])
  const [scope, setScope] = useState<'all' | 'family'>('family')
  const [fam, setFam] = useState('')
  const [levels, setLevels] = useState<Level[]>(['detail', 'demi_gros', 'gros'])
  const [mode, setMode] = useState<'percent' | 'amount'>('percent')
  const [value, setValue] = useState('')
  const [step, setStep] = useState('0')
  const [preview, setPreview] = useState<any | null>(null)
  const v = num(value)
  const ready = v !== null && v !== 0 && levels.length > 0 && (scope === 'all' || !!fam)
  const change = () => ({ ...(scope === 'all' ? { all: true } : { family_id: fam }), levels, mode, value: v, round: Number(step) })
  const reset = <X,>(fn: (x: X) => void) => (x: X) => { fn(x); setPreview(null) }

  const send = (dry: boolean) => run(async () => {
    try {
      const r = await rpc('bulk_price_change', { p_org: s.org, p_change: change(), p_dry_run: dry })
      if (dry) { setPreview(r); return }
      toast(t('tools.prices_done', { n: r.changed }))
      setPreview(null)
      setValue('')
    } catch (e) {
      if (dry && e instanceof HriError) setPreview(null)
      throw e
    }
  })
  const rows: any[] = (preview?.products ?? []).filter((p: any) => p.changed || p.problem)

  return (
    <Card className="p-4">
      <div className="mb-1 text-[15px] font-extrabold text-ink">{t('tools.prices_title')}</div>
      <p className="mb-3 text-[13px] text-body">{t('tools.prices_sub')}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('tools.which')}>
          <div className="flex flex-wrap gap-2">
            <Seg value={scope} onChange={reset(setScope)} options={[{ value: 'family', label: t('catalog.family') }, { value: 'all', label: t('tools.all_products') }]} />
            {scope === 'family' && (
              <select className="input w-auto min-w-[150px] flex-1" aria-label={t('catalog.family')} value={fam} onChange={(e) => { setFam(e.target.value); setPreview(null) }}>
                <option value="">—</option>
                {((families.data ?? []) as any[]).filter((f) => f.is_active).map((f) => <option key={f.id} value={f.id}>{nm(f)}</option>)}
              </select>
            )}
          </div>
        </Field>
        <Field label={t('tools.levels')}>
          <div className="flex flex-wrap gap-3 pt-1.5">
            {LEVELS.map((l) => (
              <span key={l} className="flex items-center gap-2 text-[13.5px] font-bold text-body">
                <Toggle on={levels.includes(l)} label={t(`level.${l}`)} onChange={(on) => { setLevels((x) => (on ? [...x, l] : x.filter((y) => y !== l))); setPreview(null) }} />{t(`level.${l}`)}
              </span>
            ))}
          </div>
        </Field>
        <Field label={t('tools.change')}>
          <div className="flex gap-2">
            <Seg value={mode} onChange={reset(setMode)} options={[{ value: 'percent', label: '%' }, { value: 'amount', label: t('tools.in_dirhams') }]} />
            <input className="input num min-w-0 flex-1" dir="ltr" inputMode="decimal" aria-label={t('tools.change')} placeholder={mode === 'percent' ? '+5' : '+0,50'}
              value={value} onChange={(e) => { setValue(e.target.value); setPreview(null) }} />
          </div>
        </Field>
        <Field label={t('tools.round')}>
          <select className="input" value={step} onChange={(e) => { setStep(e.target.value); setPreview(null) }}>
            {STEPS.map((x) => <option key={x} value={x}>{x === '0' ? t('tools.round_none') : t('tools.round_to', { amount: money(Number(x)) })}</option>)}
          </select>
        </Field>
      </div>
      {value.trim() !== '' && v === null && <div className="mt-3"><Note tone="warn">{t('catalog.bad_number')}</Note></div>}
      <div className="mt-3 flex justify-end">
        <Button variant="soft" busy={busy} disabled={!ready} icon={<Percent className="h-4 w-4" />} onClick={() => send(true)}>{t('tools.see_prices')}</Button>
      </div>
      {preview && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap gap-2">
            <Badge tone="brand">{t('tools.prices_changing', { n: preview.changed })}</Badge>
            {preview.problems > 0 && <Badge tone="bad">{t('tools.prices_problems', { n: preview.problems })}</Badge>}
          </div>
          {preview.problems > 0 && <Note tone="warn">{t('err.price_change_blocked', { count: preview.problems })}</Note>}
          {rows.length > 0 && (
            <div className="max-h-[420px] overflow-auto rounded-btn border border-line" data-scroll="table">
              <table className="w-full min-w-[600px]">
                <thead><tr><th className="th">{t('stock.product')}</th>{LEVELS.map((l) => <th key={l} className="th text-end">{t(`level.${l}`)}</th>)}</tr></thead>
                <tbody>
                  {rows.map((p) => (
                    <tr key={p.id} className={cx('row', p.problem && 'bg-bad-tint/40')}>
                      <td className="td"><div className="font-bold">{nm(p)}</div>{p.problem && <div className="text-[12.5px] font-bold text-bad">{t(`err.${p.problem}`)}</div>}
                        {(p.packs as any[]).length > 0 && <div className="text-[12px] text-body">{t('tools.packs_follow', { n: p.packs.length })}</div>}</td>
                      {LEVELS.map((l) => (
                        <td key={l} className="td num text-end">
                          {p.old[l] == null ? '—' : Number(p.old[l]) === Number(p.new[l])
                            ? <span className="text-body">{money(p.old[l], false)}</span>
                            : <span className="whitespace-nowrap"><span className="text-mute line-through">{money(p.old[l], false)}</span> <b className="text-ink">{money(p.new[l], false)}</b></span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex justify-end">
            <Button busy={busy} disabled={preview.problems > 0 || preview.changed === 0} onClick={() => send(false)}>{t('tools.prices_apply', { n: preview.changed })}</Button>
          </div>
        </div>
      )}
    </Card>
  )
}
