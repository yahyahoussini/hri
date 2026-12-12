// A ticket as the customer gets it. The same view serves the till (after a sale)
// and the tickets list. Printing shows only the ticket, on an 80 mm roll.
import { useI18n } from '../lib/i18n'
import { Badge, cx } from './kit'

export function TicketView({ sale }: { sale: any }) {
  const { t, money, qty, date, lang } = useI18n()
  const colon = lang === 'fr' ? ' : ' : ': '   // French puts a space before the colon
  const voided = sale.status === 'voided'
  return (
    <div className="print-area mx-auto w-full max-w-[360px] rounded-btn border border-dashed border-ink/30 bg-white p-4 text-[13px] text-ink">
      <div className="text-center">
        <div className="text-[17px] font-extrabold tracking-tight">{sale.org?.name}</div>
        <div className="text-body">{[sale.store?.city ?? sale.org?.city, sale.org?.phone].filter(Boolean).join(' · ')}</div>
        {sale.org?.ice && <div className="text-[12px] text-body">ICE {sale.org.ice}</div>}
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
              </td>
              <td className="num whitespace-nowrap py-1 text-end font-semibold">{money(l.line_total, false)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="my-3 border-t border-dashed border-ink/30" />
      <dl className="space-y-1">
        {sale.discount_total > 0 && <Row k={t('ticket.subtotal')} v={money(sale.subtotal)} />}
        {sale.discount_total > 0 && <Row k={t('ticket.discount')} v={`\u200E− ${money(sale.discount_total)}`} />}
        <Row k={t('ticket.total')} v={money(sale.total)} big />
        <Row k={t('ticket.vat_included')} v={money(sale.vat_total)} muted />
        {sale.payments.map((p: any, i: number) => (
          <Row key={i} k={t(`method.${p.method}`) + (p.cheque ? ` n° ${p.cheque.number}` : '')} v={money(p.amount)} />
        ))}
        {sale.change_given > 0 && <Row k={t('ticket.change')} v={money(sale.change_given)} />}
        {sale.credit_amount > 0 && <Row k={t('ticket.on_credit')} v={money(sale.credit_amount)} strong />}
        {sale.customer && sale.credit_amount > 0 && <Row k={t('ticket.balance_after')} v={money(sale.customer.balance)} muted />}
      </dl>
      {sale.approved_by_name && <div className="mt-2 text-[12px] text-body">{t('ticket.approved_by', { name: sale.approved_by_name })}</div>}
      <div className="mt-3 text-center text-[12px] text-body">{t('ticket.thanks')}</div>
    </div>
  )
}

function Row({ k, v, big, muted, strong }: { k: string; v: string; big?: boolean; muted?: boolean; strong?: boolean }) {
  return (
    <div className={cx('flex items-baseline justify-between gap-3', big && 'text-[17px] font-extrabold', muted && 'text-[12px] text-body', strong && 'font-bold')}>
      <dt>{k}</dt><dd className="num whitespace-nowrap">{v}</dd>
    </div>
  )
}
