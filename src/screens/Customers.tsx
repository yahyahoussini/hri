// Clients & crédit: the shop's credit book. Who owes what, since when, against
// which limit; payments (versements) clear the oldest debt first.
import { useState } from 'react'
import { Banknote, BellRing, FileText, HandCoins, Pencil, Plus, ReceiptText, Scale, Search, UserRound } from 'lucide-react'
import { newId, rpc } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import type { Level } from '../lib/types'
import { useDevicePrefs } from '../lib/devices/prefs'
import { Badge, Button, Card, Empty, Field, Modal, Note, PageHead, Refused, Seg, Spinner, Stat, Toggle, cx, useAction, useLoad } from '../ui/kit'
import { PrintCopy } from './charges/shared'
import AccountModal from './customers/Account'
import RemindModal, { RemindedLine } from './customers/Remind'
import Round from './customers/Round'
import { CustomerPoints } from './customers/Points'
import { ReceiptActions, ReceiptModal, ReceiptView, useShop } from './customers/Receipt'
import { HelpButton } from '../ui/Help'

export default function Customers() {
  const { t, money, date, lang } = useI18n()
  const s = useSession()
  const [tab, setTab] = useState<'list' | 'round'>('list')
  const [q, setQ] = useState('')
  const [debtors, setDebtors] = useState(false)
  const list = useLoad(() => rpc('list_customers', { p_org: s.org, p_search: q || null, p_only_debtors: debtors }), [s.org, q, debtors])
  const [open, setOpen] = useState<string | null>(null)
  const [edit, setEdit] = useState<any | null>(null)
  const rows: any[] = list.data ?? []
  const owed = rows.reduce((n, c) => n + Number(c.balance), 0)

  return (
    <div>
      <PageHead kicker={t('customers.kicker')} title={t('nav.customers')} sub={t('customers.sub')} help={<HelpButton id={tab === 'round' ? 'customers.round' : 'customers'} />}
        actions={<>
          <Seg value={tab} onChange={setTab} options={[{ value: 'list', label: t('acct.tab_list') }, { value: 'round', label: t('acct.tab_round') }]} />
          {s.can('customers.create') && <Button icon={<Plus className="h-4 w-4" />} onClick={() => setEdit({})}>{t('customers.new')}</Button>}
        </>} />
      {tab === 'round' ? <Round key={list.data ? rows.length + owed : 0} onOpen={setOpen} /> : <>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Stat tone="brand" label={t('customers.total_owed')} value={money(owed)} sub={t('customers.total_owed_sub')} />
        <Stat label={t('customers.debtors')} value={rows.filter((c) => c.balance > 0).length} sub={t('customers.of_n', { n: rows.length })} />
        <Stat label={t('customers.over_limit')} value={rows.filter((c) => c.over_limit).length} sub={t('customers.over_limit_sub')} />
      </div>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-3">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
            <input className="input ps-9" placeholder={t('customers.search')} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-[13.5px] font-bold text-body"><Toggle on={debtors} onChange={setDebtors} label={t('customers.only_debtors')} />{t('customers.only_debtors')}</label>
        </div>
        {list.error ? <Refused error={list.error} /> : list.loading && !list.data ? <Spinner /> : rows.length === 0 ? (
          <Empty icon={<UserRound className="h-5 w-5" />} title={t('customers.none')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead><tr>
                <th className="th">{t('customers.name')}</th><th className="th">{t('customers.level')}</th><th className="th text-end">{t('customers.owes')}</th>
                <th className="th w-[220px]">{t('customers.limit')}</th><th className="th">{t('customers.oldest')}</th><th className="th" />
              </tr></thead>
              <tbody>
                {rows.map((c) => {
                  // The true share of the limit used (117 % when over it); the bar itself stops full.
                  const pct = c.credit_limit > 0 ? Math.max(0, Math.round((c.balance / c.credit_limit) * 100)) : c.balance > 0 ? 100 : 0
                  const over = c.over_limit || pct > 100
                  return (
                    <tr key={c.id} className="row cursor-pointer hover:bg-brand-tint/40" onClick={() => setOpen(c.id)}>
                      <td className="td"><div className="font-bold">{c.name}</div><div className="num text-[12px] text-body" dir="ltr">{c.phone}</div><RemindedLine r={c.last_reminder} /></td>
                      <td className="td"><Badge tone="brand">{t(`level.${c.price_level}`)}</Badge></td>
                      <td className={cx('td num text-end text-[15px] font-extrabold', c.balance > 0 ? 'text-ink' : 'text-mute')}>{money(c.balance)}</td>
                      <td className="td">
                        <div className="h-2 overflow-hidden rounded-full bg-panel" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={t('customers.limit')}><div className={cx('h-full rounded-full', over ? 'bg-bad' : pct >= 80 ? 'bg-warn' : 'bg-brand')} style={{ width: `${Math.min(100, pct)}%` }} /></div>
                        <div className="num mt-1 flex justify-between text-[11.5px] text-body"><span className={cx(over && 'font-extrabold text-bad')}>{lang === 'en' ? `${pct}%` : `${pct}\u00A0%`}</span><span>{money(c.credit_limit)}</span></div>
                      </td>
                      <td className="td num text-body">{c.oldest_due_at ? date(c.oldest_due_at) : '—'}</td>
                      <td className="td text-end">{c.over_limit && <Badge tone="bad">{t('customers.over_limit')}</Badge>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      </>}
      {open && <Statement id={open} onClose={() => setOpen(null)} onChanged={list.reload} onEdit={(c) => { setOpen(null); setEdit(c) }} />}
      {edit && <CustomerForm customer={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); list.reload() }} />}
    </div>
  )
}

// ───────── One customer's page of the credit book ─────────
function Statement({ id, onClose, onChanged, onEdit }: { id: string; onClose: () => void; onChanged: () => void; onEdit: (c: any) => void }) {
  const { t, tt, money, date } = useI18n()
  const s = useSession()
  const st = useLoad(() => rpc('customer_statement', { p_org: s.org, p_customer: id }), [id])
  const [modal, setModal] = useState<null | 'pay' | 'adjust' | 'account' | 'remind'>(null)
  const [receipt, setReceipt] = useState<string | null>(null)
  const d = st.data
  const c = d?.customer
  const changed = () => { setModal(null); st.reload(); onChanged() }
  return (
    <Modal wide title={c?.name ?? '…'} sub={c ? [c.phone, c.city].filter(Boolean).join(' · ') : undefined} onClose={onClose}
      footer={c && <>
        {s.can('customers.manage') && <Button variant="ghost" icon={<Scale className="h-4 w-4" />} onClick={() => setModal('adjust')}>{t('customers.adjust')}</Button>}
        {s.can('customers.manage') && <Button variant="secondary" icon={<Pencil className="h-4 w-4" />} onClick={() => onEdit(c)}>{t('common.edit')}</Button>}
        <Button variant="secondary" icon={<FileText className="h-4 w-4" />} onClick={() => setModal('account')}>{t('acct.statement')}</Button>
        {s.can('payments.collect') && c.balance > 0 && <Button variant="secondary" icon={<BellRing className="h-4 w-4" />} onClick={() => setModal('remind')}>{t('acct.remind')}</Button>}
        {s.can('payments.collect') && <Button icon={<HandCoins className="h-4 w-4" />} disabled={c.balance <= 0} onClick={() => setModal('pay')}>{t('customers.collect')}</Button>}
      </>}>
      {st.error ? <Refused error={st.error} /> : !d ? <Spinner /> : (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat tone="brand" label={t('customers.owes')} value={money(c.balance)} />
            <Stat label={t('customers.limit')} value={money(c.credit_limit)} sub={<Badge tone="brand">{t(`level.${c.price_level}`)}</Badge>} />
            <Stat label={t('customers.available')} value={money(c.available_credit)} />
          </div>
          <RemindedLine r={c.last_reminder} />
          <CustomerPoints customerId={id} />
          {(d.open_sales.length > 0 || c.opening_due > 0) && (
            <div>
              <h3 className="mb-2 text-[12px] font-bold uppercase tracking-wider text-mute">{t('customers.unpaid_tickets')}</h3>
              <div className="flex flex-wrap gap-2">
                {c.opening_due > 0 && <span className="rounded-btn border border-line px-3 py-1.5 text-[13px]"><b>{t('customers.old_book')}</b> · <span className="num">{money(c.opening_due)}</span></span>}
                {d.open_sales.map((x: any) => (
                  <span key={x.id} className="rounded-btn border border-line px-3 py-1.5 text-[13px]"><b className="num" dir="ltr">{x.ticket_code}</b> · {date(x.created_at)} · <span className="num font-bold">{money(x.due_remaining)}</span></span>
                ))}
              </div>
            </div>
          )}
          <div>
            <h3 className="mb-2 text-[12px] font-bold uppercase tracking-wider text-mute">{t('customers.history')}</h3>
            <div className="overflow-x-auto rounded-btn border border-line">
              <table className="w-full min-w-[520px]">
                <thead><tr><th className="th">{t('common.date')}</th><th className="th">{t('customers.movement')}</th><th className="th text-end">{t('common.amount')}</th><th className="th text-end">{t('customers.balance_after')}</th><th className="th" /></tr></thead>
                <tbody>
                  {d.ledger.map((l: any) => (
                    <tr key={l.id} className="row">
                      <td className="td num text-body">{date(l.created_at, true)}</td>
                      <td className="td"><span className="font-semibold">{tt(`ledger.${l.kind}`, l.kind)}</span>{l.note ? <span className="text-body"> · {l.note}</span> : null}{l.by_name ? <span className="text-[12px] text-mute"> · {l.by_name}</span> : null}</td>
                      <td className={cx('td num text-end font-bold', l.amount < 0 ? 'text-ok' : 'text-ink')}>{'\u200E'}{l.amount > 0 ? '+' : '−'} {money(Math.abs(l.amount), false)}</td>
                      <td className="td num text-end text-body">{money(l.balance_after, false)}</td>
                      <td className="td w-10 text-end">{l.ref_type === 'customer_payment' && (
                        <button type="button" title={t('acct.reprint', { code: l.receipt_code })} aria-label={t('acct.reprint', { code: l.receipt_code })} className="rounded-btn p-1.5 text-body hover:bg-brand-tint hover:text-brand" onClick={() => setReceipt(l.ref_id)}><ReceiptText className="h-4 w-4" /></button>
                      )}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
      {modal === 'pay' && c && <PaymentModal customer={c} onClose={() => setModal(null)} onDone={changed} />}
      {modal === 'adjust' && c && <AdjustModal customer={c} onClose={() => setModal(null)} onDone={changed} />}
      {modal === 'remind' && c && <RemindModal c={{ ...c, oldest: c.oldest_due }} onClose={() => setModal(null)} onDone={changed} />}
      {modal === 'account' && c && <AccountModal customer={c} onClose={() => setModal(null)} />}
      {receipt && <ReceiptModal paymentId={receipt} onClose={() => setReceipt(null)} />}
    </Modal>
  )
}

// ───────── Un versement, then its receipt ─────────
function PaidModal({ r, onDone }: { r: any; onDone: () => void }) {
  const { t, money } = useI18n()
  const shop = useShop()
  const [prefs] = useDevicePrefs()
  return (
    <Modal title={t('customers.paid_title', { amount: money(r.amount) })} sub={t('customers.paid_sub', { balance: money(r.balance) })} onClose={onDone}
      footer={<><ReceiptActions r={r} /><Button arrow onClick={onDone}>{t('common.done')}</Button></>}>
      <ReceiptView r={r} shop={shop} paper={prefs.paper} />
      <PrintCopy><ReceiptView r={r} shop={shop} paper={prefs.paper} /></PrintCopy>
    </Modal>
  )
}

type Method = 'cash' | 'cheque' | 'effet' | 'transfer' | 'card'
function PaymentModal({ customer, onClose, onDone }: { customer: any; onClose: () => void; onDone: () => void }) {
  const { t, money } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [amount, setAmount] = useState(String(customer.balance))
  const [method, setMethod] = useState<Method>('cash')
  const [cheque, setCheque] = useState({ bank: '', number: '', due_date: '' })
  const [result, setResult] = useState<any | null>(null)
  const [clientId] = useState(newId)
  const value = Number(amount.replace(',', '.')) || 0
  const tillClosed = method === 'cash' && !s.register?.open_session
  const paper = method === 'cheque' || method === 'effet'   // a cheque or an effet: its number, bank and due date
  if (result) return <PaidModal r={result} onDone={onDone} />
  return (
    <Modal title={t('customers.collect')} sub={`${customer.name} · ${t('customers.owes')} ${money(customer.balance)}`} onClose={onClose} help={<HelpButton id="customers.pay" />}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} icon={<Banknote className="h-4 w-4" />} disabled={value <= 0 || tillClosed || (paper && (!cheque.number.trim() || !cheque.due_date))}
          onClick={() => run(async () => setResult(await rpc('record_customer_payment', { p_org: s.org, p_payment: {
            client_uuid: clientId, customer_id: customer.id, amount: value, method, register_id: s.register?.id, cheque: paper ? cheque : undefined } })))}>
          {t('customers.collect_confirm')}
        </Button>
      </>}>
      <div className="space-y-4">
        <Field label={t('common.amount')} hint={t('customers.oldest_first')}>
          <input className="input num text-[22px] font-extrabold" dir="ltr" inputMode="decimal" autoFocus value={amount} onFocus={(e) => e.target.select()} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Seg value={method} onChange={setMethod} options={(['cash', 'cheque', 'effet', 'transfer', 'card'] as Method[]).map((m) => ({ value: m, label: t(`acct.method_${m}`) }))} />
        {paper && (
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('cheque.bank')}><input className="input" value={cheque.bank} onChange={(e) => setCheque({ ...cheque, bank: e.target.value })} /></Field>
            <Field label={method === 'effet' ? t('acct.effet_number') : t('cheque.number')}><input className="input" dir="ltr" value={cheque.number} onChange={(e) => setCheque({ ...cheque, number: e.target.value })} /></Field>
            <Field label={t('cheque.due')}><input className="input" type="date" dir="ltr" value={cheque.due_date} onChange={(e) => setCheque({ ...cheque, due_date: e.target.value })} /></Field>
          </div>
        )}
        {tillClosed && <Note tone="warn">{t('customers.till_closed')}</Note>}
        {!s.register?.open_session && !tillClosed && <Note tone="brand">{t('acct.no_till_needed')}</Note>}
        {value > customer.balance && <Note tone="bad">{t('err.payment_exceeds_balance')}</Note>}
      </div>
    </Modal>
  )
}

function AdjustModal({ customer, onClose, onDone }: { customer: any; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [dir, setDir] = useState<'less' | 'more'>('less')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const value = Number(amount.replace(',', '.')) || 0
  return (
    <Modal title={t('customers.adjust')} sub={t('customers.adjust_sub')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={value <= 0 || note.trim().length < 3} onClick={() => run(async () => {
          await rpc('adjust_customer_balance', { p_org: s.org, p_customer: customer.id, p_amount: dir === 'less' ? -value : value, p_note: note })
          onDone()
        }, t('common.saved'))}>{t('common.save')}</Button>
      </>}>
      <div className="space-y-3">
        <Seg value={dir} onChange={setDir} options={[{ value: 'less', label: t('customers.adjust_less') }, { value: 'more', label: t('customers.adjust_more') }]} />
        <Field label={t('common.amount')}><input className="input num text-[20px] font-bold" dir="ltr" inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label={t('common.reason')} hint={t('customers.adjust_hint')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

// ───────── New customer / edit ─────────
function CustomerForm({ customer, onClose, onSaved }: { customer: any; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const isNew = !customer.id
  const manager = s.can('customers.manage')
  const [f, setF] = useState({
    name: customer.name ?? '', phone: customer.phone ?? '', city: customer.city ?? '', note: customer.note ?? '',
    price_level: (customer.price_level ?? 'detail') as Level, credit_limit: String(customer.credit_limit ?? 0), opening_balance: '',
    lang: (customer.lang ?? '') as '' | 'fr' | 'ar',
  })
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value })
  return (
    <Modal title={isNew ? t('customers.new') : t('customers.edit')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={f.name.trim().length < 2} onClick={() => run(async () => {
          await rpc('upsert_customer', { p_org: s.org, p_customer: {
            id: customer.id, name: f.name, phone: f.phone, city: f.city, note: f.note, address: customer.address, ice: customer.ice, lang: f.lang,
            ...(manager ? { price_level: f.price_level, credit_limit: Number(f.credit_limit) || 0, ...(isNew && Number(f.opening_balance) > 0 ? { opening_balance: Number(f.opening_balance) } : {}) } : {}),
          } })
          onSaved()
        }, t('common.saved'))}>{t('common.save')}</Button>
      </>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('customers.name')} className="sm:col-span-2"><input className="input" autoFocus value={f.name} onChange={set('name')} /></Field>
        <Field label={t('common.phone')}><input className="input" dir="ltr" inputMode="tel" value={f.phone} onChange={set('phone')} /></Field>
        <Field label={t('common.city')}><input className="input" value={f.city} onChange={set('city')} /></Field>
        <Field label={t('acct.customer_lang')} className="sm:col-span-2">
          <Seg value={f.lang} onChange={(v) => setF({ ...f, lang: v })} options={[{ value: '' as const, label: t('acct.lang_shop') }, { value: 'fr' as const, label: t('acct.lang_fr') }, { value: 'ar' as const, label: t('acct.lang_ar') }]} />
        </Field>
        {manager ? <>
          <Field label={t('customers.level')} hint={t('customers.level_hint')} className="sm:col-span-2">
            <Seg value={f.price_level} onChange={(v) => setF({ ...f, price_level: v })} options={(['detail', 'demi_gros', 'gros'] as Level[]).map((l) => ({ value: l, label: t(`level.${l}`) }))} />
          </Field>
          <Field label={t('customers.limit')} hint={t('customers.limit_hint')}><input className="input num" dir="ltr" inputMode="decimal" value={f.credit_limit} onChange={set('credit_limit')} /></Field>
          {isNew && <Field label={t('customers.opening')} hint={t('customers.opening_hint')}><input className="input num" dir="ltr" inputMode="decimal" placeholder="0" value={f.opening_balance} onChange={set('opening_balance')} /></Field>}
        </> : <div className="sm:col-span-2"><Note tone="brand">{t('customers.cashier_note')}</Note></div>}
        <Field label={t('common.note')} className="sm:col-span-2"><input className="input" value={f.note} onChange={set('note')} /></Field>
      </div>
    </Modal>
  )
}
