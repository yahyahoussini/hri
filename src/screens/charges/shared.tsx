// Pieces shared by the charges and the staff screens: the fixed lists, the month's
// name, and "paid how" (cash from the open till, cash from outside, bank, cheque).
import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import type { Lang } from '../../lib/types'
import { cx } from '../../ui/kit'

export const CATEGORIES = ['rent', 'utilities', 'internet', 'phone', 'transport', 'salary', 'tax', 'insurance', 'maintenance', 'supplies', 'bank', 'other'] as const
export const PERIODS = ['monthly', 'bimonthly', 'quarterly', 'yearly'] as const
export type Method = 'cash_till' | 'cash' | 'bank' | 'cheque'

/** What was typed as an amount, with a comma or a dot. */
export const amountOf = (text: string) => Number(text.trim().replace(/\s/g, '').replace(',', '.')) || 0

const LOCALE: Record<Lang, string> = { fr: 'fr-MA', ar: 'ar-MA', en: 'en-GB' }
/** "décembre 2026" for 2026-12-01. */
export function monthName(lang: Lang, iso: string): string {
  const [y, m] = iso.split('-').map(Number)
  return new Intl.DateTimeFormat(LOCALE[lang], { month: 'long', year: 'numeric', numberingSystem: 'latn', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)))
}
/** The first day of the month n months away from the month of iso. */
export function shiftMonth(iso: string, n: number): string {
  const [y, m] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10)
}
export const localToday = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** A row of choices where one is picked; wraps on a phone. */
export function Chips<V extends string>({ value, onChange, options }: { value: V; onChange: (v: V) => void; options: Array<{ value: V; label: string }> }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}
          className={cx('rounded-full border px-3 py-1.5 text-[13px] font-bold transition', o.value === value ? 'border-brand bg-brand text-white' : 'border-line bg-white text-body hover:border-brand')}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** How the money leaves: the choice, and what to send with the payment. */
export function usePayHow(preferTill = false) {
  const s = useSession()
  const session = s.register?.open_session ?? null
  const [method, setMethod] = useState<Method>(preferTill && session ? 'cash_till' : 'cash')
  const fromTill = method === 'cash_till' && !!session
  return { method, setMethod, session, fromTill, sent: { method, ...(fromTill ? { session_id: session!.id } : {}) } }
}

export function PayHow({ how }: { how: ReturnType<typeof usePayHow> }) {
  const { t } = useI18n()
  const methods: Method[] = how.session ? ['cash_till', 'cash', 'bank', 'cheque'] : ['cash', 'bank', 'cheque']
  return (
    <div>
      <span className="mb-1 block text-[12.5px] font-bold text-ink">{t('charges.paid_how')}</span>
      <Chips value={how.method} onChange={how.setMethod} options={methods.map((m) => ({ value: m, label: t(`charges.method_${m}`) }))} />
      <span className="mt-1 block text-[12px] text-mute">{how.fromTill ? t('cash.from_till') : how.session ? t('charges.not_from_till') : t('charges.no_till_open')}</span>
    </div>
  )
}

/**
 * What a window shows, copied straight under <body> for paper: a Modal does not print (it is no-print),
 * so the sheet is drawn a second time here, hidden on screen and shown only by the printer.
 */
export function PrintCopy({ sheet = false, children }: { sheet?: boolean; children: ReactNode }) {
  return createPortal(
    <div className={cx('hidden print:block', sheet ? 'print-sheet' : 'print-area hri-print-copy')} aria-hidden>
      {!sheet && <style>{'@media print { .hri-print-copy .print-area { position: static !important; width: auto !important; padding: 0 !important; } }'}</style>}
      {children}
    </div>, document.body)
}

/**
 * The body of a money or staff form: Enter in one of its fields confirms it, as the form's main button
 * would, when the form is ready (`onEnter` is null while it is not). Enter in a note area or on a button
 * keeps its own meaning.
 */
export function EnterForm({ onEnter, className, children }: { onEnter: (() => unknown) | null; className?: string; children: ReactNode }) {
  return (
    <form className={className} noValidate
      onSubmit={(e) => { e.preventDefault(); onEnter?.() }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || e.defaultPrevented || e.nativeEvent.isComposing) return
        const el = e.target as HTMLElement
        if (!(el instanceof HTMLInputElement) || ['checkbox', 'radio', 'file', 'button', 'submit'].includes(el.type)) return
        e.preventDefault()
        onEnter?.()
      }}>
      {children}
    </form>
  )
}
