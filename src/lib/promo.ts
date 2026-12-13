// The price of a till's line, worked out on the till exactly as the back end works it out at the sale
// (hri.line_offer in supabase/migrations/20261213000600_promo.sql): the till shows it, the back end decides it.
//
// THE ONE RULE
//   1. The candidates: the line's level and, when the ticket's quantity of the product reaches a lower step, that level.
//   2. For each: the level's own price, and the best promotion running at this moment for that level (the one that
//      saves the most; at equal saving the oldest). A promotion is worked out from the level's OWN price, never from a
//      price already lowered: two reductions never stack.
//   3. The cheapest line wins (at equal total, the lower unit price, then the line's own level).
//   4. A price typed by hand replaces all this (a price change), unless the promotion costs the customer less: then it stays.
import type { Level } from './types'

export type PromoKind = 'percent' | 'price' | 'x_for_y'
export interface Promo {
  id: string; name: string; starts_on: string; ends_on: string
  from_time: string | null; to_time: string | null; days: number[] | null
  scope: 'products' | 'family' | 'all'; product_ids: string[]; family_id: string | null
  levels: Level[]; kind: PromoKind; value: number | null; buy_qty: number | null; pay_qty: number | null
  stopped_at?: string | null; created_at?: string
}
/** What the till knows of the shop's promotions: the list, the shop's time zone, and how far the device's clock is off. */
export interface PromoBook { promos: Promo[]; tz: string; skew: number }
export interface LoyaltyRules { enabled: boolean; dh_per_point: number; point_value: number; min_use: number; can_card?: boolean }

/** The product as the till holds it. */
interface Item { id: string; family_id: string | null; sold_by_weight: boolean; steps?: { demi_gros: number | null; gros: number | null }; prices: Record<Level, number> }
interface Pack { prices: Record<Level, number> }

export interface Offer {
  level: Level
  /** The level's own price. */
  list: number
  /** The unit price charged. */
  price: number
  /** "X achetés = Y payés": the value of the free ones, off the line. */
  free: number
  total: number
  promo: Promo | null
  /** What the promotion takes off the line. */
  saving: number
}

const RANK: Record<Level, number> = { detail: 1, demi_gros: 2, gros: 3 }
const cents = (n: number) => Math.round(n * 100)
/** round(x, 2) as Postgres does it on numbers of two decimals (half away from zero). */
export const r2 = (n: number) => Math.round((n + (n >= 0 ? 1e-9 : -1e-9)) * 100) / 100
const lineOf = (qty: number, price: number) => r2(qty * price)

/** The shop's date, time and day of the week (1 Monday … 7 Sunday) at a moment. */
export function shopClock(at: Date, tz: string): { date: string; time: string; dow: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short', hourCycle: 'h23' })
    .formatToParts(at).map((p) => [p.type, p.value]))
  const dow = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday) + 1
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}:${parts.second}`, dow }
}

/** The moment the till prices a ticket at: the device's clock set right by the server's. */
export const bookNow = (b: PromoBook) => new Date(Date.now() + b.skew)

/** A promotion runs at a moment: between its days, on its days of the week, between its hours, not stopped before. */
export function promoOn(p: Promo, at: Date, tz: string): boolean {
  if (p.stopped_at && new Date(p.stopped_at).getTime() <= at.getTime()) return false
  const c = shopClock(at, tz)
  if (c.date < p.starts_on || c.date > p.ends_on) return false
  if (p.days && p.days.length && !p.days.includes(c.dow)) return false
  if (p.from_time && p.to_time) {
    const from = p.from_time.length === 5 ? `${p.from_time}:00` : p.from_time
    const to = p.to_time.length === 5 ? `${p.to_time}:00` : p.to_time
    if (c.time < from || c.time >= to) return false
  }
  return true
}

/** A promotion takes this product (or this pack) at this level. */
export function promoTakes(p: Promo, item: Item, pack: Pack | null, level: Level): boolean {
  const scoped = p.scope === 'all' || (p.scope === 'family' && item.family_id === p.family_id) || (p.scope === 'products' && p.product_ids.includes(item.id))
  return scoped && p.levels.includes(level) && (p.kind === 'percent' || !pack) && (p.kind !== 'x_for_y' || !item.sold_by_weight)
}

/** What one promotion does to qty at the level's own price `base`. */
export function promoApply(p: Promo, qty: number, base: number): { price: number; free: number; saving: number } {
  let price = base, free = 0
  if (p.kind === 'percent') price = Math.round(cents(base) * (100 - Number(p.value)) / 100) / 100
  else if (p.kind === 'price') price = Math.min(Number(p.value), base)
  else free = r2(Math.floor(qty / Number(p.buy_qty) + 1e-9) * (Number(p.buy_qty) - Number(p.pay_qty)) * base)
  return { price, free, saving: r2(lineOf(qty, base) - (lineOf(qty, price) - free)) }
}

/** The best promotion on a line at one level, or null. */
export function bestPromo(promos: Promo[], item: Item, pack: Pack | null, level: Level, qty: number, base: number, at: Date, tz: string) {
  let best: { promo: Promo; price: number; free: number; saving: number } | null = null
  for (const p of promos) {
    if (!promoOn(p, at, tz) || !promoTakes(p, item, pack, level)) continue
    const o = promoApply(p, qty, base)
    if (o.saving > 0 && (!best || o.saving > best.saving)) best = { promo: p, ...o }
  }
  return best
}

/** The level a quantity of the whole ticket earns by itself, from the product's steps. */
export function earnedLevel(item: Item, units: number): Level {
  const st = item.steps
  if (st?.gros != null && units >= Number(st.gros)) return 'gros'
  if (st?.demi_gros != null && units >= Number(st.demi_gros)) return 'demi_gros'
  return 'detail'
}

/** THE rule of a line's price (see the head of this file). `units`: the ticket's whole quantity of the product. */
export function lineOffer(item: Item, pack: Pack | null, level: Level, units: number, qty: number, book: PromoBook | null, at: Date): Offer {
  const earned = earnedLevel(item, units)
  const levels: Level[] = RANK[earned] > RANK[level] ? [level, earned] : [level]
  let best: Offer | null = null
  for (const lv of levels) {
    const base = Number((pack ?? item).prices[lv])
    const o = book ? bestPromo(book.promos, item, pack, lv, qty, base, at, book.tz) : null
    const price = o?.price ?? base
    const free = o?.free ?? 0
    const total = r2(lineOf(qty, price) - free)
    if (!best || total < best.total || (total === best.total && price < best.price)) {
      best = { level: lv, list: base, price, free, total, promo: o?.promo ?? null, saving: o ? r2(lineOf(qty, base) - total) : 0 }
    }
  }
  return best!
}

/** A price typed by hand on a line: it replaces the offer, unless the promotion costs the customer less. */
export function withTyped(o: Offer, typed: number | null, qty: number): Offer & { typed: boolean } {
  if (typed == null || typed === o.price) return { ...o, typed: false }
  if (o.promo && lineOf(qty, typed) >= o.total) return { ...o, typed: false }
  return { ...o, price: typed, free: 0, total: lineOf(qty, typed), promo: null, saving: 0, typed: true }
}

/** The points a card may use on a ticket of `total`: as many as it has, as far as the ticket goes; none under the minimum. */
export function pointsOffer(rules: LoyaltyRules | null, have: number, total: number): { points: number; value: number } | null {
  if (!rules?.enabled || !(have > 0) || !(total > 0)) return null
  const pv = Number(rules.point_value)
  let n = Math.min(Math.floor(have), Math.floor((total + 1e-9) / pv))
  while (n > 0 && r2(n * pv) > total) n--
  if (n <= 0 || n < Number(rules.min_use)) return null
  return { points: n, value: r2(n * pv) }
}

/** The promotion's offer in a few words for its tag: "-10 %", "8,50 DH", "3 = 2". */
export function promoShort(p: Pick<Promo, 'kind' | 'value' | 'buy_qty' | 'pay_qty'>, money: (n: number) => string): string {
  if (p.kind === 'percent') return `-${String(Number(p.value)).replace('.', ',')} %`
  if (p.kind === 'price') return money(Number(p.value))
  return `${p.buy_qty} = ${p.pay_qty}`
}
