// A period report as plain text (for WhatsApp and e-mail), as a spreadsheet file (CSV),
// and the links that send it. Pure functions: the same figures give the same text.
import { translate } from '../../lib/i18n'
import type { Lang } from '../../lib/types'

export type Kind = 'day' | 'week' | 'month' | 'year' | 'range'

export interface Head {
  sales_total: number; tickets: number; avg_ticket: number; discounts: number; returns_total: number; net_sales: number
  credit_given: number; credit_collected: number; purchases: number; charges: number
  /** Only for readers who may see the salaries (otherwise `charges` leaves them out). */
  salaries?: number
  /** Only for readers who may see the profit. */
  cost?: number; margin?: number; margin_pct?: number; result?: number
}
export interface Product { name: string; name_ar: string | null; unit: string; qty: number; total: number }
export type PriceLevel = 'detail' | 'demi_gros' | 'gros'
export interface Figures {
  from: string; to: string; days: number; running: boolean
  kind?: string; today?: string; can_see_profit?: boolean
  kept?: { id: string; made_at: string; made_how: string; final: boolean } | null
  /** The reader may not see salaries: the charges leave them out. */
  pay_hidden?: boolean
  /** The journal's end code when the report was kept: a later change to the journal no longer matches it. */
  journal_code?: string
  headline: Head
  previous: Head & { from: string; to: string }
  sales: {
    by_method: Record<string, number>
    by_family: Array<{ name: string; name_ar: string | null; total: number; lines: number }>
    top_amount: Product[]; top_qty: Product[]
    /** Absent in a report kept before the three prices were counted. `cost` only for readers who may see the profit. */
    by_level?: Array<{ level: PriceLevel; total: number; lines: number; tickets: number; cost?: number }>
    /** What the promotions (each one) and the loyalty points gave away. Absent in a report kept before them. */
    promos?: {
      saving: number
      by_promo: Array<{ id: string; name: string; kind: string; lines: number; tickets: number; saving: number; total: number }>
      points: { tickets: number; used: number; worth: number; earned: number }
    }
    by_cashier: Array<{ name: string; tickets: number; total: number }>
    by_hour: Array<{ hour: number; tickets: number; total: number }>
    by_day: Array<{ date: string; total: number; tickets: number }>
    by_month: Array<{ month: string; total: number; tickets: number }>
  }
  control: {
    returns: { count: number; total: number; cash_refunded: number; debt_reduced: number }
    voided: { count: number; total: number }
    discounts: { tickets: number; total: number }
  }
  credit: { given: number; collected: number; owed_end: number; customers: number; over_limit: number; top: Array<{ name: string; balance: number; credit_limit: number }> }
  purchases: { count: number; received: number; paid: number; owed_suppliers: number }
  charges: { total: number; salaries?: number; other: number; by_category: Array<{ category: string; amount: number; count: number }> }
  till: {
    closed: number; difference: number; short: number; over: number
    sessions: Array<{ z_no: number; register: string; closed_at: string; expected: number; counted: number; difference: number }>
  }
  /** Absent for a reader who may not see the profit. */
  stock: { value?: number }
}

const LOCALE: Record<Lang, string> = { fr: 'fr-MA', ar: 'ar-MA', en: 'en-GB' }
const tr = (lang: Lang) => (key: string, vars?: Record<string, string | number>) => translate(lang, key, vars) ?? key

/** 2026-12-07 → 07/12/2026 */
export const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

export function addDays(iso: string, n: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
}

/** Which kind a stretch of days is, once its bounds are known (a kept report says so itself). */
export function kindOf(f: { kind?: string }): Kind {
  return (['day', 'week', 'month', 'year'] as string[]).includes(f.kind ?? '') ? (f.kind as Kind) : 'range'
}

/** "Rapport du 07/12/2026", "Semaine du 07/12/2026 au 13/12/2026", "Décembre 2026"… */
export function periodTitle(lang: Lang, kind: Kind, from: string, to: string): string {
  const t = tr(lang)
  const month = new Intl.DateTimeFormat(LOCALE[lang], { month: 'long', year: 'numeric', timeZone: 'UTC', numberingSystem: 'latn' })
    .format(new Date(`${from}T12:00:00Z`))
  return t(`rep.title.${kind}`, { date: dmy(from), from: dmy(from), to: dmy(to), month, year: from.slice(0, 4) })
}

/** A sum of money as figures only, the way the screens write it. */
export function amount(lang: Lang, n: number | null | undefined): string {
  const v = Number(n ?? 0)
  const s = new Intl.NumberFormat(lang === 'en' ? 'en-GB' : 'fr-MA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v)
  // Spaces of any width become plain ones, so the columns of a text line up in any font.
  return s.replace(/[\s  ]/g, ' ')
}

/** The change against the period before, in whole percent; null when the period before was zero or below,
 *  where a percentage says nothing true (from −100 to −1 is not "+99 %"). */
export function change(now: number | null | undefined, before: number | null | undefined): number | null {
  const a = Number(now ?? 0), b = Number(before ?? 0)
  if (!(b > 0)) return null
  return Math.round(((a - b) / b) * 100)
}
export const signed = (pct: number) => `${pct > 0 ? '+' : pct < 0 ? '−' : '±'}${Math.abs(pct)} %`

/** How a figure moved: a percentage against a positive base, otherwise the difference itself; null when both are zero. */
export function movement(now: number | null | undefined, before: number | null | undefined, fmt: (n: number) => string): { text: string; diff: number } | null {
  const a = Number(now ?? 0), b = Number(before ?? 0)
  if (a === 0 && b === 0) return null
  const pct = change(a, b)
  const diff = Math.round((a - b) * 100) / 100
  if (pct !== null) return { text: signed(pct), diff }
  return { text: `${diff > 0 ? '+' : diff < 0 ? '−' : '±'}${fmt(Math.abs(diff))}`, diff }
}

const MONTH_LOCALE: Record<Lang, string> = { fr: 'fr-FR', ar: 'ar', en: 'en-GB' }
/** A month that cannot be taken for another: "juin", "juil." (not "jui." twice). `ym` is 2026-06. */
export function monthLabel(lang: Lang, ym: string): string {
  return new Intl.DateTimeFormat(MONTH_LOCALE[lang], { month: 'short', timeZone: 'UTC', numberingSystem: 'latn' }).format(new Date(`${ym}-15T12:00:00Z`))
}

/** What the time chart shows for each bar: hours for a day, days up to two months, months beyond. */
export function timeKey(f: Pick<Figures, 'sales'>, kind: Kind): 'rep.sec.hours' | 'rep.sec.days' | 'rep.sec.months' {
  if (kind === 'day') return 'rep.sec.hours'
  return f.sales.by_month.length ? 'rep.sec.months' : 'rep.sec.days'
}

export interface LevelRow { level: PriceLevel; total: number; tickets: number; share: number; margin?: number; margin_pct?: number }
/** The sales by price level (détail, demi-gros, gros) with each level's share, and its margin for readers who may
 *  see the profit. Nothing when the shop sold at the détail price only: there is nothing to compare. */
export function levelRows(f: { sales: Pick<Figures['sales'], 'by_level'> }): LevelRow[] {
  const rows = f.sales.by_level ?? []
  if (!rows.some((r) => r.level !== 'detail' && Number(r.lines) > 0)) return []
  const all = rows.reduce((s, r) => s + Number(r.total), 0)
  const r1 = (n: number) => Math.round(n * 10) / 10
  return rows.map((r) => {
    const total = Number(r.total)
    const margin = r.cost === undefined ? undefined : Math.round((total - Number(r.cost)) * 100) / 100
    return {
      level: r.level, total, tickets: Number(r.tickets), share: all > 0 ? r1((100 * total) / all) : 0,
      margin, margin_pct: margin === undefined ? undefined : total > 0 ? r1((100 * margin) / total) : 0,
    }
  })
}
/** 32.5 → "32,5 %" (a point in English). */
export const pct = (lang: Lang, n: number) => `${String(n).replace('.', lang === 'en' ? '.' : ',')} %`

/** The lines of a report, the same in the text, on paper and in the file: [label, value, change]. */
export function headlineLines(lang: Lang, f: Figures): Array<[string, string, string]> {
  const t = tr(lang)
  const h = f.headline, p = f.previous
  const unit = lang === 'ar' ? 'درهم' : 'DH'
  const m = (n: number) => `${amount(lang, n)} ${unit}`
  const c = (a: number, b: number | undefined, fmt: (n: number) => string = m) => movement(a, b, fmt)?.text ?? ''
  const out: Array<[string, string, string]> = [
    [t('rep.line.sales'), m(h.sales_total), c(h.sales_total, p.sales_total)],
    [t('rep.line.tickets'), String(h.tickets), c(h.tickets, p.tickets, String)],
    [t('rep.line.avg'), m(h.avg_ticket), c(h.avg_ticket, p.avg_ticket)],
  ]
  if (h.returns_total) out.push([t('rep.line.returns'), m(h.returns_total), ''])
  if (h.discounts) out.push([t('rep.line.discounts'), m(h.discounts), ''])
  if (f.control.voided.count) out.push([t('rep.line.voided'), `${f.control.voided.count} · ${m(f.control.voided.total)}`, ''])
  out.push([t('rep.line.credit_given'), m(h.credit_given), ''])
  out.push([t('rep.line.credit_collected'), m(h.credit_collected), ''])
  out.push([t('rep.line.owed'), m(f.credit.owed_end), ''])
  if (h.purchases || f.purchases.owed_suppliers) {
    out.push([t('rep.line.purchases'), m(h.purchases), ''])
    out.push([t('rep.line.owed_suppliers'), m(f.purchases.owed_suppliers), ''])
  }
  if (h.charges) out.push([t(f.pay_hidden ? 'rep.line.charges_no_pay' : 'rep.line.charges'), m(h.charges), c(h.charges, p.charges)])
  if (h.salaries) out.push([t('rep.line.salaries'), m(h.salaries), ''])
  if (h.margin !== undefined) out.push([t('rep.line.margin'), m(h.margin), c(h.margin, p.margin)])
  if (h.result !== undefined) out.push([t('rep.line.result'), m(h.result), ''])
  if (f.till.closed) out.push([t('rep.line.till_gap'), m(f.till.difference), ''])
  if (f.stock.value !== undefined) out.push([t('rep.line.stock'), m(f.stock.value), ''])
  return out
}

/** The report on one line, for a message that takes no line break: its figures in the report's own order, as many as fit. */
export function reportBrief(f: Figures, lang: Lang, max = 600): string {
  let out = ''
  for (const [label, value, moved] of headlineLines(lang, f)) {
    const item = `${label} ${value}${moved ? ` (${moved})` : ''}`.replace(/\s+/g, ' ').trim()
    const next = out ? `${out} · ${item}` : item
    if (next.length > max) break
    out = next
  }
  return out
}

/** The report as a short text, the figures in one column (wrap it in ``` for WhatsApp's fixed-width letters). */
export function reportText(f: Figures, o: { lang: Lang; shop: string; kind: Kind; mono?: boolean }): string {
  const t = tr(o.lang)
  const lines = headlineLines(o.lang, f)
  const wl = Math.max(...lines.map((l) => l[0].length))
  const wv = Math.max(...lines.map((l) => l[1].length))
  const body = lines.map(([l, v, c]) => `${l.padEnd(wl)}  ${v.padStart(wv)}${c ? `  ${c}` : ''}`)
  const methods = Object.entries(f.sales.by_method ?? {}).filter(([, v]) => Number(v) > 0)
  const extra: string[] = []
  if (methods.length) extra.push(methods.map(([k, v]) => `${t(`method.${k}`)} ${amount(o.lang, v)}`).join(' · '))
  const levels = levelRows(f)
  if (levels.length) extra.push(t('rep.levels_line', { list: levels.map((x) => `${t(`level.${x.level}`)} ${amount(o.lang, x.total)}`).join(' · ') }))
  const top = f.sales.top_amount.slice(0, 3)
  if (top.length) extra.push(t('rep.top_line', { list: top.map((p) => (o.lang === 'ar' && p.name_ar) || p.name).join(', ') }))
  const fence = o.mono ? ['```'] : []
  return [
    `${o.shop} · ${periodTitle(o.lang, o.kind, f.from, f.to)}`,
    ...(f.running ? [t('rep.running')] : []),
    '',
    ...fence, ...body, ...fence,
    ...(extra.length ? ['', ...extra] : []),
    ...(f.journal_code ? ['', t('guardx.journal_code', { code: f.journal_code })] : []),
    '',
    t('rep.text_footer'),
  ].join('\n')
}

/** The report as a file for a spreadsheet: a byte-order mark first so accents and Arabic open right. */
export function reportCsv(f: Figures, o: { lang: Lang; shop: string; kind: Kind }): string {
  const t = tr(o.lang)
  const n = (x: number | null | undefined) => { const s = Number(x ?? 0).toFixed(2); return o.lang === 'en' ? s : s.replace('.', ',') }
  // A name that a spreadsheet would run as a formula (=, +, -, @ first) is kept as text by a leading apostrophe.
  const cell = (v: string | number) => { let s = String(v); if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s) && !/^[-+]?\d[\d\s.,]*%?$/.test(s)) s = `'${s}`; return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  const rows: Array<Array<string | number>> = []
  const name = (x: { name: string; name_ar?: string | null }) => (o.lang === 'ar' && x.name_ar) || x.name || '—'
  const h = f.headline, p = f.previous
  rows.push([o.shop, periodTitle(o.lang, o.kind, f.from, f.to)])
  rows.push([t('rep.csv.section'), t('rep.csv.label'), t('rep.csv.value'), t('rep.csv.before')])
  const head = t('rep.sec.summary')
  const pairs: Array<[string, number, number | undefined]> = [
    [t('rep.line.sales'), h.sales_total, p.sales_total], [t('rep.line.tickets'), h.tickets, p.tickets], [t('rep.line.avg'), h.avg_ticket, p.avg_ticket],
    [t('rep.line.returns'), h.returns_total, p.returns_total], [t('rep.line.discounts'), h.discounts, p.discounts],
    [t('rep.line.credit_given'), h.credit_given, p.credit_given], [t('rep.line.credit_collected'), h.credit_collected, p.credit_collected],
    [t('rep.line.purchases'), h.purchases, p.purchases], [t(f.pay_hidden ? 'rep.line.charges_no_pay' : 'rep.line.charges'), h.charges, p.charges],
  ]
  if (h.salaries !== undefined) pairs.push([t('rep.line.salaries'), h.salaries, p.salaries])
  if (h.margin !== undefined) pairs.push([t('rep.line.margin'), h.margin, p.margin])
  if (h.result !== undefined) pairs.push([t('rep.line.result'), h.result, p.result])
  for (const [l, v, b] of pairs) rows.push([head, l, l === t('rep.line.tickets') ? v : n(v), b === undefined ? '' : l === t('rep.line.tickets') ? b : n(b)])
  rows.push([head, t('rep.line.owed'), n(f.credit.owed_end), ''])
  rows.push([head, t('rep.line.owed_suppliers'), n(f.purchases.owed_suppliers), ''])
  rows.push([head, t('rep.line.till_gap'), n(f.till.difference), ''])
  if (f.stock.value !== undefined) rows.push([head, t('rep.line.stock'), n(f.stock.value), ''])
  for (const [k, v] of Object.entries(f.sales.by_method ?? {})) rows.push([t('rep.sec.methods'), t(`method.${k}`), n(v), ''])
  for (const x of f.sales.by_family) rows.push([t('rep.sec.families'), name(x), n(x.total), ''])
  for (const x of levelRows(f)) rows.push([t('rep.sec.levels'), t(`level.${x.level}`), n(x.total), x.tickets])
  for (const x of levelRows(f)) if (x.margin !== undefined) rows.push([t('rep.sec.levels_margin'), t(`level.${x.level}`), n(x.margin), pct(o.lang, x.margin_pct ?? 0)])
  for (const x of f.sales.promos?.by_promo ?? []) rows.push([t('promo.rep_title'), x.name, n(x.saving), x.tickets])
  if (f.sales.promos && Number(f.sales.promos.points.worth) > 0) rows.push([t('promo.rep_title'), t('promo.rep_points'), n(f.sales.promos.points.worth), f.sales.promos.points.tickets])
  for (const x of f.sales.top_amount) rows.push([t('rep.sec.top'), name(x), n(x.total), x.qty])
  for (const x of f.sales.by_cashier) rows.push([t('rep.sec.cashiers'), x.name, n(x.total), x.tickets])
  for (const x of f.sales.by_hour) rows.push([t('rep.sec.hours'), `${String(x.hour).padStart(2, '0')}h`, n(x.total), x.tickets])
  for (const x of f.sales.by_day) rows.push([t('rep.sec.days'), dmy(x.date), n(x.total), x.tickets])
  for (const x of f.sales.by_month) rows.push([t('rep.sec.months'), x.month, n(x.total), x.tickets])
  for (const x of f.charges.by_category) rows.push([t('rep.sec.charges'), translate(o.lang, `expense.${x.category}`) ?? x.category, n(x.amount), x.count])
  for (const x of f.till.sessions) rows.push([t('rep.sec.till'), `Z ${x.z_no} · ${x.register}`, n(x.difference), n(x.counted)])
  return '﻿' + rows.map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n'
}

/** A phone number as wa.me wants it: digits only, with the country (a Moroccan 06… becomes 2126…). */
export function waDigits(phone: string | null | undefined): string {
  let d = String(phone ?? '').replace(/\D/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  if (d.length === 10 && d.startsWith('0')) d = `212${d.slice(1)}`
  return d
}
export function waLink(phone: string | null | undefined, text: string): string {
  return `https://wa.me/${waDigits(phone)}?text=${encodeURIComponent(text)}`
}
export function mailLink(email: string | null | undefined, subject: string, body: string): string {
  return `mailto:${encodeURIComponent((email ?? '').trim()).replace(/%40/g, '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}

/** File name for the CSV: hri-rapport-2026-12-07.csv, hri-rapport-2026-12-01_2026-12-31.csv */
export const csvName = (f: { from: string; to: string }) => `hri-rapport-${f.from === f.to ? f.from : `${f.from}_${f.to}`}.csv`
