// Tickets: what was sold, by whom, and how it was paid. A caissier sees their own
// tickets; managers see all. Cancelling a ticket or taking goods back needs the
// right, or a manager's PIN.
import { useState } from 'react'
import { Ban, Printer, Receipt, Undo2 } from 'lucide-react'
import { newId, rpc } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import { useApproval } from '../ui/Approval'
import { TicketView } from '../ui/Ticket'
import { Badge, Button, Card, Empty, Field, Modal, Note, PageHead, Refused, Seg, Spinner, useAction, useLoad } from '../ui/kit'

export default function Tickets() {
  const { t, money, date } = useI18n()
  const s = useSession()
  const list = useLoad(() => rpc('list_sales', { p_org: s.org, p_filter: { limit: 150 } }), [s.org])
  const [open, setOpen] = useState<string | null>(null)
  const rows: any[] = list.data ?? []
  return (
    <div>
      <PageHead kicker={t('tickets.kicker')} title={t('nav.tickets')} sub={s.can('sales.view_all') ? t('tickets.sub_all') : t('tickets.sub_mine')} />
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

export function TicketModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged?: () => void }) {
  const { t } = useI18n()
  const s = useSession()
  const approve = useApproval()
  const { busy, run } = useAction()
  const sale = useLoad(() => rpc('get_sale', { p_org: s.org, p_sale_id: id }), [id])
  const [mode, setMode] = useState<'view' | 'void' | 'return'>('view')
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

  return (
    <Modal title={d ? d.ticket_code : t('nav.tickets')} onClose={onClose} wide={mode === 'return'}
      footer={mode === 'view' ? <>
        {d?.status === 'completed' && <Button variant="ghost" icon={<Ban className="h-4 w-4" />} onClick={() => setMode('void')}>{t('tickets.void')}</Button>}
        {d?.status === 'completed' && <Button variant="ghost" icon={<Undo2 className="h-4 w-4" />} onClick={() => setMode('return')}>{t('tickets.return')}</Button>}
        <Button variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={() => window.print()}>{t('common.print')}</Button>
      </> : <>
        <Button variant="ghost" onClick={() => setMode('view')}>{t('common.back')}</Button>
        {mode === 'void'
          ? <Button variant="danger" busy={busy} disabled={reason.trim().length < 3} onClick={doVoid}>{t('tickets.void_confirm')}</Button>
          : <Button busy={busy} disabled={returnLines.length === 0} onClick={doReturn}>{t('tickets.return_confirm')}</Button>}
      </>}>
      {sale.error ? <Refused error={sale.error} /> : !d ? <Spinner /> : mode === 'view' ? <TicketView sale={d} /> : mode === 'void' ? (
        <div className="space-y-3">
          <Note tone="warn">{t('tickets.void_note')}</Note>
          <Field label={t('common.reason')}><input className="input" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('tickets.void_reason_ph')} /></Field>
        </div>
      ) : (
        <div className="space-y-4">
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
