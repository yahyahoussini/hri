// The A4 papers of the offers: the price list's sheet of product cards and the quote. Each is drawn once
// on the screen (a preview) and once more under <body> for the printer (OfferPrint), so the browser's
// print window, and its "Enregistrer en PDF", gets the sheet alone on clean A4 pages (see index.css).
import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Package } from 'lucide-react'
import { useI18n } from '../../lib/i18n'
import { cx } from '../../ui/kit'
import { ProductPicture } from '../../ui/ProductPicture'
import { paperDate, type Sheet } from './model'

/** While a screen with a paper is open, printing gives that paper alone. */
export function usePaperPrint(on = true) {
  useEffect(() => {
    if (!on) return
    const root = document.documentElement
    root.classList.add('hri-print-offer')
    return () => root.classList.remove('hri-print-offer')
  }, [on])
}

/** The copy of a paper the printer gets: hidden on the screen, alone on the page in print. */
export function OfferPrint({ children }: { children: ReactNode }) {
  return createPortal(<div className="offer-print hidden print:block" data-testid="offer-print" aria-hidden>{children}</div>, document.body)
}

// ───────── The price list ─────────
export function PriceSheet({ sheet, pictures, cols }: { sheet: Sheet; pictures: boolean; cols: 2 | 3 }) {
  return (
    <div dir={sheet.dir} lang={sheet.lang === 'ar' ? 'ar' : 'fr'} data-sheet="pricelist"
      className={cx('offer-sheet mx-auto w-full min-w-[600px] max-w-[794px] bg-white p-6 text-ink', sheet.dir === 'rtl' && 'font-ar')}>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b-4 border-brand pb-3">
        <div className="min-w-0">
          <div className="text-[22px] font-extrabold leading-tight tracking-tight" data-shop>{sheet.shop}</div>
          {sheet.contact && <div className="text-[12.5px] text-body"><span dir="auto">{sheet.contact}</span></div>}
          <div className="text-[12.5px] text-body">{sheet.dateLine}</div>
        </div>
        <div className="text-end">
          <div className="text-[19px] font-extrabold uppercase tracking-tight text-brand">{sheet.title}</div>
          <div className="text-[13.5px] font-bold" data-level>{sheet.level}</div>
          <div className="text-[12.5px] font-bold text-brand" data-valid>{sheet.validLine}</div>
        </div>
      </header>
      {sheet.customer && <div className="mt-2 text-[15px] font-extrabold" data-customer>{sheet.customer}</div>}
      <div className={cx('offer-cards mt-3 grid gap-2.5', cols === 3 ? 'grid-cols-3' : 'grid-cols-2')}>
        {sheet.cards.map((c) => (
          <div key={c.id} data-card={c.id} className="offer-card flex flex-col rounded-[10px] border border-line p-2.5">
            {pictures && (
              <div className={cx('mb-1.5 flex items-center justify-center overflow-hidden rounded-[8px]', cols === 3 ? 'h-24' : 'h-28')}>
                <ProductPicture id={c.id} alt="" className="h-full w-full object-contain" empty={<Package className="h-6 w-6 text-line" aria-hidden />} />
              </div>
            )}
            <div className="text-[13px] font-bold leading-snug" data-name>{c.name}</div>
            {c.name2 && <div className="text-[12.5px] leading-snug text-body" dir="rtl" lang="ar" data-name-ar>{c.name2}</div>}
            <div className="mt-auto pt-1">
              <div className="flex flex-wrap items-baseline gap-x-1.5">
                <span className="num text-[18px] font-extrabold tracking-tight text-brand" dir="ltr" data-price>{c.price}</span>
                <span className="text-[11px] font-bold text-body">{c.per}</span>
              </div>
              {c.from && <div className="text-[11.5px] font-bold text-ink" data-from>{c.from}</div>}
              {c.steps.map((s) => <div key={s} className="text-[11.5px] text-body" data-step>{s}</div>)}
              {c.packs.map((s) => <div key={s} className="text-[11.5px] font-semibold text-ink" data-pack>{s}</div>)}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ───────── The quote ─────────
const IDS: Array<[string, string]> = [['ice', 'ICE'], ['tax_id', 'IF'], ['rc', 'RC'], ['patente', 'Patente']]

export function QuoteSheet({ q }: { q: any }) {
  const { t, money, qty, date, dir, lang } = useI18n()
  const seller = q.seller ?? {}
  const ids = IDS.filter(([k]) => seller[k])
  const novat = q.vat_subject === false          // written by a shop outside VAT
  const name = (l: any) => (lang === 'ar' ? l.label_ar || l.label : l.label)
  return (
    <div dir={dir} data-sheet="quote" className="offer-sheet mx-auto w-full max-w-[794px] rounded-btn border border-line bg-white p-5 text-[13px] text-ink">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="text-[20px] font-extrabold tracking-tight">{seller.name}</div>
          {seller.sign && seller.sign !== seller.name && <div className="font-bold text-body">{seller.sign}</div>}
          <div className="text-body">{[seller.address, seller.city].filter(Boolean).join(', ')}</div>
          {seller.phone && <div className="text-body">{t('common.phone')} <span dir="ltr">{seller.phone}</span></div>}
          {ids.map(([k, label]) => <div key={k} className="text-[12px] text-body">{label} <span dir="ltr">{seller[k]}</span></div>)}
        </div>
        <div className="text-end">
          <div className="text-[22px] font-extrabold uppercase tracking-tight text-brand">{t('offer.title')}</div>
          <div className="num text-[16px] font-extrabold" dir="ltr" data-number>{q.number}</div>
          <div className="text-body">{t('offer.made_on', { date: date(q.created_at) })}</div>
          <div className="font-bold text-brand" data-until>{t('offer.valid_line', { date: paperDate(q.valid_until) })}</div>
        </div>
      </div>
      <div className="mt-4 rounded-btn border border-ink/25 p-3 sm:max-w-[60%]">
        <div className="text-[10.5px] font-bold uppercase tracking-wider text-body">{t('offer.customer')}</div>
        <div className="mt-0.5 text-[15px] font-extrabold" data-customer>{q.customer?.name}</div>
        {[q.customer?.address, q.customer?.phone, q.customer?.ice ? `ICE ${q.customer.ice}` : null].filter(Boolean).map((x: string) => <div key={x} className="text-[12.5px] text-body">{x}</div>)}
      </div>
      <table className="mt-4 w-full border-collapse">
        <thead>
          <tr className="border-y-2 border-ink text-[11.5px] uppercase tracking-wide">
            <th className="py-1.5 pe-2 text-start">{t('invoice.designation')}</th>
            <th className="px-2 py-1.5 text-start">{t('offer.level_col')}</th>
            <th className="px-2 py-1.5 text-end">{t('stock.qty')}</th>
            <th className="px-2 py-1.5 text-end">{t(novat ? 'invoice.unit_plain' : 'offer.unit_price')}</th>
            <th className="py-1.5 ps-2 text-end">{t(novat ? 'invoice.total_plain' : 'offer.line_amount')}</th>
          </tr>
        </thead>
        <tbody>
          {(q.lines ?? []).map((l: any) => (
            <tr key={l.id} className="border-b border-line align-top" data-line>
              <td className="py-1.5 pe-2 font-semibold">{name(l)}</td>
              <td className="px-2 py-1.5 text-body" data-level>{t(`level.${l.price_level}`)}</td>
              <td className="num px-2 py-1.5 text-end">{qty(l.qty, l.unit ?? undefined)}</td>
              <td className="num px-2 py-1.5 text-end">{money(l.unit_price, false)}</td>
              <td className="num py-1.5 ps-2 text-end font-semibold">{money(l.line_total, false)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {q.has_vat ? (
          <table className="w-full self-start border-collapse text-[12.5px]" data-vat>
            <thead>
              <tr className="border-b border-ink/40 text-[11px] uppercase tracking-wide text-body">
                <th className="py-1 text-start">{t('invoice.vat_rate')}</th><th className="py-1 text-end">{t('invoice.vat_base')}</th><th className="py-1 text-end">{t('invoice.vat_amount')}</th>
              </tr>
            </thead>
            <tbody>
              {(q.vat ?? []).map((v: any) => (
                <tr key={v.rate} className="border-b border-line">
                  <td className="num py-1">{qty(v.rate)} %</td><td className="num py-1 text-end">{money(v.base, false)}</td><td className="num py-1 text-end">{money(v.vat, false)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <div className="self-start text-[13px] font-bold text-ink">{novat && <span data-no-vat="">{seller.vat_mention || t('invoice.no_vat')}</span>}</div>}
        <dl className="space-y-1" data-totals>
          {Number(q.discount) > 0 && <Line k={t('ticket.subtotal')} v={money(q.subtotal)} />}
          {Number(q.discount) > 0 && <Line k={t('ticket.discount')} v={`‎− ${money(q.discount)}`} />}
          {q.has_vat && <Line k={t('invoice.total_ht')} v={money(q.total_ht)} />}
          {q.has_vat && <Line k={t('invoice.total_vat')} v={money(q.vat_total)} />}
          <Line k={t(novat ? 'invoice.total_plain' : 'offer.total_ttc')} v={money(q.total)} big />
        </dl>
      </div>
      {q.note && <div className="mt-3 whitespace-pre-line rounded-btn bg-panel px-3 py-2 text-[12.5px]" data-note>{q.note}</div>}
      <div className="mt-6 grid grid-cols-2 gap-6">
        <div className="text-[11.5px] text-body">{seller.invoice_note}</div>
        <div className="h-24 rounded-btn border border-ink/25 p-2 text-[11px] font-bold uppercase tracking-wider text-body">{t('offer.accept_box')}</div>
      </div>
      <div className="mt-4 border-t border-ink/25 pt-2 text-center text-[11.5px] text-body" dir="ltr">
        {[seller.name, seller.phone, ...ids.map(([k, label]) => `${label} ${seller[k]}`)].filter(Boolean).join(' · ')}
      </div>
    </div>
  )
}

function Line({ k, v, big }: { k: string; v: string; big?: boolean }) {
  return (
    <div className={cx('flex items-baseline justify-between gap-3', big ? 'border-t-2 border-ink pt-1.5 text-[17px] font-extrabold' : 'text-[13.5px]')}>
      <dt>{k}</dt><dd className="num whitespace-nowrap">{v}</dd>
    </div>
  )
}
