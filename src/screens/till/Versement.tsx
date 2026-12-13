// A debt payment ("versement") taken at the till, without leaving it: the customer's balance and ceiling in big
// figures, the amount typed or tapped (the whole balance, round amounts), cash, cheque or card, and Enter. The
// payment is public.record_customer_payment, the very call of Clients & crédit: oldest debt first, the cash into
// this till's day, a receipt with its number, the journal. The ticket in progress is not touched.
import { useRef, useState, type ReactNode } from 'react'
import { Banknote, CreditCard, HandCoins, Landmark, UserRound } from 'lucide-react'
import { newId, rpc } from '../../lib/api'
import { kickDrawer, printPaper, printsDirectly } from '../../lib/devices/print'
import { useDevicePrefs, type DevicePrefs } from '../../lib/devices/prefs'
import type { PaperWords } from '../../lib/devices/ticketPaper'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Button, Field, Modal, Note, cx, useAction } from '../../ui/kit'
import { PrintCopy } from '../charges/shared'
import { ReceiptActions, ReceiptView, receiptRows, useShop, type Shop } from '../customers/Receipt'
import { useKeys } from './keys'
import { amountText } from './PayModal'
import { HelpButton } from '../../ui/Help'

type Method = 'cash' | 'cheque' | 'card'
const METHODS: Method[] = ['cash', 'cheque', 'card']
const ROUND = [50, 100, 200, 500, 1000, 2000, 5000]
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

export function VersementDialog({ customer, registerId, onPickOther, onClose, onPaid }: {
  customer: any; registerId: string; onPickOther: () => void; onClose: () => void; onPaid: (receipt: any) => void
}) {
  const { t, money, lang } = useI18n()
  const s = useSession()
  const root = useRef<HTMLDivElement>(null)
  const { busy, run } = useAction()
  const balance = Number(customer.balance)
  const [amount, setAmount] = useState(() => amountText(balance, lang))
  const [method, setMethod] = useState<Method>('cash')
  const [cheque, setCheque] = useState({ bank: '', number: '', due_date: '' })
  const [clientId] = useState(newId)                // a retry after a lost answer is saved once
  const value = r2(Math.max(Number(amount.replace(',', '.')) || 0, 0))
  const tooMuch = value > balance
  const chequeMissing = method === 'cheque' && (!cheque.number.trim() || !cheque.due_date)
  const blocked = value <= 0 || tooMuch || chequeMissing
  const rounds = ROUND.filter((n) => n < balance).slice(-4)
  const icons: Record<Method, ReactNode> = { cash: <Banknote className="h-4 w-4" />, cheque: <Landmark className="h-4 w-4" />, card: <CreditCard className="h-4 w-4" /> }
  const confirm = () => {
    if (blocked || busy) return
    run(async () => {
      const r = await rpc('record_customer_payment', { p_org: s.org, p_payment: {
        client_uuid: clientId, customer_id: customer.id, amount: value, method, register_id: registerId, cheque: method === 'cheque' ? cheque : undefined } })
      onPaid(r)
    })
  }
  useKeys({ Enter: confirm }, { inside: root })
  return (
    <Modal title={t('tillfast.versement_title')} sub={t('tillfast.versement_sub')} onClose={onClose} help={<HelpButton id="till.versement" />}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button size="lg" busy={busy} disabled={blocked} icon={<HandCoins className="h-4 w-4" />} onClick={confirm}>{t('customers.collect_confirm')}</Button>
      </>}>
      <div ref={root} data-testid="versement" className="space-y-4">
        <div className="rounded-card bg-brand px-4 py-4 text-white">
          <div className="flex items-center gap-2">
            <UserRound className="h-4 w-4 shrink-0 text-white/80" />
            <span data-testid="versement-name" className="min-w-0 flex-1 truncate text-[15px] font-extrabold">{customer.name}</span>
            <button type="button" onClick={onPickOther} className="shrink-0 rounded-btn px-2 py-1 text-[12.5px] font-bold text-white/85 underline decoration-dotted underline-offset-2 hover:text-white">{t('tillfast.change_customer')}</button>
          </div>
          <div className="mt-2 text-[11px] font-bold uppercase tracking-wider text-white/75">{t('customers.owes')}</div>
          <div data-testid="versement-balance" className="num text-[36px] font-extrabold leading-tight tracking-tight">{money(balance)}</div>
          <div className="mt-1 text-[13px] text-white/85">
            <span>{t('customers.limit')} <span className="num font-bold">{money(customer.credit_limit)}</span></span>
            <span className="mx-1.5">·</span>
            <span>{t('customers.available')} <span className="num font-bold">{money(Math.max(Number(customer.credit_limit) - balance, 0))}</span></span>
          </div>
        </div>
        <Field label={t('common.amount')} hint={t('customers.oldest_first')}>
          <input className="input num text-[24px] font-extrabold" dir="ltr" inputMode="decimal" autoFocus aria-label={t('common.amount')} value={amount}
            onFocus={(e) => e.target.select()} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-2" dir="ltr">
          <button type="button" onClick={() => setAmount(amountText(balance, lang))}
            className="rounded-full border border-brand-lav bg-brand-tint px-3.5 py-1.5 text-[14px] font-bold text-brand">{t('tillfast.whole_balance')} · <span className="num">{money(balance, false)}</span></button>
          {rounds.map((n) => (
            <button key={n} type="button" onClick={() => setAmount(String(n))} className="num rounded-full border border-line px-3.5 py-1.5 text-[14px] font-bold text-body hover:border-brand hover:text-brand">{money(n, false)}</button>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={t('pay.title')}>
          {METHODS.map((m) => (
            <button key={m} type="button" role="radio" aria-checked={method === m} onClick={() => setMethod(m)}
              className={cx('flex items-center justify-center gap-1.5 rounded-btn border-2 px-2 py-2.5 text-[14px] font-bold transition', method === m ? 'border-brand bg-brand-tint text-brand' : 'border-line text-body hover:border-brand-lav')}>
              {icons[m]}{t(`acct.method_${m}`)}
            </button>
          ))}
        </div>
        {method === 'cheque' && (
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('cheque.bank')}><input className="input" value={cheque.bank} onChange={(e) => setCheque({ ...cheque, bank: e.target.value })} /></Field>
            <Field label={t('cheque.number')}><input className="input" dir="ltr" value={cheque.number} onChange={(e) => setCheque({ ...cheque, number: e.target.value })} /></Field>
            <Field label={t('cheque.due')}><input className="input" type="date" dir="ltr" value={cheque.due_date} onChange={(e) => setCheque({ ...cheque, due_date: e.target.value })} /></Field>
          </div>
        )}
        <dl className="flex items-end justify-between gap-3 rounded-btn border border-line px-3 py-2.5">
          <dt className="text-[14px] font-bold text-body">{t('tillfast.new_balance')}</dt>
          <dd data-testid="versement-after" className="num text-[22px] font-extrabold text-ink">{money(tooMuch ? balance : r2(balance - value))}</dd>
        </dl>
        {tooMuch && <Note tone="warn">{t('err.payment_exceeds_balance')}</Note>}
        {chequeMissing && value > 0 && <Note tone="warn">{t('pay.cheque_missing')}</Note>}
      </div>
    </Modal>
  )
}

/** The payment is saved: its receipt, to print or send, and the way back to the ticket as it was. */
export function VersementDone({ r, onBack }: { r: any; onBack: () => void }) {
  const { t, money } = useI18n()
  const shop = useShop()
  return (
    <Modal title={t('customers.paid_title', { amount: money(r.amount) })} sub={t('customers.paid_sub', { balance: money(r.balance_after ?? r.balance) })} onClose={onBack}
      footer={<><ReceiptActions r={r} /><Button arrow autoFocus onClick={onBack}>{t('tillfast.back_to_ticket')}</Button></>}>
      <ReceiptPaper r={r} shop={shop} />
    </Modal>
  )
}

function ReceiptPaper({ r, shop }: { r: any; shop: Shop }) {
  const [prefs] = useDevicePrefs()
  return <>
    <ReceiptView r={r} shop={shop} paper={prefs.paper} />
    <PrintCopy><ReceiptView r={r} shop={shop} paper={prefs.paper} /></PrintCopy>
  </>
}

/**
 * After the payment is saved, the devices of this computer: the receipt when tickets print by themselves, and
 * the drawer for cash (in the same job when the receipt prints straight to the printer). A device fault is only
 * a message: the payment is saved.
 */
export function versementDevices(r: any, shop: Shop, words: PaperWords, prefs: DevicePrefs, fault: (e: unknown) => void) {
  const cash = r.method === 'cash'
  const direct = printsDirectly(prefs)
  if (prefs.autoPrint) {
    if (direct) printPaper(receiptRows(r, shop, words), words, prefs, { drawer: cash }).catch(fault)
    else setTimeout(() => printPaper([], words, prefs).catch(fault), 120)        // once the receipt is on screen
  } else if (cash && direct && prefs.drawer) {
    kickDrawer(prefs).catch(fault)
  }
}
