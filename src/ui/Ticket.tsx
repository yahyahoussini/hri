// A ticket as the customer gets it. The same view serves the till (after a sale)
// and the tickets list. Printing shows only the ticket, on an 80 mm or a 58 mm roll,
// in the language of the screen (right to left in Arabic), with the shop's own
// name, address, phone, ICE and footer line from its settings.
import { useI18n } from '../lib/i18n'
import { Badge, cx } from './kit'

export function TicketView({ sale, paper = 80, printable = true }: { sale: any; paper?: 80 | 58; printable?: boolean }) {
  const { t, money, qty, date, lang, dir } = useI18n()
  const colon = lang === 'fr' ? ' : ' : ': '   // French puts a space before the colon
  const voided = sale.status === 'voided'
  return (
    <div dir={dir} className={cx(printable && 'print-area', paper === 58 && 'paper-58', 'mx-auto w-full rounded-btn border border-dashed border-ink/30 bg-white p-4 text-ink',
      paper === 58 ? 'max-w-[280px] text-[12px]' : 'max-w-[360px] text-[13px]')}>
      <div className="text-center">
        <div className="text-[17px] font-extrabold tracking-tight">{sale.org?.name}</div>
        {sale.org?.address && <div className="text-body">{sale.org.address}</div>}
        <div className="text-body">{[sale.store?.city ?? sale.org?.city, sale.org?.phone].filter(Boolean).join(' · ')}</div>
        {sale.org?.ice && <div className="text-[12px] text-body">ICE <span dir="ltr">{sale.org.ice}</span></div>}
      </div>
      <div className="my-3 border-t border-dashed border-ink/30" />
      <div className="flex items-center justify-between">
        <span className="num font-bold" dir="ltr">{sale.ticket_code}</span>
        <span className="num text-body">{date(sale.created_at, true)}</span>
      </div>
      <div className="flex items-center justify-between text-body">
        <span>{t('ticket.cashier')}{colon}{sale.cashier_name ?? '—'}</span>
        <span>{t(`level.${sale.price_level}`)}</span>
      </div>
      {sale.customer && <div className="mt-1 font-bold">{t('ticket.customer')}{colon}{sale.customer.name}</div>}
      {voided && <div className="mt-2 text-center"><Badge tone="bad">{t('ticket.voided')}{sale.void_reason ? ` · ${sale.void_reason}` : ''}</Badge></div>}
      <div className="my-3 border-t border-dashed border-ink/30" />
      <table className="w-full">
        <tbody>
          {sale.lines.map((l: any) => (
            <tr key={l.id} className={cx('align-top', voided && 'line-through opacity-60')}>
              <td className="py-1 pe-2">
                <div className="font-semibold leading-snug">{l.label}</div>
                <div className="num text-[12px] text-body" dir="ltr">{qty(l.qty)} × {money(l.unit_price, false)}{l.returned_qty > 0 ? `  (↩ ${qty(l.returned_qty)})` : ''}</div>
                {l.promo_id && Number(l.promo_saving) > 0 && <div data-ticket-promo="" className="text-[12px] font-bold text-ok">{t('promo.ticket_line', { name: l.promo_name ?? '', amount: money(l.promo_saving) })}</div>}
              </td>
              <td className="num whitespace-nowrap py-1 text-end font-semibold">{money(l.line_total, false)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="my-3 border-t border-dashed border-ink/30" />
      <dl className="space-y-1">
        {(sale.discount_total > 0 || sale.points_used > 0) && <Row k={t('ticket.subtotal')} v={money(sale.subtotal)} />}
        {sale.discount_total > 0 && <Row k={t('ticket.discount')} v={`‎− ${money(sale.discount_total)}`} />}
        {sale.points_used > 0 && <Row k={t('promo.ticket_points_row', { n: sale.points_used })} v={`‎− ${money(sale.points_value)}`} />}
        <Row k={t('ticket.total')} v={money(sale.total)} big />
        {sale.promo_saving > 0 && <Row k={t('promo.ticket_saving')} v={money(sale.promo_saving)} strong />}
        {sale.vat_subject !== false && <Row k={t('ticket.vat_included')} v={money(sale.vat_total)} muted />}
        {sale.payments.map((p: any, i: number) => (
          <div key={i}>
            <Row k={t(`method.${p.method}`) + (p.cheque ? ` n° ${p.cheque.number}` : '')} v={money(p.amount)} />
            {p.reference && <div className="text-[12px] text-body">{t('pay.reference')}{colon}<span className="num" dir="ltr">{p.reference}</span></div>}
          </div>
        ))}
        {/* Part of the cash handed over went on the customer's older credit (same visit, same paper). */}
        {sale.versement && <Row k={t('tillfast.paper_versement')} v={money(sale.versement.amount)} strong />}
        {sale.versement && <div className="text-[12px] text-body">{t('acct.receipt_title')} <span className="num" dir="ltr">{sale.versement.receipt_code}</span> · {t('acct.balance_before')} <span className="num">{money(sale.versement.balance_before)}</span> · {t('acct.balance_after')} <span className="num">{money(sale.versement.balance_after)}</span></div>}
        {(sale.change_given > 0 || sale.versement) && <Row k={t('ticket.received')} v={money(cashReceived(sale))} />}
        {sale.change_given > 0 && <Row k={t('ticket.change')} v={money(sale.change_given)} strong />}
        {sale.credit_amount > 0 && <Row k={t('ticket.on_credit')} v={money(sale.credit_amount)} strong />}
        {sale.customer && sale.credit_amount > 0 && <Row k={t('ticket.balance_after')} v={money(sale.customer.balance)} muted />}
        {sale.points_balance != null && <Row k={t('promo.ticket_points_earned', { n: sale.points_earned ?? 0 })} v={t('promo.ticket_points_card', { n: sale.points_balance })} muted />}
      </dl>
      {/* Who approved stays on the screen and in the journal, never on the customer's paper. */}
      {sale.approved_by_name && <div className="no-print mt-2 text-[12px] text-body" data-approval>{t('ticket.approved_by', { name: sale.approved_by_name })}</div>}
      {sale.invoice?.number && <div className="mt-2 text-[12px] text-body">{t('invoice.title')} <span className="num" dir="ltr">{sale.invoice.number}</span></div>}
      <div className="mt-3 text-center text-[12px] text-body">{sale.org?.ticket_footer || t('ticket.thanks')}</div>
    </div>
  )
}

/** What the customer handed over in cash: the cash kept on the ticket plus the change given back (plus, on a visit that
 * also paid old credit, what went on that credit). */
export function cashReceived(sale: any): number {
  const cash = (sale.payments ?? []).filter((p: any) => p.method === 'cash').reduce((n: number, p: any) => n + Number(p.amount), 0)
  return Math.round((cash + Number(sale.change_given ?? 0) + Number(sale.versement?.amount ?? 0)) * 100) / 100
}

function Row({ k, v, big, muted, strong }: { k: string; v: string; big?: boolean; muted?: boolean; strong?: boolean }) {
  return (
    <div className={cx('flex items-baseline justify-between gap-3', big && 'text-[17px] font-extrabold', muted && 'text-[12px] text-body', strong && 'font-bold')}>
      <dt>{k}</dt><dd className="num whitespace-nowrap">{v}</dd>
    </div>
  )
}
