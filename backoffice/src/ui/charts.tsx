// Plain charts: one hue, every bar labelled with its value, and the same numbers in a table underneath.
import type { ReactNode } from 'react'
import { useI18n } from '../../../src/lib/i18n'

export interface Item { label: ReactNode; value: number; text?: string }

/** Horizontal bars: a label, the bar, the value written at its end. */
export function Bars({ items, empty }: { items: Item[]; empty?: ReactNode }) {
  const max = Math.max(0, ...items.map((i) => i.value))
  if (items.length === 0 || max === 0) return <div className="py-4 text-[13.5px] text-mute">{empty}</div>
  return (
    <div className="space-y-1.5">
      {items.map((i, n) => (
        <div key={n} className="grid grid-cols-[minmax(90px,34%)_1fr] items-center gap-3 text-[13px]">
          <div className="truncate font-semibold text-ink">{i.label}</div>
          <div className="flex items-center gap-2">
            <div className="h-4 rounded-[4px] bg-brand" style={{ width: `${Math.max(1, (i.value / max) * 82)}%` }} />
            <span className="num whitespace-nowrap font-bold text-ink">{i.text ?? i.value}</span>
          </div>
        </div>
      ))}
    </div>
  )
}

/** Months side by side: a column for each, its value on top, the month below. */
export function Columns({ items }: { items: Array<{ month: string; value: number; text: string }> }) {
  const { lang } = useI18n()
  const max = Math.max(0, ...items.map((i) => i.value))
  const fmt = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-MA' : lang === 'en' ? 'en-GB' : 'fr-MA', { month: 'short', numberingSystem: 'latn' })
  return (
    <div className="overflow-x-auto">
      <div className="flex min-w-[520px] items-end gap-1.5" style={{ height: 170 }}>
        {items.map((i) => (
          <div key={i.month} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
            <span className="num whitespace-nowrap text-[10.5px] font-bold text-ink">{i.value > 0 ? i.text : ''}</span>
            <div className="w-full rounded-t-[4px] bg-brand" style={{ height: `${max > 0 ? Math.max(i.value > 0 ? 2 : 0, (i.value / max) * 120) : 0}px` }} />
            <span className="text-[11px] font-semibold text-mute">{monthLabel(i.month, fmt)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

export const monthLabel = (month: string, fmt?: Intl.DateTimeFormat): string => {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1, 15))
  return `${(fmt ?? new Intl.DateTimeFormat('fr-MA', { month: 'short' })).format(d)} ${String(y).slice(2)}`
}

/** The numbers of a chart as a table, for reading and copying. */
export function NumberTable({ head, rows }: { head: ReactNode[]; rows: ReactNode[][] }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-[360px] text-[13px]">
        <thead>
          <tr className="border-b border-line text-start text-[11.5px] uppercase tracking-wider text-mute">
            {head.map((h, i) => <th key={i} className={i === 0 ? 'py-1.5 text-start font-bold' : 'py-1.5 text-end font-bold'}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, n) => (
            <tr key={n} className="border-b border-line last:border-b-0">
              {r.map((c, i) => <td key={i} className={i === 0 ? 'py-1.5 text-ink' : 'num py-1.5 text-end font-semibold text-ink'}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
