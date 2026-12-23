// The two A4 papers a ticket can give: the invoice ("Facture", numbered per year without a gap,
// with the seller's legal identifiers, the totals without tax, the VAT by rate and the amount in
// words) and the delivery note ("Bon de livraison", the same goods without a price).
// Both print alone on the sheet (class print-sheet), whatever dialog shows them.
import { useI18n } from '../../lib/i18n'
import { cx } from '../../ui/kit'
import { amountInFrench } from './words'

const IDS: Array<[string, string]> = [['ice', 'ICE'], ['tax_id', 'IF'], ['rc', 'RC'], ['patente', 'Patente'], ['cnss', 'CNSS']]

function Party({ title, name, lines }: { title: string; name: string; lines: Array<string | null | undefined> }) {
  return (
    <div className="rounded-btn border border-ink/25 p-3">
      <div className="text-[10.5px] font-bold uppercase tracking-wider text-body">{title}</div>
      <div className="mt-0.5 text-[15px] font-extrabold text-ink">{name}</div>
      {lines.filter(Boolean).map((l, i) => <div key={i} className="text-[12.5px] text-body">{l}</div>)}
    </div>
  )
}

export function InvoiceSheet({ inv }: { inv: any }) {
  const { t, money, qty, date, dir } = useI18n()
  const seller = inv.seller ?? {}
  const ids = IDS.filter(([k]) => seller[k])
  // A ticket sold by a shop outside VAT: plain prices, no VAT table, and the shop's own sentence instead.
  const vat = seller.vat_subject !== false
  return (
    <div dir={dir} className="print-sheet sheet-a4 mx-auto w-full max-w-[760px] rounded-btn border border-line bg-white p-5 text-[13px] text-ink">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="text-[20px] font-extrabold tracking-tight">{seller.name}</div>
          {seller.sign && seller.sign !== seller.name && <div className="font-bold text-body">{seller.sign}</div>}
          <div className="text-body">{[seller.address, seller.city].filter(Boolean).join(', ')}</div>
          {seller.phone && <div className="text-body">{t('common.phone')} <span dir="ltr">{seller.phone}</span></div>}
        </div>
        <div className="text-end">
          <div className="text-[22px] font-extrabold uppercase tracking-tight text-brand">{t('invoice.title')}</div>
          <div className="num text-[16px] font-extrabold" dir="ltr">{inv.number}</div>
          <div className="text-body">{t('common.date')} {date(inv.issued_at)}</div>
          <div className="text-[12px] text-body">{t('invoice.for_ticket', { code: inv.ticket_code, date: date(inv.sale_date) })}</div>
        </div>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Party title={t('invoice.seller')} name={seller.name} lines={ids.map(([k, label]) => `${label} ${seller[k]}`)} />
        <Party title={t('invoice.buyer')} name={inv.customer?.name} lines={[inv.customer?.address, inv.customer?.ice ? `ICE ${inv.customer.ice}` : null]} />
      </div>
      <table className="mt-4 w-full border-collapse">
        <thead>
          <tr className="border-y-2 border-ink text-[11.5px] uppercase tracking-wide">
            <th className="py-1.5 pe-2 text-start">{t('invoice.designation')}</th>
            <th className="px-2 py-1.5 text-end">{t('stock.qty')}</th>
            <th className="px-2 py-1.5 text-end">{t(vat ? 'invoice.unit_ht' : 'invoice.unit_plain')}</th>
            {vat && <th className="px-2 py-1.5 text-end">{t('invoice.vat_pct')}</th>}
            <th className="py-1.5 ps-2 text-end">{t(vat ? 'invoice.total_ht' : 'invoice.total_plain')}</th>
          </tr>
        </thead>
        <tbody>
          {(inv.lines ?? []).map((l: any) => (
            <tr key={l.line_no} className="border-b border-line align-top">
              <td className="py-1.5 pe-2 font-semibold">{l.label}</td>
              <td className="num px-2 py-1.5 text-end">{qty(l.qty)}</td>
              <td className="num px-2 py-1.5 text-end">{money(l.unit_ht, false)}</td>
              {vat && <td className="num px-2 py-1.5 text-end">{qty(l.vat_rate)} %</td>}
              <td className="num py-1.5 ps-2 text-end font-semibold">{money(l.total_ht, false)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {!vat ? <div className="self-start text-[13px] font-bold text-ink" data-no-vat="">{seller.vat_mention || t('invoice.no_vat')}</div> : (
        <table className="w-full self-start border-collapse text-[12.5px]">
          <thead>
            <tr className="border-b border-ink/40 text-[11px] uppercase tracking-wide text-body">
              <th className="py-1 text-start">{t('invoice.vat_rate')}</th><th className="py-1 text-end">{t('invoice.vat_base')}</th><th className="py-1 text-end">{t('invoice.vat_amount')}</th>
            </tr>
          </thead>
          <tbody>
            {(inv.vat ?? []).map((v: any) => (
              <tr key={v.rate} className="border-b border-line">
                <td className="num py-1">{qty(v.rate)} %</td><td className="num py-1 text-end">{money(v.base, false)}</td><td className="num py-1 text-end">{money(v.vat, false)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        )}
        <dl className="space-y-1">
          {vat && <Line k={t('invoice.total_ht')} v={money(inv.total_ht)} />}
          {vat && <Line k={t('invoice.total_vat')} v={money(inv.total_vat)} />}
          <Line k={t(vat ? 'invoice.total_ttc' : 'invoice.total_plain')} v={money(inv.total_ttc)} big />
        </dl>
      </div>
      {/* The sum in words is a French legal formula, whatever the language of the screen. */}
      <div className="mt-4 rounded-btn border border-ink/25 p-3" dir="ltr" lang="fr">
        <div className="text-[11px] font-bold uppercase tracking-wider text-body">Arrêtée la présente facture à la somme de</div>
        <div className="font-bold first-letter:uppercase">{amountInFrench(Number(inv.total_ttc))}</div>
      </div>
      <div className="mt-3 text-[12.5px] text-body">
        <span className="font-bold text-ink">{t('invoice.payment')}</span>{' '}
        {(inv.payments ?? []).map((p: any) => `${t(`method.${p.method}`)} ${money(p.amount)}${p.reference ? ` (${p.reference})` : ''}${p.cheque_number ? ` (n° ${p.cheque_number})` : ''}`).join(' · ')}
        {Number(inv.credit_amount) > 0 && <>{(inv.payments ?? []).length > 0 ? ' · ' : ''}{t('method.credit')} {money(inv.credit_amount)}</>}
      </div>
      {seller.invoice_note && <div className="mt-2 whitespace-pre-line text-[12.5px] text-body">{seller.invoice_note}</div>}
      <div className="mt-6 border-t border-ink/25 pt-2 text-center text-[11.5px] text-body" dir="ltr">
        {[seller.name, ...ids.map(([k, label]) => `${label} ${seller[k]}`)].join(' · ')}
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

/** The goods of a ticket without a price, for the driver and the customer to sign. */
export function DeliveryNote({ sale }: { sale: any }) {
  const { t, qty, date, dir } = useI18n()
  const c = sale.customer
  const pieces = (sale.lines ?? []).reduce((n: number, l: any) => n + Number(l.qty), 0)
  return (
    <div dir={dir} className="print-sheet sheet-a4 mx-auto w-full max-w-[760px] rounded-btn border border-line bg-white p-5 text-[13px] text-ink">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="text-[20px] font-extrabold tracking-tight">{sale.org?.name}</div>
          <div className="text-body">{[sale.org?.address, sale.store?.city ?? sale.org?.city].filter(Boolean).join(', ')}</div>
          {sale.org?.phone && <div className="text-body">{t('common.phone')} <span dir="ltr">{sale.org.phone}</span></div>}
          {sale.org?.ice && <div className="text-body">ICE <span dir="ltr">{sale.org.ice}</span></div>}
        </div>
        <div className="text-end">
          <div className="text-[22px] font-extrabold uppercase tracking-tight text-brand">{t('delivery.title')}</div>
          <div className="num text-[16px] font-extrabold" dir="ltr">BL-{sale.ticket_code}</div>
          <div className="text-body">{t('common.date')} {date(sale.created_at)}</div>
        </div>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Party title={t('delivery.to')} name={c?.name ?? t('till.walk_in')} lines={[[c?.address, c?.city].filter(Boolean).join(', '), c?.phone, c?.ice ? `ICE ${c.ice}` : null]} />
      </div>
      <table className="mt-4 w-full border-collapse">
        <thead>
          <tr className="border-y-2 border-ink text-[11.5px] uppercase tracking-wide">
            <th className="w-10 py-1.5 text-start">N°</th>
            <th className="px-2 py-1.5 text-start">{t('invoice.designation')}</th>
            <th className="py-1.5 ps-2 text-end">{t('stock.qty')}</th>
          </tr>
        </thead>
        <tbody>
          {(sale.lines ?? []).map((l: any) => (
            <tr key={l.id} className="border-b border-line">
              <td className="num py-1.5 text-body">{l.line_no}</td>
              <td className="px-2 py-1.5 font-semibold">{l.label}</td>
              <td className="num py-1.5 ps-2 text-end font-bold">{qty(l.qty)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 text-[12.5px] text-body">{t('delivery.count', { lines: (sale.lines ?? []).length, pieces: qty(pieces) })}</div>
      <div className="mt-8 grid grid-cols-2 gap-6">
        {[t('delivery.sign_shop'), t('delivery.sign_customer')].map((label) => (
          <div key={label} className="h-28 rounded-btn border border-ink/25 p-2 text-[11.5px] font-bold uppercase tracking-wider text-body">{label}</div>
        ))}
      </div>
    </div>
  )
}
