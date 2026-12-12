// The short messages a shop sends a customer by WhatsApp: a payment's receipt, the statement of account,
// a reminder. They are written in the customer's language (French or Arabic), whatever the screen's language,
// with plain figures and dates (12/12/2026) that read the same in both.
import { translate } from '../../lib/i18n'
import { csvFile } from '../../lib/barcode'
import type { Lang } from '../../lib/types'

export type MsgLang = 'fr' | 'ar'
export type Tone = 'gentle' | 'firm'

/** The language to write to this customer in: theirs, or the shop's (French when the shop reads English). */
export const msgLang = (customerLang: string | null | undefined, shopLang: Lang | string | null | undefined): MsgLang =>
  customerLang === 'ar' || customerLang === 'fr' ? customerLang : shopLang === 'ar' ? 'ar' : 'fr'

/** The words of one language, for a message that is not in the screen's language. */
export const wordsOf = (lang: Lang) => (key: string, vars?: Record<string, string | number>) => translate(lang, key, vars) ?? key

const FMT = new Intl.NumberFormat('fr-MA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** 1 234,50 DH (or درهم): spaces as thousands, a comma before the cents. */
export const msgMoney = (lang: Lang, n: number | string | null | undefined) =>
  `${FMT.format(Number(n ?? 0)).replace(/\s/g, ' ')} ${lang === 'ar' ? 'درهم' : 'DH'}`

/** 12/12/2026, from a day (2026-12-12) or a moment (read on this computer's clock). */
export function msgDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (m) return `${m[3]}/${m[2]}/${m[1]}`
  const d = new Date(iso)
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
}

/** A phone the shop can open WhatsApp on (at least 9 digits). */
export const hasPhone = (phone: string | null | undefined) => String(phone ?? '').replace(/\D/g, '').length >= 9

/** How a payment was made, with its cheque's or effet's number, bank and due date. */
export function payHow(lang: Lang, r: { method: string; cheque?: { kind: string; number: string; bank: string | null; due_date: string } | null }): string {
  const t = wordsOf(lang)
  const c = r.cheque
  if (!c) return t(`acct.method_${r.method}`)
  return t('acct.paper_line', { kind: t(`acct.kind_${c.kind}`), number: c.number, bank: c.bank || '—', due: msgDate(c.due_date) })
}

/** The receipt as a WhatsApp message. */
export function receiptText(lang: MsgLang, shop: string, r: any): string {
  const t = wordsOf(lang)
  return [
    shop,
    t('acct.wa_receipt_head', { code: r.receipt_code, date: msgDate(r.created_at) }),
    t('acct.wa_receipt_body', { name: r.customer.name, amount: msgMoney(lang, r.amount), how: payHow(lang, r) }),
    t('acct.wa_before_after', { before: msgMoney(lang, r.balance_before), after: msgMoney(lang, r.balance_after) }),
    t('acct.wa_thanks'),
  ].join('\n')
}

/** The statement as a short WhatsApp message: the balance, the last movements, the oldest unpaid day. */
export function statementText(lang: MsgLang, shop: string, a: any, last = 5): string {
  const t = wordsOf(lang)
  const rows: any[] = a.rows ?? []
  const lines = [shop, t('acct.wa_statement_head', { name: a.customer.name }),
    t('acct.wa_balance', { date: msgDate(a.to), amount: msgMoney(lang, a.closing) })]
  if (rows.length) {
    lines.push(t('acct.wa_last'))
    for (const r of rows.slice(-last)) {
      const sign = r.amount < 0 ? '−' : '+'
      lines.push(`${msgDate(r.created_at)} · ${t(`ledger.${r.kind}`)}${r.ref ? ` ${r.ref}` : ''} · ${sign}${msgMoney(lang, Math.abs(r.amount))}`)
    }
  }
  if (a.oldest_due && a.closing > 0) lines.push(t('acct.wa_oldest', { date: msgDate(a.oldest_due) }))
  return lines.join('\n')
}

/** A polite reminder, gentle or firm, with the balance and the day of the oldest unpaid ticket. */
export function reminderText(lang: MsgLang, tone: Tone, shop: string, c: { name: string; balance: number }, oldest: string | null): string {
  const t = wordsOf(lang)
  return t(`acct.remind_${tone}`, { name: c.name, shop, amount: msgMoney(lang, c.balance), date: msgDate(oldest) })
}

/** The statement as a CSV file, in the screen's language, made safe for spreadsheets by the shared writer. */
export function statementCsv(lang: Lang, a: any): string {
  const t = wordsOf(lang)
  const rows: Array<Array<string | number | null>> = [
    [t('acct.csv_customer'), a.customer.name],
    [t('acct.csv_period'), a.from ?? '', a.to],
    [],
    [t('common.date'), t('customers.movement'), t('acct.csv_ref'), t('acct.csv_debit'), t('acct.csv_credit'), t('customers.balance_after')],
    ['', t('acct.opening'), '', '', '', a.opening],
  ]
  for (const r of a.rows ?? []) {
    rows.push([String(r.created_at).slice(0, 10), t(`ledger.${r.kind}`), r.ref ?? '', r.amount > 0 ? r.amount : '', r.amount < 0 ? -r.amount : '', r.balance_after])
  }
  rows.push(['', t('acct.closing'), '', '', '', a.closing])
  return csvFile(rows)
}

/** Saves a text as a file through the browser. */
export function download(name: string, text: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
