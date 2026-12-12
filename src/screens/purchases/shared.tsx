// Small pieces shared by the tabs of the buying screen.
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import { TriangleAlert } from 'lucide-react'
import { rpc } from '../../lib/api'
import { Badge, Field, cx, useLoad } from '../../ui/kit'
import type { Lang } from '../../lib/types'

/**
 * A number put back into an edit box, written as the rest of the program writes it there: the language's decimal
 * sign ("10,40" in French and Arabic, "10.40" in English), with `dec` decimals when given. num() reads both back.
 */
export const inBox = (n: number, lang: Lang, dec?: number): string => {
  const s = dec === undefined ? String(n) : n.toFixed(dec)
  return lang === 'en' ? s : s.replace('.', ',')
}
/** A percentage shown in a sentence: one decimal at most, with the language's decimal sign ("25,4"). */
export const pctText = (n: number, lang: Lang): string => inBox(Math.round(n * 10) / 10, lang)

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

/** Rounds money to the centime, as the database does (half away from zero, without the float's 1.005 trap). */
export const cents = (n: number) => Math.sign(n) * Math.round(Number((Math.abs(n) * 100).toPrecision(15))) / 100
/** Rounds a unit cost to four decimals, as the database keeps it. */
export const cost4 = (n: number) => Math.sign(n) * Math.round(Number((Math.abs(n) * 10000).toPrecision(15))) / 10000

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

// ── The supplier's paper: line discounts, free goods, the invoice's discount, VAT by rate ──

export interface PaperLine { qty: number; cost: number; disc: number; free: number; rate: number; units: number }
export interface PaperTotals {
  discount: number
  ht: number
  vat: number
  ttc: number
  vatLines: Array<{ rate: number; base: number; vat: number; ttc: number }>
  /** Each line's share of the total with tax, and what one base unit really cost (free units included). */
  lines: Array<{ total: number; unitCost: number }>
}

/**
 * The totals exactly as the database works them out in receive_purchase: each line after its own discount,
 * the invoice's discount shared over the lines (the last centimes on the biggest one), then the VAT by rate
 * (prices before tax) or the part of VAT inside the prices (prices with tax).
 */
export function paperTotals(lines: PaperLine[], pricesHt: boolean, discount: { pct: number } | { amount: number }): PaperTotals {
  const net = lines.map((l) => { const g = cents(l.qty * l.cost); return g - cents(g * l.disc / 100) })
  const sum = cents(net.reduce((n, x) => n + x, 0))
  const R = 'amount' in discount ? cents(discount.amount) : cents(sum * discount.pct / 100)
  let big = 0
  net.forEach((x, i) => { if (x > net[big]) big = i })
  const share = net.map((x) => (sum > 0 ? cents(R * x / sum) : 0))
  share[big] = cents(share[big] + R - share.reduce((n, x) => n + x, 0))
  const net2 = net.map((x, i) => cents(x - share[i]))
  const vat = net2.map(() => 0)
  const vatLines: PaperTotals['vatLines'] = []
  for (const rate of [...new Set(lines.map((l) => l.rate))].sort((a, b) => a - b)) {
    const idx = lines.map((l, i) => (l.rate === rate ? i : -1)).filter((i) => i >= 0)
    const base = cents(idx.reduce((n, i) => n + net2[i], 0))
    let gbig = idx[0]
    for (const i of idx) if (net2[i] > net2[gbig]) gbig = i
    if (pricesHt) {
      for (const i of idx) vat[i] = cents(net2[i] * rate / 100)
      const g = cents(base * rate / 100)
      vat[gbig] = cents(vat[gbig] + g - idx.reduce((n, i) => n + vat[i], 0))
      vatLines.push({ rate, base, vat: g, ttc: cents(base + g) })
    } else {
      const g = cents(base - cents(base * 100 / (100 + rate)))
      vatLines.push({ rate, base: cents(base - g), vat: g, ttc: base })
    }
  }
  const out = lines.map((l, i) => {
    const total = cents(net2[i] + vat[i])
    const plain = !pricesHt && l.free === 0 && l.disc === 0 && R === 0
    const units = (l.qty + l.free) * l.units
    return { total, unitCost: plain ? cost4(l.cost / l.units) : units > 0 ? cost4(total / units) : 0 }
  })
  return {
    discount: R, lines: out,
    ht: cents(vatLines.reduce((n, v) => n + v.base, 0)),
    vat: cents(vatLines.reduce((n, v) => n + v.vat, 0)),
    ttc: cents(out.reduce((n, l) => n + l.total, 0)),
    vatLines,
  }
}

// ── Prices that follow costs ──

export type PriceLevel = 'detail' | 'demi_gros' | 'gros'
export const PRICE_LEVELS: PriceLevel[] = ['detail', 'demi_gros', 'gros']
/** The smallest margin, in % over the cost, under which the receiving form offers new prices. Kept on this computer. */
export const MARGIN_KEY = 'hri.buy.margin'
export const DEFAULT_MARGIN = 10

/** A selling price rounded up to the next 10 centimes. */
export const priceUp = (n: number) => Math.ceil(Number((n * 10).toPrecision(12)) - 1e-9) / 10

/**
 * For each of the product's prices that a new cost leaves at a loss or under the margin: the price now and a new price
 * that keeps the margin it had over the old cost (or the chosen margin, when there was no cost).
 */
export function priceAdvice(prices: Record<PriceLevel, number | null>, oldCost: number, newCost: number, minMargin: number) {
  const out: Array<{ level: PriceLevel; now: number; suggested: number }> = []
  if (!(newCost > 0)) return out
  for (const level of PRICE_LEVELS) {
    const now = prices[level]
    if (now === null || !(now > 0)) continue
    if (now >= newCost && ((now - newCost) / newCost) * 100 >= minMargin) continue
    const ratio = oldCost > 0 && now > oldCost ? now / oldCost : 1 + minMargin / 100
    out.push({ level, now, suggested: priceUp(newCost * ratio) })
  }
  return out
}

// ── Cash paid to one supplier ──

/**
 * Tax code (art. 193 and 106, CGI): cash paid to one supplier above 5,000 DH a day (50,000 DH a month) is not
 * accepted as a cost, and the VAT on it cannot be taken back. The program warns; it never blocks.
 */
export const CASH_LIMIT_DAY = 5000
export const CASH_LIMIT_MONTH = 50000

/** A warning, before saving, when this cash payment takes what one supplier got in cash past the tax code's limits. */
export function CashLimitNote({ supplierId, amount, method }: { supplierId: string | null; amount: number; method: PayMethod }) {
  const { t, money } = useI18n()
  const s = useSession()
  const isCash = method === 'cash' || method === 'cash_till'
  const paid = useLoad(() => (supplierId && isCash && amount > 0
    ? rpc('supplier_cash_paid', { p_org: s.org, p_supplier: supplierId })
    : Promise.resolve(null)), [supplierId, isCash, amount > 0])
  if (!supplierId || !isCash || !(amount > 0) || !paid.data) return null
  const day = cents(Number(paid.data.day) + amount)
  const month = cents(Number(paid.data.month) + amount)
  if (day <= CASH_LIMIT_DAY && month <= CASH_LIMIT_MONTH) return null
  return (
    <div className="flex items-start gap-2 rounded-btn border border-warn/40 bg-warn-tint px-3 py-2 text-[13px] font-semibold text-warn" data-cash-limit>
      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{day > CASH_LIMIT_DAY
        ? t('purchases.cash_limit_day', { amount: money(day), limit: money(CASH_LIMIT_DAY) })
        : t('purchases.cash_limit_month', { amount: money(month), limit: money(CASH_LIMIT_MONTH) })}</span>
    </div>
  )
}

/** What is owed to suppliers, in parts that add up: invoices + old notebook − credit and advances = the reports' total. */
export function OwedLine({ d }: { d: any }) {
  const { t, money } = useI18n()
  if (!d?.invoices) return null
  const open = Number(d.opening?.amount ?? 0)
  const adv = Number(d.advance ?? 0)
  const part = (label: string, value: string, sign?: string, strong?: boolean) => (
    <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
      {sign && <span className="font-extrabold text-mute" aria-hidden>{sign}</span>}
      <span className={strong ? 'font-extrabold text-ink' : 'text-body'}>{label}</span>
      <b className="num text-ink">{value}</b>
    </span>
  )
  return (
    <div role="group" aria-label={t('buy3.owed_parts')} data-owed-line
      className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-card border border-line bg-white px-4 py-3 text-[13.5px] shadow-card">
      {part(t('buy3.invoices_left'), money(d.invoices.amount))}
      {open > 0 && part(t('buy3.old_book'), money(open), '+')}
      {adv > 0 && part(t('buy3.advances_held'), money(adv), '−')}
      {part(t('purchases.owed_total'), money(d.total), '=', true)}
    </div>
  )
}
