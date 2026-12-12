// Small pieces shared by the tabs of the buying screen.
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { Badge, Field, cx } from '../../ui/kit'

/** A number typed by a person ("12,5" or "12.5"); null when empty or not a number. */
export const num = (v: string | number | null | undefined): number | null => {
  const s = String(v ?? '').trim().replace(/\s/g, '').replace(',', '.')
  if (s === '') return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

/** A date as YYYY-MM-DD on this device's clock (the shop's own computer). */
export const isoDay = (d: Date = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** A YYYY-MM-DD date some days later. */
export const addDays = (day: string, n: number) => {
  const [y, m, d] = day.split('-').map(Number)
  return isoDay(new Date(y, m - 1, d + n))
}

/** Rounds money to the centime, as the database does. */
export const cents = (n: number) => Math.round(n * 100) / 100

export type PurchaseState = 'paid' | 'partial' | 'unpaid' | 'overdue'
const STATE_TONE: Record<PurchaseState, 'ok' | 'warn' | 'neutral' | 'bad'> = { paid: 'ok', partial: 'warn', unpaid: 'neutral', overdue: 'bad' }

export function StateBadge({ state }: { state: PurchaseState }) {
  const { t } = useI18n()
  return <Badge tone={STATE_TONE[state] ?? 'neutral'}>{t(`purchases.state_${state}`)}</Badge>
}

/** When a due date falls, said in days from today. */
export function DueText({ days }: { days: number }) {
  const { t } = useI18n()
  return (
    <span className={cx('text-[12.5px] font-semibold', days < 0 ? 'text-bad' : days === 0 ? 'text-warn' : 'text-body')}>
      {days < 0 ? t('purchases.late_days', { n: -days }) : days === 0 ? t('purchases.due_today') : t('purchases.due_in_days', { n: days })}
    </span>
  )
}

/** Days from one YYYY-MM-DD to another. */
export const daysBetween = (from: string, to: string) => {
  const a = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10))
  const b = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10))
  return Math.round((b - a) / 86400000)
}

export type PayMethod = 'cash_till' | 'cash' | 'transfer' | 'cheque' | 'effet'
export const PAY_METHODS: PayMethod[] = ['cash_till', 'cash', 'transfer', 'cheque', 'effet']
export interface ChequeInput { number: string; bank: string; due_date: string }
export const emptyCheque = (): ChequeInput => ({ number: '', bank: '', due_date: '' })

/** What a payment needs before it can be sent: an open till for till cash, a number and a date for a cheque or an effet. */
export function payMethodReady(method: PayMethod, cheque: ChequeInput, tillOpen: boolean): boolean {
  if (method === 'cash_till') return tillOpen
  if (method === 'cheque' || method === 'effet') return cheque.number.trim() !== '' && cheque.due_date !== ''
  return true
}

/** The way a payment is made, with the cheque or effet's details. */
export function PayMethodFields({ method, onMethod, cheque, onCheque, allowPaper = true }: {
  method: PayMethod; onMethod: (m: PayMethod) => void; cheque: ChequeInput; onCheque: (c: ChequeInput) => void; allowPaper?: boolean
}) {
  const { t } = useI18n()
  const s = useSession()
  const tillOpen = !!s.register?.open_session
  const methods = PAY_METHODS.filter((m) => allowPaper || (m !== 'cheque' && m !== 'effet'))
  return (
    <div className="space-y-3">
      <Field label={t('purchases.pay_how')}>
        <select className="input" value={method} onChange={(e) => onMethod(e.target.value as PayMethod)}>
          {methods.map((m) => <option key={m} value={m} disabled={m === 'cash_till' && !tillOpen}>{t(`purchases.method_${m}`)}</option>)}
        </select>
      </Field>
      {method === 'cash_till' && !tillOpen && <p className="text-[13px] font-semibold text-bad">{t('purchases.till_closed')}</p>}
      {(method === 'cheque' || method === 'effet') && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('cheque.number')}><input className="input" dir="ltr" value={cheque.number} onChange={(e) => onCheque({ ...cheque, number: e.target.value })} /></Field>
          <Field label={t('cheque.bank')}><input className="input" value={cheque.bank} onChange={(e) => onCheque({ ...cheque, bank: e.target.value })} /></Field>
          <Field label={t('cheque.due')}><input className="input" type="date" dir="ltr" value={cheque.due_date} onChange={(e) => onCheque({ ...cheque, due_date: e.target.value })} /></Field>
        </div>
      )}
    </div>
  )
}

/** The payment as the database takes it. */
export const paymentPayload = (method: PayMethod, cheque: ChequeInput, registerId: string | undefined) => ({
  method,
  ...(method === 'cash_till' ? { register_id: registerId } : {}),
  ...(method === 'cheque' || method === 'effet' ? { cheque: { number: cheque.number.trim(), bank: cheque.bank.trim(), due_date: cheque.due_date } } : {}),
})
