// The words of an order to a supplier, outside React: the short text WhatsApp gets, and how a line's quantity is
// said (packs and units). The text is in French, or in Arabic when the screen is in Arabic: the language a
// Moroccan supplier reads, as for quotes.
import { translate } from '../../lib/i18n'
import type { Lang } from '../../lib/types'
import { paperDate, paperMoney, paperQty } from '../offers/model'

export interface OrderLineText {
  name: string; name_ar?: string | null; unit?: string | null
  qty: number | string; packs?: number | string | null; pack_label?: string | null; pack_label_ar?: string | null
  amount?: number | string | null
}

/** "5 × Carton ×12 (60)", or "12", or "2,5 kg": what the supplier is asked for, in packs when the line is by the pack. */
export function orderQtyText(l: OrderLineText, lang: Lang): string {
  const t = (key: string) => translate(lang, key) ?? key
  const units = `${paperQty(l.qty)}${l.unit && l.unit !== 'piece' ? ` ${t(`unit.${l.unit}`)}` : ''}`
  if (l.packs != null && Number(l.packs) > 0 && l.pack_label) {
    const pack = lang === 'ar' ? l.pack_label_ar || l.pack_label : l.pack_label
    return `${paperQty(l.packs)} × ${pack} (${units})`
  }
  return units
}

/** The order as a short WhatsApp message. Prices only when the switch says so. */
export function orderText(o: any, screenLang: Lang, prices: boolean): string {
  const m: Lang = screenLang === 'ar' ? 'ar' : 'fr'
  const t = (key: string, vars?: Record<string, string | number>) => translate(m, key, vars) ?? key
  const colon = m === 'fr' ? ' : ' : ': '
  const shop = [o.shop?.name, o.shop?.phone].filter(Boolean).join(' · ')
  const out = [`*${t('reorder.paper_title')} ${o.number}*`]
  if (shop) out.push(shop)
  if (o.supplier?.name) out.push(t('reorder.wa_for', { name: o.supplier.name }))
  if (o.wanted_date) out.push(t('reorder.wa_wanted', { date: paperDate(o.wanted_date) }))
  out.push('')
  for (const l of o.lines ?? []) {
    const name = m === 'ar' ? l.name_ar || l.name : l.name
    const code = l.supplier_ref || null
    out.push(`• ${name}${code ? ` [${code}]` : ''}${colon}${orderQtyText(l, m)}${prices ? ` — ${paperMoney(m, l.amount)}` : ''}`)
  }
  out.push('')
  if (prices) out.push(`*${t('reorder.total_estimate')}${colon}${paperMoney(m, o.total)}*`)
  if (o.note) out.push(o.note)
  out.push(t('reorder.wa_thanks'))
  return out.join('\n')
}
