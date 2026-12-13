// Counting the drawer at closing, note by note: one line for each Moroccan note and coin, with big − and +
// keys and a box to type how many, the total adding up as the caissier counts. Amounts are worked out in
// centimes, so 9 coins of 5 centimes make 0,45 DH and never 0,4499…; the database works the total out again.
// Notes and coins in use (Bank Al-Maghrib): notes of 200, 100, 50 and 20 DH; coins of 10, 5, 2 and 1 DH,
// ½ DH, 20, 10 and 5 centimes. The 20 DH coin and the 20 DH note count on the same line.
import { Minus, Plus } from 'lucide-react'
import { useI18n } from '../../lib/i18n'
import { cx } from '../../ui/kit'

export interface Coin { value: number; kind: 'note' | 'coin' | 'both' }
export const COINS: Coin[] = [
  { value: 200, kind: 'note' }, { value: 100, kind: 'note' }, { value: 50, kind: 'note' }, { value: 20, kind: 'both' },
  { value: 10, kind: 'coin' }, { value: 5, kind: 'coin' }, { value: 2, kind: 'coin' }, { value: 1, kind: 'coin' },
  { value: 0.5, kind: 'coin' }, { value: 0.2, kind: 'coin' }, { value: 0.1, kind: 'coin' }, { value: 0.05, kind: 'coin' },
]

/** How many of each, as typed: the value's text ("0.5") → the count's text ("12", or "" when untouched). */
export type Counts = Record<string, string>
const cents = (v: number) => Math.round(v * 100)
export const countOf = (counts: Counts, v: number) => { const n = Number(counts[String(v)] ?? ''); return Number.isInteger(n) && n > 0 ? n : 0 }
/** The total counted, to the centime. */
export const countTotal = (counts: Counts) => COINS.reduce((sum, c) => sum + cents(c.value) * countOf(counts, c.value), 0) / 100
/** The lines as the database takes them. */
export const countLines = (counts: Counts) => COINS.filter((c) => countOf(counts, c.value) > 0).map((c) => ({ value: c.value, count: countOf(counts, c.value) }))

/** A note's or a coin's name: "200 DH", "0,50 DH" ("200 درهم" in Arabic). */
export function useCoinName() {
  const { lang } = useI18n()
  const unit = lang === 'ar' ? 'درهم' : 'DH'
  return (v: number) => `${Number.isInteger(v) ? String(v) : v.toFixed(2).replace('.', lang === 'en' ? '.' : ',')} ${unit}`
}

export function CountGrid({ counts, onChange }: { counts: Counts; onChange: (next: Counts) => void }) {
  const { t, money } = useI18n()
  const name = useCoinName()
  const set = (v: number, text: string) => onChange({ ...counts, [String(v)]: text })
  const step = (v: number, by: number) => set(v, String(Math.max(0, countOf(counts, v) + by)))
  const group = (title: string, list: Coin[]) => (
    <div>
      <div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-mute">{title}</div>
      <ul className="divide-y divide-line rounded-btn border border-line">
        {list.map((c) => {
          const n = countOf(counts, c.value)
          return (
            <li key={c.value} data-coin={c.value} className="flex items-center gap-2 px-2 py-1.5 sm:px-3">
              <span className="min-w-0 flex-1">
                <span className="num block text-[16px] font-extrabold leading-tight text-ink" dir="ltr">{name(c.value)}</span>
                {c.kind === 'both' && <span className="block text-[11.5px] text-body">{t('tillfast.note_or_coin')}</span>}
              </span>
              {/* The keys keep their places in Arabic too: − on the left, + on the right, as on the ticket's lines. */}
              <span dir="ltr" data-stepper="" className="flex shrink-0 items-center gap-1.5">
                <button type="button" aria-label={t('tillfast.one_less', { value: name(c.value) })} disabled={n === 0} onClick={() => step(c.value, -1)}
                  className="flex h-11 w-11 items-center justify-center rounded-btn border border-line bg-white text-ink hover:border-brand hover:text-brand disabled:opacity-40"><Minus className="h-5 w-5" /></button>
                <input inputMode="numeric" aria-label={t('tillfast.count_of', { value: name(c.value) })} value={counts[String(c.value)] ?? ''} placeholder="0"
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => set(c.value, e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="num h-11 w-16 rounded-btn border border-line bg-white text-center text-[18px] font-extrabold outline-none focus:border-brand" />
                <button type="button" aria-label={t('tillfast.one_more', { value: name(c.value) })} onClick={() => step(c.value, 1)}
                  className="flex h-11 w-11 items-center justify-center rounded-btn border border-brand bg-brand-tint text-brand hover:bg-brand hover:text-white"><Plus className="h-5 w-5" /></button>
              </span>
              <span className={cx('num w-24 shrink-0 text-end text-[14px] font-bold', n > 0 ? 'text-ink' : 'text-mute')}>{money(cents(c.value) * n / 100, false)}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
  return (
    <div data-testid="count-grid" className="space-y-3">
      {group(t('tillfast.notes'), COINS.filter((c) => c.kind !== 'coin'))}
      {group(t('tillfast.coins'), COINS.filter((c) => c.kind === 'coin'))}
    </div>
  )
}

/** The gap said in words a caissier reads at once: what is missing, what is too much, or that the count is right. */
export function GapLine({ counted, expected }: { counted: number; expected: number }) {
  const { t, money } = useI18n()
  const gap = Math.round((counted - expected) * 100) / 100
  return (
    <div data-testid="count-gap" className={cx('rounded-card px-4 py-3 text-[18px] font-extrabold', gap === 0 ? 'bg-ok-tint text-ok' : gap < 0 ? 'bg-bad-tint text-bad' : 'bg-warn-tint text-warn')}>
      {gap === 0 ? t('tillfast.right') : gap < 0 ? t('tillfast.short', { amount: money(-gap) }) : t('tillfast.over', { amount: money(gap) })}
    </div>
  )
}

/** A closed day's count, as kept with it: the lines, the float left for tomorrow and what goes to the bank. */
export function CountBlock({ count }: { count: { by_note: boolean; lines: Array<{ value: number; count: number; amount: number }>; counted: number; keep: number | null; deposit: number | null } | null | undefined }) {
  const { t, money } = useI18n()
  const name = useCoinName()
  if (!count) return null
  return (
    <div data-testid="count-block" className="mx-auto mt-4 max-w-[380px] text-[13.5px]">
      <div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-mute">{t('tillfast.count_title')}</div>
      <dl className="divide-y divide-line rounded-btn border border-line">
        {count.by_note
          ? count.lines.map((l) => (
              <div key={l.value} className="flex justify-between gap-3 px-3 py-1.5">
                <dt className="num" dir="ltr">{l.count} × {name(Number(l.value))}</dt><dd className="num whitespace-nowrap">{money(l.amount)}</dd>
              </div>
            ))
          : <div className="px-3 py-1.5 text-body">{t('tillfast.count_total_only')}</div>}
        <div className="flex justify-between gap-3 bg-panel/60 px-3 py-1.5 font-bold"><dt>{t('tillfast.total_counted')}</dt><dd className="num whitespace-nowrap">{money(count.counted)}</dd></div>
        {count.keep != null && <div className="flex justify-between gap-3 px-3 py-1.5"><dt>{t('tillfast.keep')}</dt><dd className="num whitespace-nowrap">{money(count.keep)}</dd></div>}
        {count.deposit != null && <div className="flex justify-between gap-3 px-3 py-1.5 font-bold"><dt>{t('tillfast.deposit')}</dt><dd className="num whitespace-nowrap">{money(count.deposit)}</dd></div>}
      </dl>
    </div>
  )
}
