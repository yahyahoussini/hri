// Tickets: what was sold, by whom, and how it was paid. A caissier sees their own
// tickets; managers see all. Search by number, customer or invoice number, and by day.
// A ticket opens to be printed again, to give its invoice ("Facture", numbered by the
// database once for all) or its delivery note, to take goods back or to be cancelled.
// Cancelling a ticket or taking goods back needs the right, or a manager's PIN.
import { useState, type ReactNode } from 'react'
import { Ban, FileText, Printer, Receipt, Search, Truck, Undo2 } from 'lucide-react'
import { newId, rpc } from '../lib/api'
import { printTicket, systemPrint } from '../lib/devices/print'
import { useDevicePrefs } from '../lib/devices/prefs'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import { useApproval } from '../ui/Approval'
import { TicketView } from '../ui/Ticket'
import { Badge, Button, Card, Empty, Field, Modal, Note, PageHead, Refused, Seg, Spinner, useAction, useLoad, useToast } from '../ui/kit'
import { QuotesTab } from './offers/Quotes'
import { DeliveryNote, InvoiceSheet } from './till/Invoice'
import { deviceSentence, usePaperWords } from './till/deviceText'
import { HelpButton } from '../ui/Help'

/** Which tab opens first: the dashboard's "Devis en attente" opens the quotes. */
function firstTab(): 'sales' | 'quotes' {
  try {
    const v = sessionStorage.getItem('hri.tickets.tab')
    if (v !== null) sessionStorage.removeItem('hri.tickets.tab')
    return v === 'quotes' ? 'quotes' : 'sales'
  } catch { return 'sales' }
}

export default function Tickets() {
  const { t } = useI18n()
  const [tab, setTab] = useState(firstTab)
  const tabs = <Seg value={tab} onChange={setTab} options={[{ value: 'sales', label: t('nav.tickets') }, { value: 'quotes', label: t('offer.tab_quotes') }]} />
  return tab === 'quotes' ? <QuotesTab tabs={tabs} /> : <SalesTab tabs={tabs} />
}

function SalesTab({ tabs }: { tabs: ReactNode }) {
  const { t, money, date } = useI18n()
  const s = useSession()
  const [q, setQ] = useState('')
  const [day, setDay] = useState('')
  const list = useLoad(() => rpc('list_sales', { p_org: s.org, p_filter: { limit: 150, q: q.trim() || null, day: day || null } }), [s.org, q, day])
  const [open, setOpen] = useState<string | null>(null)
  const rows: any[] = list.data ?? []
  return (
    <div>
      <PageHead kicker={t('tickets.kicker')} title={t('nav.tickets')} sub={s.can('sales.view_all') ? t('tickets.sub_all') : t('tickets.sub_mine')} help={<HelpButton id="tickets" />} actions={tabs} />
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
          <input className="input ps-9" value={q} placeholder={t('tickets.search')} onChange={(e) => setQ(e.target.value)} />
        </div>
        <label className="flex items-center gap-2 text-[13px] font-bold text-ink">
          {t('tickets.day')}
          <input className="input w-auto" type="date" dir="ltr" value={day} onChange={(e) => setDay(e.target.value)} />
        </label>
        {(q || day) && <Button variant="ghost" size="sm" onClick={() => { setQ(''); setDay('') }}>{t('tickets.all_days')}</Button>}
      </div>
      <Card className="overflow-hidden">
        {list.error ? <Refused error={list.error} /> : list.loading && !list.data ? <Spinner /> : rows.length === 0 ? (
          <Empty icon={<Receipt className="h-5 w-5" />} title={t('tickets.none')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead><tr>
                <th className="th">{t('tickets.code')}</th><th className="th">{t('common.date')}</th><th className="th">{t('ticket.customer')}</th>
                <th className="th">{t('ticket.cashier')}</th><th className="th">{t('tickets.payment')}</th><th className="th text-end">{t('ticket.total')}</th>
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="row cursor-pointer hover:bg-brand-tint/40" onClick={() => setOpen(r.id)}>
                    <td className="td num font-bold" dir="ltr">{r.ticket_code}</td>
                    <td className="td num text-body">{date(r.created_at, true)}</td>
                    <td className="td">{r.customer_name ?? <span className="text-mute">{t('till.walk_in')}</span>}</td>
                    <td className="td text-body">{r.cashier_name}</td>
                    <td className="td"><span className="flex flex-wrap gap-1">
                      {r.status === 'voided' ? <Badge tone="bad">{t('ticket.voided')}</Badge> : <>
                        {(r.methods as string[]).map((m) => <Badge key={m}>{t(`method.${m}`)}</Badge>)}
                        {r.credit_amount > 0 && <Badge tone={r.due_remaining > 0 ? 'warn' : 'ok'}>{t('method.credit')}</Badge>}
                        {r.has_returns && <Badge tone="brand">{t('tickets.returned')}</Badge>}
                      </>}
                      {r.invoice_number && <Badge tone="ok"><span className="num" dir="ltr">{r.invoice_number}</span></Badge>}
                    </span></td>
                    <td className={`td num text-end font-bold ${r.status === 'voided' ? 'text-mute line-through' : ''}`}>{money(r.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {open && <TicketModal id={open} onClose={() => setOpen(null)} onChanged={list.reload} />}
    </div>
  )
}

type Mode = 'view' | 'void' | 'return' | 'invoice' | 'delivery'

export function TicketModal({ id, initial = 'view', onClose, onChanged }: { id: string; initial?: Mode; onClose: () => void; onChanged?: () => void }) {
  const { t } = useI18n()
  const s = useSession()
  const approve = useApproval()
  const toast = useToast()
  const { busy, run } = useAction()
  const [prefs] = useDevicePrefs()
  const words = usePaperWords()
  const sale = useLoad(() => rpc('get_sale', { p_org: s.org, p_sale_id: id }), [id])
  const [mode, setMode] = useState<Mode>(initial)
  const [reason, setReason] = useState('')
  const [qtys, setQtys] = useState<Record<string, string>>({})
  const [refund, setRefund] = useState<'cash' | 'account'>('cash')
  const d = sale.data
  const done = (text: string) => { setMode('view'); setReason(''); setQtys({}); sale.reload(); onChanged?.(); return text }

  const doVoid = () => run(async () => {
    await approve((approvalId) => rpc('void_sale', { p_org: s.org, p_sale_id: id, p_reason: reason, p_approval_id: approvalId }))
    done('')
  }, t('tickets.void_done'))

  const returnLines = d ? d.lines.map((l: any) => ({ sale_line_id: l.id, qty: Number((qtys[l.id] ?? '').replace(',', '.')) || 0 })).filter((l: any) => l.qty > 0) : []
  const doReturn = () => run(async () => {
    const clientId = newId()
    await approve((approvalId) => rpc('create_sale_return', { p_org: s.org, p_return: {
      client_uuid: clientId, sale_id: id, register_id: s.register?.id, lines: returnLines, refund, reason: reason || null, approval_id: approvalId } }))
    done('')
  }, t('tickets.return_done'))

  const print = () => { try { systemPrint() } catch (e) { toast(deviceSentence(e, t), 'bad') } }
  const back = <Button variant="ghost" onClick={() => setMode('view')}>{t('common.back')}</Button>

  return (
    <Modal title={d ? d.ticket_code : t('nav.tickets')} onClose={onClose} wide={mode !== 'view' && mode !== 'void'}
      footer={mode === 'view' ? <>
        {d?.status === 'completed' && !d.invoice && <Button variant="ghost" icon={<Ban className="h-4 w-4" />} onClick={() => setMode('void')}>{t('tickets.void')}</Button>}
        {d?.status === 'completed' && <Button variant="ghost" icon={<Undo2 className="h-4 w-4" />} onClick={() => setMode('return')}>{t('tickets.return')}</Button>}
        {d && <Button variant="ghost" icon={<Truck className="h-4 w-4" />} onClick={() => setMode('delivery')}>{t('tickets.delivery')}</Button>}
        {d && (d.status === 'completed' || d.invoice) && <Button variant="ghost" icon={<FileText className="h-4 w-4" />} onClick={() => setMode('invoice')}>{t('tickets.invoice')}</Button>}
        <Button variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={() => d && printTicket(d, words, prefs).catch((e) => toast(deviceSentence(e, t), 'bad'))}>{t('common.print')}</Button>
      </> : mode === 'delivery' ? <>
        {back}
        <Button variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={print}>{t('common.print')}</Button>
      </> : mode === 'invoice' ? back : <>
        {back}
        {mode === 'void'
          ? <Button variant="danger" busy={busy} disabled={reason.trim().length < 3} onClick={doVoid}>{t('tickets.void_confirm')}</Button>
          : <Button busy={busy} disabled={returnLines.length === 0} onClick={doReturn}>{t('tickets.return_confirm')}</Button>}
      </>}>
      {sale.error ? <Refused error={sale.error} /> : !d ? <Spinner /> : mode === 'view' ? <TicketView sale={d} paper={prefs.paper} /> : mode === 'delivery' ? <DeliveryNote sale={d} /> : mode === 'invoice' ? (
        <InvoicePane sale={d} onIssued={() => { sale.reload(); onChanged?.() }} onPrint={print} />
      ) : mode === 'void' ? (
        <div className="space-y-3">
          <Note tone="warn">{t('tickets.void_note')}</Note>
          <Field label={t('common.reason')}><input className="input" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('tickets.void_reason_ph')} /></Field>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead><tr><th className="th">{t('stock.product')}</th><th className="th text-end">{t('tickets.sold_qty')}</th><th className="th text-end">{t('tickets.return_qty')}</th></tr></thead>
              <tbody>
                {d.lines.map((l: any) => {
                  const left = l.qty - l.returned_qty
                  return (
                    <tr key={l.id} className="row">
                      <td className="td font-semibold">{l.label}</td>
                      <td className="td num text-end text-body">{left}</td>
                      <td className="td text-end"><input className="num h-9 w-20 rounded-btn border border-line px-2 text-end font-bold outline-none focus:border-brand disabled:bg-panel" dir="ltr" inputMode="decimal" placeholder="0"
                        disabled={left <= 0} value={qtys[l.id] ?? ''} onChange={(e) => setQtys({ ...qtys, [l.id]: e.target.value })} /></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-[13px] font-bold text-ink">{t('tickets.refund_how')}</span>
            <Seg value={refund} onChange={setRefund} options={[{ value: 'cash', label: t('tickets.refund_cash') }, ...(d.customer ? [{ value: 'account' as const, label: t('tickets.refund_account') }] : [])]} />
          </div>
          <Field label={t('common.reason')}><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <Note tone="brand">{t('tickets.return_note')}</Note>
        </div>
      )}
    </Modal>
  )
}

/** The ticket's invoice: shown and printed when it has one; otherwise the buyer's details, then one number for ever. */
function InvoicePane({ sale, onIssued, onPrint }: { sale: any; onIssued: () => void; onPrint: () => void }) {
  const { t } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const inv = useLoad(() => rpc('get_invoice', { p_org: s.org, p_sale_id: sale.id }), [sale.id])
  const c = sale.customer
  const [name, setName] = useState<string>(c?.name ?? '')
  const [address, setAddress] = useState<string>([c?.address, c?.city].filter(Boolean).join(', '))
  const [ice, setIce] = useState<string>(c?.ice ?? '')
  const [issued, setIssued] = useState<any | null>(null)
  const shown = issued ?? inv.data
  if (inv.error) return <Refused error={inv.error} />
  if (inv.loading && !inv.data && !issued) return <Spinner />
  if (shown) {
    return (
      <div className="space-y-3">
        <div className="no-print flex flex-wrap items-center justify-between gap-2">
          <span className="text-[13px] text-body">{t('invoice.kept')}</span>
          <Button variant="secondary" size="sm" icon={<Printer className="h-4 w-4" />} onClick={onPrint}>{t('common.print')}</Button>
        </div>
        <InvoiceSheet inv={shown} />
      </div>
    )
  }
  if (sale.status !== 'completed') return <Note tone="warn">{t('invoice.voided')}</Note>
  const badIce = ice.trim() !== '' && !/^\d{15}$/.test(ice.trim())
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(async () => {
      setIssued(await rpc('issue_invoice', { p_org: s.org, p_sale_id: sale.id, p_customer: { name: name.trim(), address: address.trim(), ice: ice.trim() } }))
      onIssued()
    }, t('invoice.issued')) }}>
      <Note tone="brand">{t('invoice.once')}</Note>
      <Field label={t('invoice.buyer_name')}><input className="input" autoFocus required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label={t('invoice.buyer_address')}><input className="input" maxLength={200} value={address} onChange={(e) => setAddress(e.target.value)} /></Field>
      <Field label={t('invoice.buyer_ice')} hint={t('invoice.ice_hint')}><input className="input num" dir="ltr" inputMode="numeric" maxLength={15} value={ice} onChange={(e) => setIce(e.target.value.replace(/\D/g, ''))} /></Field>
      {badIce && <Note tone="warn">{t('invoice.ice_bad')}</Note>}
      <div className="flex justify-end">
        <Button type="submit" busy={busy} disabled={name.trim().length < 2 || badIce} icon={<FileText className="h-4 w-4" />}>{t('invoice.issue')}</Button>
      </div>
    </form>
  )
}
