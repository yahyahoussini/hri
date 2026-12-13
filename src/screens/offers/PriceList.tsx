// Stock › Liste de prix: a clean A4 list of the products at one price level, with their pictures, to print,
// save as PDF or share with a customer. Nothing is sent by itself: the browser's print window, or the phone's
// share window, or a WhatsApp link the reader opens.
import { useEffect, useMemo, useState } from 'react'
import { FileText, Printer, Share2 } from 'lucide-react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useHasPictures } from '../../lib/pictures'
import { useSession } from '../../lib/session'
import type { Level } from '../../lib/types'
import { Button, Card, Empty, Field, Note, Refused, Seg, Spinner, Toggle, cx, useLoad, useToast } from '../../ui/kit'
import { waLink } from '../reports/text'
import { canShareFiles, makePdf, shareFile } from './draw'
import { LEVELS, buildSheet, sheetText, type SheetLang } from './model'
import { OfferPrint, PriceSheet, usePaperPrint } from './paper'

export function PriceListTab() {
  const { t, nm, lang } = useI18n()
  const s = useSession()
  const toast = useToast()
  const all = s.can('catalog.price_lists')
  const stockOn = s.has('stock')
  const hasPics = useHasPictures()
  const [level, setLevel] = useState<Level>('detail')
  const [fams, setFams] = useState<string[]>([])        // none = every family
  const [inStock, setInStock] = useState(false)
  const [pictures, setPictures] = useState(true)
  const [paperLang, setPaperLang] = useState<SheetLang>(lang === 'ar' ? 'ar' : 'fr')
  const [cols, setCols] = useState<2 | 3>(3)
  const [customer, setCustomer] = useState('')
  const [until, setUntil] = useState('')
  const [pdf, setPdf] = useState<{ key: string; file: File } | null>(null)
  const [sharing, setSharing] = useState(false)
  usePaperPrint()

  const families = useLoad(() => rpc('list_families', { p_org: s.org }), [s.org])
  const opts = { level, family_ids: fams.length ? fams : null, in_stock: stockOn && inStock }
  const list = useLoad(() => rpc('price_list', { p_org: s.org, p_options: opts }), [s.org, level, fams.join(','), inStock])
  const withPics = pictures && hasPics
  const sheet = useMemo(() => (list.data ? buildSheet(list.data, { level, lang: paperLang, pictures: withPics, cols, customer, until }) : null),
    [list.data, level, paperLang, withPics, cols, customer, until])
  const key = JSON.stringify([level, fams, inStock, withPics, paperLang, cols, customer, until, list.data?.products?.length ?? 0])
  useEffect(() => { setPdf(null) }, [key])

  const famList = ((families.data ?? []) as any[]).filter((f) => f.is_active)
  const toggleFam = (id: string) => setFams((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]))
  const count = sheet?.cards.length ?? 0
  const fileName = `liste-prix-${level}-${list.data?.today ?? ''}.pdf`
  const pageWord = (n: number, total: number) => t('offer.page_of', { n, total })
  const text = sheet ? sheetText(sheet) : ''
  const canFiles = canShareFiles()

  const share = async () => {
    if (!sheet) return
    setSharing(true)
    try {
      const file = pdf?.key === key ? pdf.file : await makePdf(sheet, { pictures: withPics, cols, pageWord, name: fileName })
      setPdf({ key, file })
      const r = await shareFile(file, sheet.title, sheet.customer ?? sheet.shop)
      if (r === 'again') toast(t('offer.pdf_ready'))
    } catch {
      toast(t('offer.share_failed'), 'bad')
    } finally {
      setSharing(false)
    }
  }

  return (
    <div className="space-y-4" data-testid="price-list">
      <Card className="p-4">
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3">
            <Group label={t('offer.level')}>
              <Seg value={level} onChange={setLevel} options={(all ? LEVELS : (['detail'] as Level[])).map((l) => ({ value: l, label: t(`level.${l}`) }))} />
            </Group>
            {!all && <Note tone="brand">{t('offer.detail_only')}</Note>}
            <div>
              <div className="mb-1 text-[12.5px] font-bold text-ink">{t('offer.families')}</div>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('offer.families')}>
                <Chip on={fams.length === 0} onClick={() => setFams([])}>{t('offer.all_families')}</Chip>
                {famList.map((f) => <Chip key={f.id} on={fams.includes(f.id)} onClick={() => toggleFam(f.id)}>{nm(f)}</Chip>)}
              </div>
            </div>
            {stockOn && <Switch on={inStock} onChange={setInStock} label={t('offer.in_stock_only')} />}
            {hasPics && <Switch on={pictures} onChange={setPictures} label={t('offer.with_pictures')} />}
          </div>
          <div className="space-y-3">
            <div className="flex flex-wrap gap-3">
              <Group label={t('offer.paper_lang')}>
                <Seg value={paperLang} onChange={setPaperLang} options={[
                  { value: 'fr', label: 'Français' }, { value: 'ar', label: 'العربية' }, { value: 'both', label: t('offer.lang_both') },
                ]} />
              </Group>
              <Group label={t('offer.columns')}>
                <Seg value={String(cols) as '2' | '3'} onChange={(v) => setCols(v === '2' ? 2 : 3)} options={[{ value: '2', label: '2' }, { value: '3', label: '3' }]} />
              </Group>
            </div>
            <Field label={t('offer.customer_name')} hint={t('offer.customer_name_hint')}>
              <input className="input" aria-label={t('offer.customer_name')} value={customer} maxLength={80} onChange={(e) => setCustomer(e.target.value)} />
            </Field>
            <Field label={t('offer.valid_until_field')} hint={t('offer.valid_until_hint')}>
              <input type="date" className="input" dir="ltr" aria-label={t('offer.valid_until_field')} value={until} min={list.data?.today} onChange={(e) => setUntil(e.target.value)} />
            </Field>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <Button icon={<Printer className="h-4 w-4" />} disabled={count === 0} onClick={() => window.print()}>{t('offer.print_list')}</Button>
          {canFiles ? (
            <Button variant="soft" busy={sharing} icon={<Share2 className="h-4 w-4" />} disabled={count === 0} onClick={share}>
              {pdf?.key === key ? t('offer.share_pdf_again') : t('offer.share_pdf')}
            </Button>
          ) : (
            <a href={waLink('', text)} target="_blank" rel="noopener noreferrer" data-testid="price-list-wa"
              className={cx('inline-flex items-center justify-center gap-2 rounded-btn bg-brand-tint px-4 py-2.5 text-[14px] font-bold text-brand hover:bg-brand-lav/60', count === 0 && 'pointer-events-none opacity-50')}>
              <Share2 className="h-4 w-4" />{t('offer.share_whatsapp')}
            </a>
          )}
          <span className="text-[12.5px] text-body">{t('offer.products_count', { n: count })}</span>
        </div>
        {!canFiles && count > 0 && <p className="mt-2 text-[12.5px] text-body">{t('offer.pdf_advice')}</p>}
      </Card>

      {list.error ? <Card><Refused error={list.error} /></Card> : !sheet ? <Spinner /> : count === 0 ? (
        <Card><Empty icon={<FileText className="h-5 w-5" />} title={t('offer.list_empty')} sub={t('offer.list_empty_sub')} /></Card>
      ) : (
        <>
          <div className="overflow-x-auto rounded-card border border-line bg-panel p-3" data-scroll="sheet">
            <PriceSheet sheet={sheet} pictures={withPics} cols={cols} />
          </div>
          <OfferPrint><PriceSheet sheet={sheet} pictures={withPics} cols={cols} /></OfferPrint>
        </>
      )}
    </div>
  )
}

/** A heading over a row of keys (a <label> would name only the first key). */
function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <div className="mb-1 text-[12.5px] font-bold text-ink">{label}</div>
      {children}
    </div>
  )
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={cx('rounded-full border px-3 py-1 text-[13px] font-bold transition', on ? 'border-brand bg-brand text-white' : 'border-line bg-white text-ink hover:border-brand hover:text-brand')}>
      {children}
    </button>
  )
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <div className="flex items-center gap-2.5 text-[13.5px] font-bold text-ink">
      <Toggle on={on} onChange={onChange} label={label} /><span>{label}</span>
    </div>
  )
}
