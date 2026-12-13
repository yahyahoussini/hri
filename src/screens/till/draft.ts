// The ticket being built is never lost: every change is written to this browser's storage, under
// the shop, the person and the till, so leaving the till for another screen, a reload, a closed tab
// or a power cut gives the same ticket back when the same person comes back to the same till.
// It is cleared when the sale is saved, or when the ticket is emptied on purpose.
// A ticket from an earlier till day is not put back by itself: the till offers it.
import type { Level } from '../../lib/types'

export interface DraftLine {
  product_id: string | null
  packaging_id: string | null
  qty: number
  price: number | null
  level?: Level | null
  misc?: { name: string; price: number; vat: number; code?: string | null } | null
}
export interface Draft {
  v: 1
  /** The till day (cash session) the ticket was started in. */
  session: string
  saved_at: string
  lines: DraftLine[]
  customer: { id: string; name: string } & Record<string, unknown> | null
  /** The level chosen for this ticket, when it is not the customer's own. */
  level?: Level | null
  discount: string
  note: string
  /** The quote this ticket was loaded from (Devis › Transformer en vente): cashing it marks the quote sold. */
  quote?: { id: string; number: string } | null
}

const KEY = 'hri.till.ticket'
export const draftKey = (org: string, user: string, register: string) => `${KEY}:${org}:${user}:${register}`

function store(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

export function readDraft(key: string): Draft | null {
  try {
    const raw = store()?.getItem(key)
    if (!raw) return null
    const d = JSON.parse(raw) as Draft
    if (d?.v !== 1 || !Array.isArray(d.lines) || typeof d.session !== 'string') return null
    return d
  } catch {
    return null
  }
}

export function writeDraft(key: string, d: Draft | null): void {
  const s = store()
  if (!s) return
  try {
    if (!d || (d.lines.length === 0 && !d.customer && !d.discount && !d.note && !d.quote)) s.removeItem(key)
    else s.setItem(key, JSON.stringify(d))
  } catch {
    // A full or blocked storage must never stop a sale.
  }
}
