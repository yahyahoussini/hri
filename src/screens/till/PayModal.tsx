// Taking the payment: cash with the amount given and the change, card with the reference of the
// terminal's slip, cheque, transfer, the rest on the customer's account — and several of these on
// one ticket. The plain cash sale stays two keys: the dialog opens with the exact amount, Enter saves.
import { useRef, useState, type ReactNode } from 'react'
import { Banknote, CreditCard, HandCoins, Keyboard, Landmark, Plus, Send, Star, X } from 'lucide-react'
import { useDevicePrefs } from '../../lib/devices/prefs'
import { useI18n } from '../../lib/i18n'
import { Button, Field, Modal, Note, NumPad, cx } from '../../ui/kit'
import { useKeys } from './keys'
import { HelpButton } from '../../ui/Help'

export type Method = 'cash' | 'card' | 'cheque' | 'transfer'
interface Cheque { bank: string; number: string; due_date: string }
export interface Part { method: Method; amount: number; reference?: string; cheque?: Cheque }
const METHODS: Method[] = ['cash', 'card', 'cheque', 'transfer']
/** Cash on one sale from this sum up: the tax code (art. 193-ter CGI) frowns on it between businesses. A warning, never a block. */
export const CASH_LIMIT_SALE = 20_000
const NO_CHEQUE: Cheque = { bank: '', number: '', due_date: '' }
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/** An amount as it is typed in a field: a whole number stays bare (92), anything else gets its two decimals (5,50). */
export const amountText = (n: number, lang: string) => Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', lang === 'en' ? '.' : ',')

/** A key's name beside a button: only on wide screens, which have a keyboard; a phone has none. */
export const Keycap = ({ k }: { k: string }) => <span data-keycap="" className="hidden lg:contents"><kbd aria-hidden className="keycap ms-1.5">{k}</kbd></span>

export function PayModal({ total: fullTotal, customer, busy, refRequired, collect = false, points = null, onClose, onPay }: {
  total: number; customer: any | null; busy: boolean; refRequired: boolean
  /** May take a payment on a debt: the change can then go on the customer's older credit, on the same visit. */
  collect?: boolean
  /** The points the customer's card may spend on this ticket (loyalty): "Utiliser 120 points (12,00 DH)". */
  points?: { points: number; value: number } | null
  onClose: () => void; onPay: (payments: Part[], onDebt?: number, pointsUsed?: number) => void
}) {
  const { t, money, lang } = useI18n()
  const [usePoints, setUsePoints] = useState(false)
  const spent = usePoints && points ? points : null
  const total = spent ? r2(fullTotal - spent.value) : fullTotal
  const root = useRef<HTMLDivElement>(null)
  const [parts, setParts] = useState<Part[]>([])
  const [method, setMethod] = useState<Method>('cash')
  const [received, setReceived] = useState(() => amountText(total, lang))
  const [reference, setReference] = useState('')
  const [cheque, setCheque] = useState<Cheque>(NO_CHEQUE)
  // Part of the change put on the customer's older credit ("Payer aussi une partie de l'ancien crédit"): off when null.
  const [debtText, setDebtText] = useState<string | null>(null)
  // A touch till has no keyboard: the number pad on screen types the amount received. Its first key replaces
  // the amount proposed, as typing over the selected text does.
  const [prefs, putPrefs] = useDevicePrefs()
  const fresh = useRef(true)
  const propose = (text: string) => { fresh.current = true; setReceived(text) }
  const padKey = (k: string) => {
    const dot = lang === 'en' ? '.' : ','
    setReceived((cur) => {
      const base = fresh.current ? '' : cur
      fresh.current = false
      if (k === '⌫') return base.slice(0, -1)
      if (k === '.') return base.includes(',') || base.includes('.') ? base : (base === '' ? '0' : base) + dot
      return (base === '0' ? '' : base) + k
    })
  }

  const left = r2(total - parts.reduce((sum, p) => sum + p.amount, 0))          // what the earlier payments leave to pay
  const got = Math.max(Number(received.replace(',', '.')) || 0, 0)
  const paid = method === 'cash' ? got : Math.min(got, left)
  const change = method === 'cash' ? r2(Math.max(got - left, 0)) : 0
  const credit = r2(Math.max(left - paid, 0))
  // The older credit can take the change, never more than the change nor than what the customer owes.
  const owes = customer ? Number(customer.balance) : 0
  const debtMax = collect && customer && owes > 0 && method === 'cash' && change > 0 && credit === 0 ? r2(Math.min(change, owes)) : 0
  const debtOn = debtMax > 0 && debtText !== null
  const debtTyped = debtOn ? r2(Math.max(Number(debtText!.replace(',', '.')) || 0, 0)) : 0
  const debtBad = debtOn && debtTyped > debtMax
  const onDebt = debtOn && !debtBad ? debtTyped : 0
  const giveBack = r2(change - onDebt)
  const overLimit = customer && credit > 0 && customer.balance + credit > customer.credit_limit
  const chequeMissing = method === 'cheque' && paid > 0 && (!cheque.number || !cheque.due_date)
  const takesRef = method === 'card' || method === 'transfer'
  const refMissing = method === 'card' && paid > 0 && refRequired && reference.trim() === ''
  const blocked = (credit > 0 && !customer) || chequeMissing || refMissing || debtBad
  const cashKept = r2(parts.filter((p) => p.method === 'cash').reduce((sum, p) => sum + p.amount, 0) + (method === 'cash' ? Math.min(got, left) : 0))
  const overCash = cashKept >= CASH_LIMIT_SALE
  const icons: Record<Method, ReactNode> = { cash: <Banknote className="h-4 w-4" />, card: <CreditCard className="h-4 w-4" />, cheque: <Landmark className="h-4 w-4" />, transfer: <Send className="h-4 w-4" /> }
  const notes = [...new Set([left, Math.ceil(left / 10) * 10, Math.ceil(left / 50) * 50, Math.ceil(left / 100) * 100, Math.ceil(left / 200) * 200])].filter((n) => n > 0).slice(0, 5)

  const current = (): Part | null => paid > 0
    ? { method, amount: method === 'cash' ? got : paid, reference: takesRef && reference.trim() ? reference.trim() : undefined, cheque: method === 'cheque' ? cheque : undefined }
    : null
  const pick = (m: Method) => { setMethod(m); if (m !== 'cash' && got > left) propose(amountText(left, lang)) }
  const canSplit = paid > 0 && paid < left && !chequeMissing && !refMissing
  // Keep this payment and ask for the next one, for what is left.
  const split = () => {
    const part = current()
    if (!part || !canSplit) return
    setParts([...parts, { ...part, amount: paid }])
    propose(amountText(r2(left - paid), lang))
    setReference('')
    setCheque(NO_CHEQUE)
    setMethod('cash')
  }
  const dropPart = (i: number) => {
    const next = parts.filter((_, n) => n !== i)
    setParts(next)
    propose(amountText(r2(total - next.reduce((sum, p) => sum + p.amount, 0)), lang))
  }
  const confirm = () => {
    if (blocked || busy) return
    const last = current()
    // What goes on the old credit is not handed back: the ticket keeps the rest of the cash, the change is smaller.
    if (last && onDebt > 0) last.amount = r2(last.amount - onDebt)
    onPay([...parts, ...(last ? [last] : [])], onDebt > 0 ? onDebt : undefined, spent ? spent.points : undefined)
  }

  useKeys({ Enter: confirm, F1: () => pick('cash'), F2: () => pick('card'), F3: () => pick('cheque'), F4: () => pick('transfer') }, { inside: root })

  return (
    <Modal wide={prefs.payPad} title={t('pay.title')} sub={customer ? customer.name : t('till.walk_in')} onClose={onClose} help={<HelpButton id="till.pay" />}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button size="lg" arrow busy={busy} disabled={blocked} onClick={confirm}>
          {credit > 0 && paid === 0 && parts.length === 0 ? t('pay.confirm_credit') : t('pay.confirm')}
        </Button>
      </>}>
      <div ref={root} className={cx(prefs.payPad && 'sm:grid sm:grid-cols-[minmax(0,1fr)_230px] sm:items-start sm:gap-5')}>
      <div className="space-y-4">
        <div className="rounded-card bg-brand px-4 py-4 text-white">
          <div className="text-[11px] font-bold uppercase tracking-wider text-white/75">{t('pay.to_pay')}</div>
          <div className="num text-[34px] font-extrabold leading-tight tracking-tight">{money(total)}</div>
          {spent && <div data-testid="pay-points-off" className="num text-[12.5px] font-bold text-white/80">{money(fullTotal)} − {money(spent.value)}</div>}
        </div>
        {points && parts.length === 0 && (
          // The points of the card pay part of the ticket; the rest is paid as usual. Only before a first payment is kept.
          <button type="button" data-testid="pay-points" aria-pressed={usePoints}
            onClick={() => { const on = !usePoints; setUsePoints(on); propose(amountText(on ? r2(fullTotal - points.value) : fullTotal, lang)) }}
            className={cx('flex w-full items-center gap-2 rounded-btn border px-3 py-2.5 text-start text-[14px] font-bold text-brand', usePoints ? 'border-brand bg-brand-tint/40' : 'border-dashed border-brand-lav')}>
            <Star className="h-4 w-4 shrink-0" aria-hidden /><span className="min-w-0 flex-1">{t('promo.pay_use_points', { n: points.points, value: money(points.value) })}</span>
            <span className={cx('h-5 w-5 shrink-0 rounded-[6px] border-2 text-center text-[12px] leading-4', usePoints ? 'border-brand bg-brand text-white' : 'border-brand-lav')}>{usePoints ? '✓' : ''}</span>
          </button>
        )}
        {parts.length > 0 && (
          <ul className="space-y-1.5">
            {parts.map((p, i) => (
              <li key={i} className="flex items-center gap-2 rounded-btn border border-line px-3 py-2 text-[13.5px]">
                <span className="text-brand">{icons[p.method]}</span>
                <span className="flex-1 font-bold text-ink">{t(`method.${p.method}`)}{p.reference ? ` · ${p.reference}` : ''}{p.cheque ? ` · n° ${p.cheque.number}` : ''}</span>
                <span className="num font-bold text-ink">{money(p.amount)}</span>
                <button type="button" onClick={() => dropPart(i)} className="rounded-btn p-1 text-mute hover:bg-bad-tint hover:text-bad" aria-label={t('common.remove')}><X className="h-4 w-4" /></button>
              </li>
            ))}
            <li className="flex justify-between px-1 text-[13.5px] font-bold text-ink"><span>{t('pay.left')}</span><span className="num">{money(left)}</span></li>
          </ul>
        )}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {METHODS.map((m, i) => (
            <button key={m} type="button" onClick={() => pick(m)} aria-pressed={method === m}
              className={cx('flex items-center justify-center gap-1.5 rounded-btn border-2 px-2 py-2.5 text-[13.5px] font-bold transition', method === m ? 'border-brand bg-brand-tint text-brand' : 'border-line text-body hover:border-brand-lav')}>
              {icons[m]}{t(`method.${m}`)}<Keycap k={`F${i + 1}`} />
            </button>
          ))}
        </div>
        <Field label={t('pay.received')}>
          <input className="input num text-[22px] font-extrabold" dir="ltr" inputMode="decimal" autoFocus value={received} onFocus={(e) => e.target.select()} onChange={(e) => { fresh.current = false; setReceived(e.target.value) }} />
        </Field>
        <div className="flex flex-wrap gap-2" dir="ltr">
          {method === 'cash' && notes.map((n) => (
            <button key={n} type="button" onClick={() => propose(amountText(n, lang))} className="num rounded-full border border-line px-3.5 py-1.5 text-[14px] font-bold text-body hover:border-brand hover:text-brand">{money(n, false)}</button>
          ))}
          {customer && <button type="button" onClick={() => propose('0')} className="rounded-full border border-brand-lav bg-brand-tint px-3 py-1.5 text-[13px] font-bold text-brand"><HandCoins className="me-1 inline h-3.5 w-3.5" />{t('pay.all_credit')}</button>}
          <button type="button" data-testid="pay-pad-toggle" aria-pressed={prefs.payPad} aria-label={t('ux.pad')} title={t('ux.pad')} onClick={() => putPrefs({ payPad: !prefs.payPad })}
            className={cx('ms-auto hidden rounded-btn border p-1.5 sm:block', prefs.payPad ? 'border-brand bg-brand-tint text-brand' : 'border-line text-mute hover:border-brand hover:text-brand')}>
            <Keyboard className="h-4 w-4" />
          </button>
        </div>
        {takesRef && (
          <Field label={t(method === 'card' ? 'pay.reference_card' : 'pay.reference_transfer')} hint={method === 'card' ? t('pay.card_hint') : undefined}>
            <input className="input num" dir="ltr" maxLength={40} value={reference} onChange={(e) => setReference(e.target.value)} />
          </Field>
        )}
        {method === 'cheque' && (
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('cheque.bank')}><input className="input" value={cheque.bank} onChange={(e) => setCheque({ ...cheque, bank: e.target.value })} /></Field>
            <Field label={t('cheque.number')}><input className="input" dir="ltr" value={cheque.number} onChange={(e) => setCheque({ ...cheque, number: e.target.value })} /></Field>
            <Field label={t('cheque.due')}><input className="input" type="date" dir="ltr" value={cheque.due_date} onChange={(e) => setCheque({ ...cheque, due_date: e.target.value })} /></Field>
          </div>
        )}
        <dl className="space-y-1.5 rounded-btn border border-line p-3 text-[14px]">
          {/* The change, in figures a caissier reads at a glance while counting the notes. */}
          {giveBack > 0 && <div data-testid="pay-change" className="-m-1.5 flex items-end justify-between gap-3 rounded-[8px] bg-ok-tint px-3 py-2.5 font-extrabold text-ok"><dt className="text-[13px] uppercase tracking-wider">{t('ticket.change')}</dt><dd className="num text-[30px] leading-none tracking-tight">{money(giveBack)}</dd></div>}
          {onDebt > 0 && <div data-testid="pay-on-debt" className="flex justify-between font-bold text-brand"><dt>{t('tillfast.on_old_credit')}</dt><dd className="num">{money(onDebt)}</dd></div>}
          {credit > 0 && <div className="flex justify-between font-bold text-ink"><dt>{t('ticket.on_credit')}</dt><dd className="num">{money(credit)}</dd></div>}
          {credit > 0 && customer && <div className="flex justify-between text-body"><dt>{t('pay.balance_after')}</dt><dd className="num">{money(customer.balance + credit)} / {money(customer.credit_limit)}</dd></div>}
          {change === 0 && credit === 0 && <div className="flex justify-between font-bold text-ok"><dt>{t('pay.exact')}</dt><dd>✓</dd></div>}
        </dl>
        {debtMax > 0 && (
          // Only with change to give back to a customer who owes: one visit, one paper, no second window.
          <div data-testid="pay-old-credit" className={cx('rounded-btn border px-3 py-2.5', debtOn ? 'border-brand bg-brand-tint/40' : 'border-dashed border-brand-lav')}>
            <button type="button" aria-pressed={debtOn} onClick={() => setDebtText(debtOn ? null : amountText(debtMax, lang))}
              className="flex w-full items-center gap-2 text-start text-[14px] font-bold text-brand">
              <HandCoins className="h-4 w-4 shrink-0" /><span className="min-w-0 flex-1">{t('tillfast.also_debt')}</span>
              <span className={cx('h-5 w-5 shrink-0 rounded-[6px] border-2 text-center text-[12px] leading-4', debtOn ? 'border-brand bg-brand text-white' : 'border-brand-lav')}>{debtOn ? '✓' : ''}</span>
            </button>
            {debtOn && (
              <div className="mt-2 space-y-2">
                <div className="flex flex-wrap items-center gap-2" dir="ltr">
                  <input className="input num h-10 w-32 text-[18px] font-extrabold" inputMode="decimal" aria-label={t('tillfast.on_old_credit')} value={debtText ?? ''}
                    onFocus={(e) => e.target.select()} onChange={(e) => setDebtText(e.target.value)} />
                  <button type="button" onClick={() => setDebtText(amountText(debtMax, lang))} className="rounded-full border border-brand-lav bg-white px-3 py-1.5 text-[13px] font-bold text-brand">{t('tillfast.all_change')}</button>
                </div>
                <div className="text-[12.5px] text-body">{t('tillfast.also_debt_sub', { amount: money(debtMax) })}</div>
                {onDebt > 0 && <div data-testid="pay-debt-move" className="text-[13px] font-bold text-ink">{t('tillfast.balance_move', { before: money(owes), after: money(r2(owes - onDebt)) })}</div>}
                {debtBad && <Note tone="warn">{t('tillfast.also_debt_sub', { amount: money(debtMax) })}</Note>}
              </div>
            )}
          </div>
        )}
        {canSplit && (
          <Button variant="soft" className="w-full" icon={<Plus className="h-4 w-4" />} onClick={split}>{t('pay.add_part', { amount: money(r2(left - paid)) })}</Button>
        )}
        {credit > 0 && !customer && !canSplit && <Note tone="bad">{t('pay.need_customer')}</Note>}
        {credit > 0 && !customer && canSplit && <Note tone="warn">{t('pay.need_customer')}</Note>}
        {overLimit && <Note tone="warn">{t('pay.over_limit')}</Note>}
        {overCash && <Note tone="warn"><span data-testid="cash-limit">{t('till.cash_limit', { limit: money(CASH_LIMIT_SALE) })}</span></Note>}
        {chequeMissing && <Note tone="warn">{t('pay.cheque_missing')}</Note>}
        {refMissing && <Note tone="warn">{t('pay.reference_missing')}</Note>}
      </div>
      {prefs.payPad && (
        <div data-testid="pay-pad" className="mt-4 hidden sm:mt-0 sm:block">
          <NumPad dot onKey={padKey} />
        </div>
      )}
      </div>
    </Modal>
  )
}
