// The owner's live view on their phone ("Ma boutique"): what travels, when, and how old is too old.
//
// The main till works the figures out (public.live_summary, as the person signed in on the phone) and sends them in a
// sealed letter of their own kind, beside the copy of the shop's data (lib/local/tills.ts):
//   main → phone  { t: 'live', v: 1, to, for, data }          the figures, for that phone and that person
//                 { t: 'live', v: 1, to, for, refused }       that person may not see them (any more)
//   phone → main  { t: 'live_ask', v: 1, by, refresh, at }    who is signed in on the phone now, and "Actualiser"
// Both go through the mailbox with a "replace" mark ('live' and 'ask'): the server keeps only the newest of each.
// The phone keeps the last figures in its own database (db/local_150_live.sql) to show them without internet.

/** The figures, as public.live_summary gives them. */
export interface LiveData {
  v: number
  at: string
  day: string
  shop: string
  sales: { total: number; tickets: number; avg: number }
  by_method: Record<string, number>
  credit: { given: number; collected: number; owed: number; customers: number; over_limit: number }
  margin: number | null
  cash_shown: boolean
  tills: Array<{ code: string; name: string; open: boolean; opened_at: string | null; cashier: string | null; closed_at: string | null
    total: number; tickets: number; expected_cash: number | null }>
  last: Array<{ at: string; till: string; ticket: string; total: number; voided: boolean; credit: boolean; cashier: string }>
  stock: { low: number; out: number; alerts: Array<{ name: string; name_ar: string | null; total: number; min_stock: number; unit: string }> }
  watch: {
    returns: { count: number; total: number }
    voided: { count: number; total: number }
    discounts: { tickets: number; total: number }
    prices_typed: number
    prices_changed: number
    events: Array<{ at: string; kind: LiveEventKind; ticket: string | null; amount: number | null; name: string | null; count: number | null; note: string | null; who: string | null }>
  }
}
export type LiveEventKind = 'voided' | 'returned' | 'price_typed' | 'discount' | 'price_changed' | 'prices_changed' | 'cash_out' | 'difference'
export const LIVE_EVENT_KINDS: LiveEventKind[] = ['voided', 'returned', 'price_typed', 'discount', 'price_changed', 'prices_changed', 'cash_out', 'difference']

/** What the phone keeps: the figures, who they were made for, and when they arrived. */
export interface LiveKept { for: string; data: LiveData; got_at: string }

/** The letters. */
export interface LiveLetter { t: 'live'; v: 1; to: string; for: string | null; data?: LiveData; refused?: string }
export interface LiveAsk { t: 'live_ask'; v: 1; by: string | null; refresh: boolean; at: string }

/** After a sale or a closing: the figures go at most once a minute. */
export const LIVE_GAP = 60_000
/** And every few minutes while the main till is on, so the phone knows it is. */
export const LIVE_EVERY = 5 * 60_000
/** The phone says again who is signed in there, now and then (the main till forgets a phone silent for a day). */
export const ASK_AGAIN = 30 * 60_000
/** Figures older than this: the phone says plainly since when the main till has sent nothing. */
export const LIVE_STALE = 12 * 60_000

/** Whether the main till sends a phone fresh figures in this round. */
export function liveDue(o: { refresh: boolean; dirty: boolean; last: number; now: number }): boolean {
  if (o.refresh) return true
  if (o.now - o.last >= LIVE_EVERY) return true
  return o.dirty && o.now - o.last >= LIVE_GAP
}

/** How old the figures are, in whole minutes (never below zero, whatever the two clocks say). */
export function liveAge(at: string, now: number): number {
  const t = Date.parse(at)
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 60_000)) : 0
}

export const isLiveLetter = (x: unknown): x is LiveLetter => !!x && typeof x === 'object' && (x as { t?: unknown }).t === 'live'
export const isLiveAsk = (x: unknown): x is LiveAsk => !!x && typeof x === 'object' && (x as { t?: unknown }).t === 'live_ask'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const asUuid = (x: unknown): string | null => (typeof x === 'string' && UUID.test(x) ? x : null)
