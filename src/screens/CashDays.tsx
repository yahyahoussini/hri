// Caisse & chèques, for the gérant and the owner: every till day with its Z
// report and its gap, the cheques waiting in the drawer, and expenses.
import { useState } from 'react'
import { Banknote, CircleCheck, CircleX, Landmark, Printer, ReceiptText, Wallet } from 'lucide-react'
import { rpc } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import { Badge, Button, Card, Empty, Field, Modal, Note, PageHead, Refused, Seg, Spinner, Stat, Toggle, cx, useAction, useLoad } from '../ui/kit'
import { ZReport } from './Till'

type Tab = 'days' | 'cheques'

export default function CashDays() {
  const { t } = useI18n()
  const s = useSession()
  const [tab, setTab] = useState<Tab>('days')
  const [expense, setExpense] = useState(false)
  const [tick, setTick] = useState(0)
  return (
    <div>
      <PageHead kicker={t('cash.kicker')} title={t('nav.cash')} sub={t('cash.sub')}
        actions={<>
          <Seg value={tab} onChange={setTab} options={[{ value: 'days', label: t('cash.tab_days') }, { value: 'cheques', label: t('cash.tab_cheques') }]} />
          {s.can('expenses.manage') && <Button variant="secondary" icon={<ReceiptText className="h-4 w-4" />} onClick={() => setExpense(true)}>{t('cash.expense')}</Button>}
        </>} />
      {tab === 'days' ? <Days key={tick} /> : <Cheques />}
      {expense && <ExpenseForm onClose={() => setExpense(false)} onDone={() => { setExpense(false); setTick((x) => x + 1) }} />}
    </div>
  )
}

function Days() {
  const { t, money, date } = useI18n()
  const s = useSession()
  const list = useLoad(() => rpc('list_cash_sessions', { p_org: s.org, p_limit: 40 }), [s.org])
  const [open, setOpen] = useState<any | null>(null)
  const rows: any[] = list.data ?? []
  const closed = rows.filter((z) => z.status === 'closed')
  const gaps = closed.filter((z) => Number(z.difference) !== 0)
  const gapSum = closed.reduce((n, z) => n + Number(z.difference ?? 0), 0)
  return (
    <>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Stat tone="brand" label={t('cash.open_now')} value={rows.filter((z) => z.status === 'open').length} sub={t('cash.open_now_sub')} />
        <Stat label={t('cash.days_with_gap')} value={`${gaps.length} / ${closed.length}`} sub={t('cash.days_with_gap_sub')} />
        <Stat label={t('cash.gap_sum')} value={<span className={gapSum < 0 ? 'text-bad' : gapSum > 0 ? 'text-ok' : undefined}>{gapSum > 0 ? '+' : ''}{money(gapSum)}</span>} sub={t('cash.gap_sum_sub')} />
      </div>
      <Card className="overflow-hidden">
        {list.error ? <Refused error={list.error} /> : list.loading && !list.data ? <Spinner /> : rows.length === 0 ? <Empty icon={<Wallet className="h-5 w-5" />} title={t('cash.none')} /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead><tr>
                <th className="th">Z</th><th className="th">{t('cash.opened')}</th><th className="th">{t('ticket.cashier')}</th><th className="th text-end">{t('z.tickets')}</th>
                <th className="th text-end">{t('z.sales')}</th><th className="th text-end">{t('z.expected')}</th><th className="th text-end">{t('z.counted')}</th><th className="th text-end">{t('z.difference')}</th>
              </tr></thead>
              <tbody>
                {rows.map((z) => {
                  const diff = Number(z.difference ?? 0)
                  return (
                    <tr key={z.session_id} className="row cursor-pointer hover:bg-brand-tint/40" onClick={() => setOpen(z)}>
                      <td className="td num font-bold">{z.status === 'open' ? <Badge tone="ok">{t('cash.open')}</Badge> : `Z${z.z_no}`}</td>
                      <td className="td num text-body">{date(z.opened_at, true)}</td>
                      <td className="td">{z.opened_by_name}</td>
                      <td className="td num text-end">{z.tickets}</td>
                      <td className="td num text-end font-bold">{money(z.sales_total, false)}</td>
                      <td className="td num text-end text-body">{z.expected_cash == null ? '—' : money(z.expected_cash, false)}</td>
                      <td className="td num text-end text-body">{z.counted_cash == null ? '—' : money(z.counted_cash, false)}</td>
                      <td className={cx('td num text-end font-extrabold', z.status === 'open' ? 'text-mute' : diff === 0 ? 'text-ok' : 'text-bad')}>{z.status === 'open' ? '—' : `${diff > 0 ? '+' : ''}${money(diff, false)}`}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {open && (
        <Modal title={open.status === 'open' ? t('cash.live_title') : t('z.title', { n: open.z_no })} sub={open.status === 'open' ? t('cash.live_sub') : open.note ?? undefined} onClose={() => setOpen(null)}
          footer={<Button variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={() => window.print()}>{t('common.print')}</Button>}>
          <ZReport z={open} />
        </Modal>
      )}
    </>
  )
}

const CHEQUE_TONE = { holding: 'brand', deposited: 'warn', cleared: 'ok', bounced: 'bad', cancelled: 'neutral' } as const

function Cheques() {
  const { t, money, date } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [filter, setFilter] = useState<'open' | 'all'>('open')
  const list = useLoad(() => rpc('list_cheques', { p_org: s.org, p_status: null }), [s.org])
  const [bounce, setBounce] = useState<any | null>(null)
  const all: any[] = list.data ?? []
  const rows = filter === 'open' ? all.filter((c) => c.status === 'holding' || c.status === 'deposited') : all
  const today = new Date().toISOString().slice(0, 10)
  const holding = all.filter((c) => c.status === 'holding')
  const set = (c: any, status: string, okText: string) => run(async () => {
    await rpc('set_cheque_status', { p_org: s.org, p_cheque: c.id, p_status: status })
    setBounce(null)
    list.reload()
  }, okText)
  return (
    <>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Stat tone="brand" label={t('cheques.in_drawer')} value={money(holding.reduce((n, c) => n + Number(c.amount), 0))} sub={t('cheques.in_drawer_sub', { n: holding.length })} />
        <Stat label={t('cheques.due_now')} value={holding.filter((c) => c.due_date <= today).length} sub={t('cheques.due_now_sub')} />
        <Stat label={t('cheques.bounced')} value={all.filter((c) => c.status === 'bounced').length} sub={t('cheques.bounced_sub')} />
      </div>
      <Card className="overflow-hidden">
        <div className="border-b border-line p-3"><Seg value={filter} onChange={setFilter} options={[{ value: 'open', label: t('cheques.to_handle') }, { value: 'all', label: t('common.all') }]} /></div>
        {list.error ? <Refused error={list.error} /> : list.loading && !list.data ? <Spinner /> : rows.length === 0 ? <Empty icon={<Landmark className="h-5 w-5" />} title={t('cheques.none')} /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead><tr><th className="th">{t('cheque.number')}</th><th className="th">{t('ticket.customer')}</th><th className="th">{t('cheque.bank')}</th><th className="th">{t('cheque.due')}</th><th className="th text-end">{t('common.amount')}</th><th className="th">{t('stock.state')}</th><th className="th" /></tr></thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id} className="row">
                    <td className="td num font-bold" dir="ltr">{c.number}</td>
                    <td className="td">{c.customer_name ?? '—'}</td>
                    <td className="td text-body">{c.bank ?? '—'}</td>
                    <td className={cx('td num', c.status === 'holding' && c.due_date <= today ? 'font-bold text-warn' : 'text-body')}>{date(c.due_date)}</td>
                    <td className="td num text-end font-bold">{money(c.amount, false)}</td>
                    <td className="td"><Badge tone={CHEQUE_TONE[c.status as keyof typeof CHEQUE_TONE]}>{t(`cheques.status_${c.status}`)}</Badge></td>
                    <td className="td"><span className="flex justify-end gap-1">
                      {c.status === 'holding' && <Button size="sm" variant="soft" disabled={busy} icon={<Banknote className="h-4 w-4" />} onClick={() => set(c, 'deposited', t('cheques.deposited_ok'))}>{t('cheques.deposit')}</Button>}
                      {(c.status === 'holding' || c.status === 'deposited') && <>
                        <button type="button" title={t('cheques.clear')} aria-label={t('cheques.clear')} disabled={busy} className="rounded-btn p-2 text-body hover:bg-ok-tint hover:text-ok" onClick={() => set(c, 'cleared', t('cheques.cleared_ok'))}><CircleCheck className="h-4 w-4" /></button>
                        <button type="button" title={t('cheques.bounce')} aria-label={t('cheques.bounce')} disabled={busy} className="rounded-btn p-2 text-body hover:bg-bad-tint hover:text-bad" onClick={() => setBounce(c)}><CircleX className="h-4 w-4" /></button>
                      </>}
                    </span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {bounce && (
        <Modal title={t('cheques.bounce_title')} sub={`${bounce.number} · ${money(bounce.amount)}`} onClose={() => setBounce(null)}
          footer={<>
            <Button variant="ghost" onClick={() => setBounce(null)}>{t('common.cancel')}</Button>
            <Button variant="danger" busy={busy} onClick={() => set(bounce, 'bounced', t('cheques.bounced_ok'))}>{t('cheques.bounce_confirm')}</Button>
          </>}>
          <Note tone="warn">{t('cheques.bounce_note', { customer: bounce.customer_name ?? '—' })}</Note>
        </Modal>
      )}
    </>
  )
}

const CATEGORIES = ['transport', 'rent', 'utilities', 'salary', 'supplies', 'other'] as const

function ExpenseForm({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { t } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const session = s.register?.open_session ?? null
  const [category, setCategory] = useState<string>('transport')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [fromTill, setFromTill] = useState(!!session)
  const value = Number(amount.replace(',', '.')) || 0
  return (
    <Modal title={t('cash.expense')} sub={t('cash.expense_sub')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={value <= 0} onClick={() => run(async () => {
          await rpc('record_expense', { p_org: s.org, p_expense: { category: t(`expense.${category}`), amount: value, note: note || null, ...(fromTill && session ? { session_id: session.id } : {}) } })
          onDone()
        }, t('common.saved'))}>{t('common.save')}</Button>
      </>}>
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {CATEGORIES.map((c) => (
            <button key={c} type="button" onClick={() => setCategory(c)} className={cx('rounded-full border px-3 py-1.5 text-[13px] font-bold transition', c === category ? 'border-brand bg-brand text-white' : 'border-line bg-white text-body hover:border-brand')}>{t(`expense.${c}`)}</button>
          ))}
        </div>
        <Field label={t('common.amount')}><input className="input num text-[20px] font-bold" dir="ltr" inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label={t('common.note')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {session && <label className="flex items-center gap-2 text-[13.5px] font-bold text-body"><Toggle on={fromTill} onChange={setFromTill} label={t('cash.from_till')} />{t('cash.from_till')}</label>}
      </div>
    </Modal>
  )
}
