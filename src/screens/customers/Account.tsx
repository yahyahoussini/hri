// The statement of account (relevé) of one customer over a period: the balance at the start, every sale,
// payment, return and bounced cheque with the running balance, and the balance at the end. Printed on A4 with
// the shop's identity, sent by WhatsApp as a short text, or saved as a CSV file.
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, MessageCircle, Printer } from 'lucide-react'
import { rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Button, Field, Modal, Refused, Seg, Spinner, Stat, TableBox, cx, useLoad } from '../../ui/kit'
import { localToday, shiftMonth } from '../charges/shared'
import { linkButton } from '../reports/Send'
import { waLink } from '../reports/text'
import { useShop, type Shop } from './Receipt'
import { download, hasPhone, msgLang, statementCsv, statementText } from './text'

type Period = 'month' | 'last' | '3m' | 'all' | 'range'

/** The first and last day of a period, on this computer's calendar (null = no limit). */
export function periodDays(p: Period, range: { from: string; to: string }, today = localToday()): { from: string | null; to: string | null } {
  const first = `${today.slice(0, 7)}-01`
  if (p === 'month') return { from: first, to: today }
  if (p === 'last') {
    const end = new Date(`${first}T00:00:00Z`)
    end.setUTCDate(0)
    return { from: shiftMonth(first, -1), to: end.toISOString().slice(0, 10) }
  }
  if (p === '3m') return { from: shiftMonth(first, -2), to: today }
  if (p === 'range') return { from: range.from || null, to: range.to || null }
  return { from: null, to: null }
}

export default function AccountModal({ customer, onClose }: { customer: { id: string; name: string; phone?: string | null; lang?: string | null }; onClose: () => void }) {
  const { t, money, date, lang } = useI18n()
  const s = useSession()
  const shop = useShop()
  const [period, setPeriod] = useState<Period>('3m')
  const [range, setRange] = useState({ from: '', to: localToday() })
  const [printing, setPrinting] = useState(false)
  const days = periodDays(period, range)
  const acc = useLoad(() => rpc('customer_account', { p_org: s.org, p_customer: customer.id, p_from: days.from, p_to: days.to }), [customer.id, days.from, days.to])
  const a = acc.data
  useEffect(() => {
    if (!printing) return
    window.print()
    setPrinting(false)
  }, [printing])
  const wlang = msgLang(a?.customer.lang ?? customer.lang, s.m.settings.default_lang)
  return (
    <Modal wide title={t('acct.statement')} sub={customer.name} onClose={onClose}
      footer={a && <>
        {hasPhone(a.customer.phone)
          ? <a href={waLink(a.customer.phone, statementText(wlang, shop.name, a))} target="_blank" rel="noopener noreferrer" className={`${linkButton} bg-brand-tint text-brand hover:bg-brand-lav/60`}>
              <MessageCircle className="h-4 w-4" />{t('acct.send_wa')}
            </a>
          : <span className="text-[12px] text-mute">{t('acct.no_phone')}</span>}
        <Button variant="ghost" icon={<Download className="h-4 w-4" />} onClick={() => download(`releve-${slug(a.customer.name)}-${a.from ?? 'debut'}_${a.to}.csv`, statementCsv(lang, a))}>{t('acct.download_csv')}</Button>
        <Button variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={() => setPrinting(true)}>{t('acct.print_a4')}</Button>
      </>}>
      <div className="space-y-4">
        <Seg value={period} onChange={setPeriod} options={(['month', 'last', '3m', 'all', 'range'] as Period[]).map((p) => ({ value: p, label: t(`acct.period_${p}`) }))} />
        {period === 'range' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('acct.from')}><input className="input" type="date" dir="ltr" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></Field>
            <Field label={t('acct.to')}><input className="input" type="date" dir="ltr" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></Field>
          </div>
        )}
        {acc.error ? <Refused error={acc.error} /> : !a ? <Spinner /> : <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label={t('acct.opening')} value={money(a.opening)} sub={a.from ? date(a.from) : '—'} />
            <Stat tone="brand" label={t('acct.closing')} value={money(a.closing)} sub={date(a.to)} />
            <Stat label={t('customers.oldest')} value={a.oldest_due && a.customer.balance > 0 ? date(a.oldest_due) : '—'} />
          </div>
          <Lines a={a} />
        </>}
      </div>
      {printing && a && createPortal(<Sheet a={a} shop={shop} />, document.body)}
    </Modal>
  )
}

const slug = (s: string) => s.normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'client'

/** The movements of the period between the opening and the closing balance. */
function Lines({ a, paper }: { a: any; paper?: boolean }) {
  const { t, tt, money, date } = useI18n()
  const rows: any[] = a.rows
  const table = (
    <table className={cx('w-full', !paper && 'min-w-[600px]')}>
      <thead><tr>
        <th className="th">{t('common.date')}</th><th className="th">{t('customers.movement')}</th><th className="th">{t('acct.ref')}</th>
        <th className="th text-end">{t('acct.debit')}</th><th className="th text-end">{t('acct.credit')}</th><th className="th text-end">{t('customers.balance_after')}</th>
      </tr></thead>
      <tbody>
        <tr className="row bg-panel/60"><td className="td" colSpan={5}><b>{t('acct.opening')}</b></td><td className="td num text-end font-bold">{money(a.opening, false)}</td></tr>
        {rows.length === 0 && <tr className="row"><td className="td text-center text-mute" colSpan={6}>{t('acct.no_rows')}</td></tr>}
        {rows.map((r) => (
          <tr key={r.id} className="row" data-line={r.kind}>
            <td className="td num whitespace-nowrap text-body">{date(r.created_at)}</td>
            <td className="td"><span className="font-semibold">{tt(`ledger.${r.kind}`, r.kind)}</span>{r.method ? <span className="text-body"> · {t(`acct.method_${r.method}`)}{r.cheque_number ? ` ${r.cheque_number}` : ''}</span> : null}{r.note ? <span className="text-body"> · {r.note}</span> : null}</td>
            <td className="td num text-body" dir="ltr">{r.ref ?? ''}</td>
            <td className="td num text-end">{r.amount > 0 ? money(r.amount, false) : ''}</td>
            <td className="td num text-end text-ok">{r.amount < 0 ? money(-r.amount, false) : ''}</td>
            <td className="td num text-end font-bold">{money(r.balance_after, false)}</td>
          </tr>
        ))}
        <tr className="row bg-panel/60"><td className="td" colSpan={5}><b>{t('acct.closing')}</b></td><td className="td num text-end font-extrabold">{money(a.closing, false)}</td></tr>
      </tbody>
    </table>
  )
  return paper ? table : <TableBox className="rounded-btn border border-line">{table}</TableBox>
}

/** The statement on an A4 page, with the shop's identity. */
function Sheet({ a, shop }: { a: any; shop: Shop }) {
  const { t, money, date, dir, lang } = useI18n()
  const c = a.customer
  return (
    <div dir={dir} className="print-sheet sheet-a4 hidden print:block" data-statement>
      <div className="flex items-start justify-between gap-6">
        <div>
          <div className="text-[18px] font-extrabold">{shop.name}</div>
          {shop.address && <div>{shop.address}</div>}
          <div>{[shop.city, shop.phone].filter(Boolean).join(' · ')}</div>
          {shop.ice && <div>ICE <span dir="ltr">{shop.ice}</span></div>}
        </div>
        <div className="text-end">
          <div className="text-[18px] font-extrabold">{t('acct.statement')}</div>
          <div>{a.from ? t('acct.period_of', { from: date(a.from), to: date(a.to) }) : t('acct.period_until', { to: date(a.to) })}</div>
          <div className="text-[11px]">{t('acct.printed_on', { date: date(new Date().toISOString(), true) })}</div>
        </div>
      </div>
      <div className="my-4 rounded-btn border border-line p-3">
        <div className="text-[15px] font-bold">{c.name}</div>
        <div>{[c.phone, c.city, c.address].filter(Boolean).join(' · ')}</div>
        {c.ice && <div>ICE <span dir="ltr">{c.ice}</span></div>}
      </div>
      <Lines a={a} paper />
      <div className="mt-4 flex justify-between gap-6 text-[13px]">
        <span>{a.oldest_due && a.closing > 0 ? t('acct.oldest', { date: date(a.oldest_due) }) : ''}</span>
        <b>{t('acct.closing')}{lang === 'fr' ? ' : ' : ': '}{money(a.closing)}</b>
      </div>
    </div>
  )
}
