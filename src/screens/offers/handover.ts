// A quote handed to the till: the quote screen writes it, the till takes it once (this tab only), puts its
// lines on the ticket and cashes it the usual way. The till's own ticket is never thrown away for it.
import type { DraftLine } from '../till/draft'

export interface QuoteHandover {
  quote: { id: string; number: string }
  customer: ({ id: string; name: string } & Record<string, unknown>) | null
  discount: string
  lines: DraftLine[]
}

const KEY = 'hri.quote.till'

export function handToTill(h: QuoteHandover): void {
  try { sessionStorage.setItem(KEY, JSON.stringify(h)) } catch { /* no storage: the till gets nothing */ }
}

export function takeFromQuote(): QuoteHandover | null {
  try {
    const raw = sessionStorage.getItem(KEY)
    if (raw === null) return null
    sessionStorage.removeItem(KEY)
    const h = JSON.parse(raw) as QuoteHandover
    return h?.quote?.id && Array.isArray(h.lines) ? h : null
  } catch {
    return null
  }
}

/** Put a handover back (the till could not take it now). */
export const giveBack = (h: QuoteHandover) => handToTill(h)
