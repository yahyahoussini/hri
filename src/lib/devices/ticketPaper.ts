// A ticket as a receipt printer gets it. Two steps:
//   1. ticketRows(): the ticket as a plain list of rows (pure; the same content as the Ticket on screen);
//   2. drawRows(): the rows drawn on a canvas, one pixel per printer dot, then packed for the printer.
// Drawing — not sending text — is what lets Arabic print on any printer: the browser shapes the letters.
import { packRaster, PAPER_DOTS, type Raster } from './escpos'
import { DeviceError } from './transport'

export type PaperRow =
  | { kind: 'text'; text: string; align: 'center' | 'start'; size: 's' | 'm' | 'l'; bold?: boolean }
  | { kind: 'pair'; left: string; right: string; size: 's' | 'm' | 'l'; bold?: boolean }
  | { kind: 'rule' }
  | { kind: 'gap' }

/** What the rows need from the app's language tools. */
export interface PaperWords {
  t: (key: string, vars?: Record<string, string | number>) => string
  money: (n: number, withUnit?: boolean) => string
  qty: (n: number) => string
  date: (iso: string, withTime?: boolean) => string
  dir: 'ltr' | 'rtl'
  lang: string
}

/** The lines of a sale's ticket, top to bottom. */
export function ticketRows(sale: any, w: PaperWords): PaperRow[] {
  const colon = w.lang === 'fr' ? ' : ' : ': '
  const rows: PaperRow[] = []
  const text = (s: string | null | undefined, size: 's' | 'm' | 'l' = 'm', bold = false, align: 'center' | 'start' = 'center') => { if (s) rows.push({ kind: 'text', text: s, align, size, bold }) }
  const pair = (left: string, right: string, size: 's' | 'm' | 'l' = 'm', bold = false) => rows.push({ kind: 'pair', left, right, size, bold })

  text(sale.org?.name, 'l', true)
  text(sale.org?.address, 's')
  text([sale.store?.city ?? sale.org?.city, sale.org?.phone].filter(Boolean).join(' · '), 's')
  if (sale.org?.ice) text(`ICE ${sale.org.ice}`, 's')
  rows.push({ kind: 'rule' })
  pair(sale.ticket_code, w.date(sale.created_at, true), 'm', true)
  pair(`${w.t('ticket.cashier')}${colon}${sale.cashier_name ?? '—'}`, w.t(`level.${sale.price_level}`), 's')
  if (sale.customer) text(`${w.t('ticket.customer')}${colon}${sale.customer.name}`, 'm', true, 'start')
  if (sale.status === 'voided') text(`*** ${w.t('ticket.voided')} ***`, 'm', true)
  rows.push({ kind: 'rule' })
  for (const l of sale.lines ?? []) {
    pair(l.label, w.money(l.line_total, false), 'm', true)
    text(`${w.qty(l.qty)} × ${w.money(l.unit_price, false)}`, 's', false, 'start')
    if (l.promo_id && Number(l.promo_saving) > 0) text(w.t('promo.ticket_line', { name: l.promo_name ?? '', amount: w.money(l.promo_saving) }), 's', true, 'start')
  }
  rows.push({ kind: 'rule' })
  if (sale.discount_total > 0 || sale.points_used > 0) pair(w.t('ticket.subtotal'), w.money(sale.subtotal))
  if (sale.discount_total > 0) pair(w.t('ticket.discount'), `− ${w.money(sale.discount_total)}`)
  if (sale.points_used > 0) pair(w.t('promo.ticket_points_row', { n: sale.points_used }), `− ${w.money(sale.points_value)}`)
  pair(w.t('ticket.total'), w.money(sale.total), 'l', true)
  if (sale.promo_saving > 0) pair(w.t('promo.ticket_saving'), w.money(sale.promo_saving), 'm', true)
  if (sale.vat_subject !== false) pair(w.t('ticket.vat_included'), w.money(sale.vat_total), 's')
  for (const p of sale.payments ?? []) {
    pair(w.t(`method.${p.method}`) + (p.cheque ? ` n° ${p.cheque.number}` : ''), w.money(p.amount))
    if (p.reference) text(`${w.t('pay.reference')}${colon}${p.reference}`, 's', false, 'start')
  }
  // Part of the cash handed over went on the customer's older credit: same visit, same paper.
  const v = sale.versement
  if (v) {
    pair(w.t('tillfast.paper_versement'), w.money(v.amount), 'm', true)
    pair(w.t('acct.balance_before'), w.money(v.balance_before), 's')
    pair(w.t('acct.balance_after'), w.money(v.balance_after), 's', true)
    text(`${w.t('acct.receipt_title')} ${v.receipt_code}`, 's', false, 'start')
  }
  if (sale.change_given > 0 || v) {
    const cash = (sale.payments ?? []).filter((p: any) => p.method === 'cash').reduce((n: number, p: any) => n + Number(p.amount), 0)
    pair(w.t('ticket.received'), w.money(Math.round((cash + Number(sale.change_given) + Number(v?.amount ?? 0)) * 100) / 100))
    if (sale.change_given > 0) pair(w.t('ticket.change'), w.money(sale.change_given), 'm', true)
  }
  // Who approved a discount or a price stays on the screen and in the journal: not on the customer's paper.
  if (sale.credit_amount > 0) pair(w.t('ticket.on_credit'), w.money(sale.credit_amount), 'm', true)
  if (sale.customer && sale.credit_amount > 0) pair(w.t('ticket.balance_after'), w.money(sale.customer.balance), 's')
  if (sale.points_balance != null) pair(w.t('promo.ticket_points_earned', { n: sale.points_earned ?? 0 }), w.t('promo.ticket_points_card', { n: sale.points_balance }), 's')
  if (sale.invoice?.number) text(`${w.t('invoice.title')} ${sale.invoice.number}`, 's', false, 'start')
  rows.push({ kind: 'gap' })
  text(sale.org?.ticket_footer || w.t('ticket.thanks'), 's')
  return rows
}

/** A short page to check a printer: both alphabets, the width of the roll, a ruler. */
export function testRows(shop: string, paper: 80 | 58, w: PaperWords): PaperRow[] {
  return [
    { kind: 'text', text: shop, align: 'center', size: 'l', bold: true },
    { kind: 'text', text: w.t('devices.test_line'), align: 'center', size: 'm' },
    { kind: 'text', text: 'Français · العربية · English', align: 'center', size: 'm' },
    { kind: 'rule' },
    { kind: 'pair', left: w.t('devices.paper'), right: `${paper} mm`, size: 'm', bold: true },
    { kind: 'pair', left: w.t('common.date'), right: w.date(new Date().toISOString(), true), size: 'm' },
    { kind: 'pair', left: w.t('ticket.total'), right: w.money(1234.5), size: 'l', bold: true },
    { kind: 'rule' },
    { kind: 'text', text: '|....:....|....:....|....:....|', align: 'center', size: 's' },
    { kind: 'gap' },
  ]
}

const SIZES: Record<80 | 58, Record<'s' | 'm' | 'l', number>> = { 80: { s: 21, m: 25, l: 36 }, 58: { s: 19, m: 22, l: 30 } }

/** Draws the rows on a canvas as wide as the roll and packs the picture for the printer. Needs a real browser. */
export function drawRows(rows: PaperRow[], paper: 80 | 58, dir: 'ltr' | 'rtl'): Raster {
  const width = PAPER_DOTS[paper]
  const pad = 8
  const canvas = globalThis.document?.createElement('canvas')
  const probe = canvas?.getContext?.('2d') ?? null
  if (!canvas || !probe) throw new DeviceError('no_canvas')
  const font = (size: 's' | 'm' | 'l', bold?: boolean) => `${bold ? '700' : '500'} ${SIZES[paper][size]}px "Noto Sans Arabic", "Segoe UI", Tahoma, Arial, sans-serif`
  const lineH = (size: 's' | 'm' | 'l') => Math.round(SIZES[paper][size] * 1.32)
  const wrap = (ctx: CanvasRenderingContext2D, text: string, max: number): string[] => {
    const out: string[] = []
    let line = ''
    for (const word of text.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word
      if (line && ctx.measureText(next).width > max) { out.push(line); line = word } else line = next
    }
    if (line) out.push(line)
    return out.length ? out : ['']
  }
  // First pass on the probe: how tall the ticket is.
  interface Placed { y: number; draw: (ctx: CanvasRenderingContext2D) => void }
  const placed: Placed[] = []
  let y = pad
  const startX = dir === 'rtl' ? width - pad : pad
  const endX = dir === 'rtl' ? pad : width - pad
  for (const row of rows) {
    if (row.kind === 'gap') { y += 14; continue }
    if (row.kind === 'rule') {
      const at = y + 7
      placed.push({ y: at, draw: (ctx) => { for (let x = pad; x < width - pad; x += 10) ctx.fillRect(x, at, 6, 2) } })
      y += 16
      continue
    }
    probe.font = font(row.size, row.bold)
    const h = lineH(row.size)
    if (row.kind === 'text') {
      for (const part of wrap(probe, row.text, width - 2 * pad)) {
        const at = y
        placed.push({ y: at, draw: (ctx) => {
          ctx.font = font(row.size, row.bold)
          ctx.textAlign = row.align === 'center' ? 'center' : 'start'
          ctx.fillText(part, row.align === 'center' ? width / 2 : startX, at + h * 0.78)
        } })
        y += h
      }
      continue
    }
    const rightW = Math.ceil(probe.measureText(row.right).width)
    const parts = wrap(probe, row.left, Math.max(width - 2 * pad - rightW - 14, width * 0.4))
    parts.forEach((part, i) => {
      const at = y
      placed.push({ y: at, draw: (ctx) => {
        ctx.font = font(row.size, row.bold)
        ctx.textAlign = 'start'
        ctx.fillText(part, startX, at + h * 0.78)
        if (i === 0) { ctx.textAlign = 'end'; ctx.fillText(row.right, endX, at + h * 0.78) }
      } })
      y += h
    })
  }
  const height = y + pad
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new DeviceError('no_canvas')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = '#000'
  ctx.direction = dir
  ctx.textBaseline = 'alphabetic'
  for (const p of placed) p.draw(ctx)
  return packRaster(ctx.getImageData(0, 0, width, height).data, width, height)
}
