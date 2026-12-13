// What the price list and the quotes are made of, with no screen in it: the cards of a price list in the
// language chosen for the paper (French, Arabic or both, whatever the screen's language), the short texts
// sent by WhatsApp, the prices a quote's line takes (as the till works them out), and a PDF made of the
// pages drawn as pictures (lib-free, for the phone's "share" button).
import { translate } from '../../lib/i18n'
import type { Lang, Level } from '../../lib/types'

export type SheetLang = 'fr' | 'ar' | 'both'
export const LEVELS: Level[] = ['detail', 'demi_gros', 'gros']

/** The words of the paper: one language, or French then Arabic. */
export function sheetWords(lang: SheetLang) {
  const one = (l: Lang) => (key: string, vars?: Record<string, string | number>) => translate(l, key, vars) ?? key
  const fr = one('fr'), ar = one('ar')
  const word = lang === 'both' ? (key: string, vars?: Record<string, string | number>) => `${fr(key, vars)} · ${ar(key, vars)}` : one(lang)
  const main: Lang = lang === 'ar' ? 'ar' : 'fr'
  return {
    lang, main, dir: (lang === 'ar' ? 'rtl' : 'ltr') as 'rtl' | 'ltr',
    /** A heading: one language, or both side by side. */
    w: word,
    /** A short word inside a line (a unit, a level): in the paper's main language only. */
    s: one(main),
  }
}

const FMT = new Intl.NumberFormat('fr-MA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** 1 234,50 DH (or درهم): the way prices read on Moroccan paper, whatever the screen. */
export const paperMoney = (lang: Lang, n: number | string | null | undefined) => `${FMT.format(Number(n ?? 0)).replace(/\s/g, ' ')} ${lang === 'ar' ? 'درهم' : 'DH'}`
/** 12 or 2,5: a quantity on paper. */
export const paperQty = (n: number | string | null | undefined) => {
  const v = Number(n ?? 0)
  return Number.isInteger(v) ? String(v) : v.toFixed(3).replace(/0+$/, '').replace('.', ',')
}
/** 28/12/2026, from 2026-12-28. */
export const paperDate = (day: string | null | undefined) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day ?? '')
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '—'
}
/** A day n days after `day` (YYYY-MM-DD), as YYYY-MM-DD. */
export const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
/** Today on this computer's clock, as YYYY-MM-DD. */
export const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

// ───────── The price list ─────────
export interface ListOptions {
  level: Level
  lang: SheetLang
  pictures: boolean
  cols: 2 | 3
  customer: string
  until: string            // YYYY-MM-DD, or '' for "valid on the day it is made"
}

export interface Card {
  id: string
  name: string
  /** The Arabic name under the French one (both languages), or null. */
  name2: string | null
  price: string
  /** "/ kg" for goods sold by weight, "/ pièce" otherwise. */
  per: string
  /** "dès 12" when the level's price applies from a quantity. */
  from: string | null
  /** The cheaper prices below this one: "Gros dès 12 : 13,50 DH". */
  steps: string[]
  /** "Carton ×12 : 154,00 DH". */
  packs: string[]
  family: string
}

export interface Sheet {
  dir: 'rtl' | 'ltr'
  lang: SheetLang
  shop: string
  contact: string
  title: string
  level: string
  /** The level's line in the paper's main language only (for the WhatsApp text). */
  levelMain: string
  customer: string | null
  dateLine: string
  validLine: string
  cards: Card[]
}

/** The price list as the paper shows it, from what price_list answered. */
export function buildSheet(list: any, o: ListOptions): Sheet {
  const W = sheetWords(o.lang)
  const m = W.main
  const colon = m === 'fr' ? ' : ' : ': '
  const nameOf = (x: { name: string; name_ar?: string | null }) => (o.lang === 'ar' ? x.name_ar || x.name : x.name)
  const qtyWord = (n: number, unit: string) => `${paperQty(n)}${unit && unit !== 'piece' ? ` ${W.s(`unit.${unit}`)}` : ''}`
  const cards: Card[] = (list?.products ?? []).map((p: any): Card => ({
    id: p.id,
    name: nameOf(p),
    name2: o.lang === 'both' && p.name_ar && p.name_ar !== p.name ? p.name_ar : null,
    price: paperMoney(m, p.price),
    per: `/ ${W.s(`unit.${p.unit || 'piece'}`)}`,
    from: p.from != null ? W.s('offer.from_qty', { n: qtyWord(Number(p.from), p.unit) }) : null,
    steps: (p.steps ?? []).map((x: any) => `${W.s(`level.${x.level}`)} ${W.s('offer.from_qty', { n: qtyWord(Number(x.from), p.unit) })}${colon}${paperMoney(m, x.price)}`),
    packs: (p.packs ?? []).map((k: any) => `${o.lang === 'ar' ? k.label_ar || k.label : k.label}${colon}${paperMoney(m, k.price)}`),
    family: (o.lang === 'ar' ? p.family_name_ar || p.family_name : p.family_name) ?? '',
  }))
  const org = list?.org ?? {}
  const today = list?.today ?? localDay()
  return {
    dir: W.dir,
    lang: o.lang,
    shop: org.name ?? '',
    contact: [[org.address, org.city].filter(Boolean).join(', '), org.phone].filter(Boolean).join(' · '),
    title: W.w('offer.sheet_title'),
    level: o.lang === 'both'
      ? (['fr', 'ar'] as Lang[]).map((l) => translate(l, 'offer.sheet_level', { level: translate(l, `level.${o.level}`) ?? o.level })).join(' · ')
      : W.s('offer.sheet_level', { level: W.s(`level.${o.level}`) }),
    levelMain: W.s('offer.sheet_level', { level: W.s(`level.${o.level}`) }),
    customer: o.customer.trim() ? W.s('offer.sheet_for', { name: o.customer.trim() }) : null,
    dateLine: W.s('offer.sheet_date', { date: paperDate(today) }),
    validLine: o.until ? W.s('offer.valid_until', { date: paperDate(o.until) }) : W.s('offer.valid_on', { date: paperDate(today) }),
    cards,
  }
}

/** The longest WhatsApp text, once its letters are written as a link: a long link is cut by some phones. */
export const WA_MAX = 3500

/** The price list as a short WhatsApp text: the head, one line a product, as many as fit, and how many are left. */
export function sheetText(sheet: Sheet, max = WA_MAX): string {
  const m: Lang = sheet.lang === 'ar' ? 'ar' : 'fr'
  const t = (key: string, vars?: Record<string, string | number>) => translate(m, key, vars) ?? key
  const head = [`*${sheet.shop}*${sheet.contact ? ` · ${sheet.contact}` : ''}`, `${t('offer.sheet_title')} · ${sheet.levelMain} · ${sheet.dateLine}`]
  if (sheet.customer) head.push(sheet.customer)
  const foot = [sheet.validLine]
  const lines = sheet.cards.map((c) => {
    const bits = [`${c.price}${c.from ? ` (${c.from})` : ''}`, ...c.steps, ...c.packs]
    return `• ${c.name}${m === 'fr' ? ' : ' : ': '}${bits.join(' — ')}`
  })
  const size = (s: string) => encodeURIComponent(s).length
  let body: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const left = lines.length - i - 1
    const more = left > 0 ? [t('offer.wa_more', { n: left })] : []
    const next = [...head, '', ...body, lines[i], ...more, '', ...foot].join('\n')
    if (size(next) > max && body.length > 0) break
    body = [...body, lines[i]]
  }
  const left = lines.length - body.length
  return [...head, '', ...body, ...(left > 0 ? [t('offer.wa_more', { n: left })] : []), '', ...foot].join('\n')
}

// ───────── Quotes ─────────
/** A quote as a WhatsApp text, in the customer's language (French or Arabic). */
export function quoteText(q: any, lang: Lang): string {
  const m: Lang = lang === 'ar' ? 'ar' : 'fr'
  const t = (key: string, vars?: Record<string, string | number>) => translate(m, key, vars) ?? key
  const colon = m === 'fr' ? ' : ' : ': '
  const out = [`*${t('offer.title')} ${q.number}* · ${q.seller?.sign ?? q.seller?.name ?? ''}`]
  if (q.customer?.name) out.push(t('offer.sheet_for', { name: q.customer.name }))
  out.push('')
  for (const l of q.lines ?? []) {
    const name = m === 'ar' ? l.label_ar || l.label : l.label
    out.push(`${paperQty(l.qty)} × ${name} (${t(`level.${l.price_level}`)})${colon}${paperMoney(m, l.line_total)}`)
  }
  out.push('')
  if (Number(q.discount) > 0) {
    out.push(`${t('ticket.subtotal')}${colon}${paperMoney(m, q.subtotal)}`)
    out.push(`${t('ticket.discount')}${colon}− ${paperMoney(m, q.discount)}`)
  }
  out.push(`*${t('offer.total_ttc')}${colon}${paperMoney(m, q.total)}*`)
  out.push(t('offer.valid_line', { date: paperDate(q.valid_until) }))
  if (q.note) out.push(q.note)
  return out.join('\n')
}

/** The price of one level, as the database works it out: a missing level falls back to the one above it. */
export function levelPrice(level: Level, detail: number, demi: number | null, gros: number | null): number {
  if (level === 'gros') return Number(gros ?? demi ?? detail)
  if (level === 'demi_gros') return Number(demi ?? detail)
  return Number(detail)
}
/** A product's or a pack's price at a level (a pack with no price of its own: its units at the unit's price). */
export function priceFor(p: any, pack: any | null, level: Level): number {
  const unit = levelPrice(level, Number(p.price_detail), p.price_demi_gros == null ? null : Number(p.price_demi_gros), p.price_gros == null ? null : Number(p.price_gros))
  if (!pack) return unit
  const own = level === 'gros' ? pack.price_gros : level === 'demi_gros' ? pack.price_demi_gros : pack.price_detail
  return own != null ? Number(own) : Math.round(unit * Number(pack.units) * 100) / 100
}
/** The level a quantity earns by itself, from the product's steps. */
export function earnedLevel(p: any, units: number): Level {
  if (p.gros_from != null && units >= Number(p.gros_from)) return 'gros'
  if (p.demi_gros_from != null && units >= Number(p.demi_gros_from)) return 'demi_gros'
  return 'detail'
}

export interface QuoteLine { key: string; product: any; pack: any | null; qty: number; level: Level }
/** The level and price a line takes, with the price by quantity over the whole quote (as save_quote does). */
export function linePrice(l: QuoteLine, all: QuoteLine[]): { level: Level; price: number; earned: boolean } {
  const units = all.filter((x) => x.product.id === l.product.id).reduce((n, x) => n + x.qty * (x.pack ? Number(x.pack.units) : 1), 0)
  const list = priceFor(l.product, l.pack, l.level)
  const auto = earnedLevel(l.product, units)
  if (auto !== l.level) {
    const p = priceFor(l.product, l.pack, auto)
    if (p < list) return { level: auto, price: p, earned: true }
  }
  return { level: l.level, price: list, earned: false }
}

// ───────── A PDF made of pictures ─────────
/**
 * One A4 page per JPEG picture, the picture filling the page. Enough for a price list drawn in the browser
 * (Arabic letters included, since the browser draws them), and read by every phone and PDF reader.
 */
export function pdfFromJpegs(pages: Array<{ bytes: Uint8Array; w: number; h: number }>): Uint8Array {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const offsets: number[] = []
  let at = 0
  const put = (x: string | Uint8Array) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); at += b.length }
  const obj = (n: number, body: string | Array<string | Uint8Array>) => {
    offsets[n] = at
    put(`${n} 0 obj\n`)
    for (const b of Array.isArray(body) ? body : [body]) put(b)
    put('\nendobj\n')
  }
  const W = 595.28, H = 841.89
  put('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>')
  obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`)
  pages.forEach((p, i) => {
    const page = 3 + i * 3, content = page + 1, image = page + 2
    const draw = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`
    obj(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${image} 0 R >> >> /Contents ${content} 0 R >>`)
    obj(content, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`)
    obj(image, [`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>\nstream\n`, p.bytes, '\nendstream'])
  })
  const count = 3 + pages.length * 3
  const xref = at
  put(`xref\n0 ${count}\n0000000000 65535 f \n`)
  for (let n = 1; n < count; n++) put(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`)
  put(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  const out = new Uint8Array(at)
  let i = 0
  for (const b of parts) { out.set(b, i); i += b.length }
  return out
}
