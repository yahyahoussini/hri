// Tickets › Devis: quotes for a customer, numbered DV-2026-0001, printed on A4 (or saved as PDF), sent by a
// WhatsApp link the reader opens, marked sent, accepted or refused, and turned into a sale at the till.
// The owner and the gérant make and change them; a caissier sees them and, when the shop allows it, cashes
// the accepted ones. The database checks every step (see 20261213000200_offers.sql).
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, FilePlus2, FileSignature, MessageCircle, Pencil, Printer, Search, ShoppingCart, Trash2, X } from 'lucide-react'
import { newId, rpc } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { useSession } from '../../lib/session'
import type { Level } from '../../lib/types'
import { Badge, Button, Card, Empty, Field, Modal, Note, PageHead, Refused, Seg, Spinner, cx, useAction, useLoad, useToast } from '../../ui/kit'
import { hasPhone } from '../customers/text'
import { waLink } from '../reports/text'
import { handToTill } from './handover'
import { LEVELS, addDays, linePrice, localDay, priceFor, quoteText, type QuoteLine } from './model'
import { OfferPrint, QuoteSheet, usePaperPrint } from './paper'
import { HelpButton } from '../../ui/Help'

type State = 'draft' | 'sent' | 'accepted' | 'refused' | 'expired' | 'sold'
const TONES: Record<State, 'neutral' | 'brand' | 'ok' | 'bad' | 'warn'> = { draft: 'neutral', sent: 'brand', accepted: 'ok', refused: 'bad', expired: 'warn', sold: 'ok' }
const FILTERS = ['all', 'waiting', 'draft', 'sent', 'accepted', 'sold', 'expired', 'refused'] as const
type Filter = (typeof FILTERS)[number]

export function StateBadge({ state }: { state: State }) {
  const { t } = useI18n()
  return <Badge tone={TONES[state] ?? 'neutral'}>{t(`offer.state.${state}`)}</Badge>
}

/** May this person cash this quote now? (The database says the same, in plain words, if not.) */
function canSell(can: (p: string) => boolean, q: { state: State; status: string }) {
  if (!can('quotes.sell')) return false
  if (q.state === 'accepted') return true
  return can('quotes.manage') && (q.state === 'draft' || q.state === 'sent')
}

export function QuotesTab({ tabs }: { tabs: ReactNode }) {
  const { t, money, date } = useI18n()
  const s = useSession()
  const manage = s.can('quotes.manage')
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const list = useLoad(() => rpc('list_quotes', { p_org: s.org, p_filter: { q: q.trim() || null, state: filter === 'all' ? null : filter } }), [s.org, q, filter])
  const [open, setOpen] = useState<string | null>(null)
  const [edit, setEdit] = useState<null | { id: string | null }>(null)
  const rows: any[] = list.data ?? []
  return (
    <div>
      <PageHead kicker={t('tickets.kicker')} title={t('offer.quotes_title')} sub={manage ? t('offer.quotes_sub') : t('offer.quotes_sub_till')} help={<HelpButton id="tickets.quotes" />} actions={tabs} />
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
          <input className="input ps-9" value={q} placeholder={t('offer.search')} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="input w-auto" aria-label={t('offer.filter')} value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
          {FILTERS.map((f) => <option key={f} value={f}>{f === 'all' ? t('offer.filter_all') : f === 'waiting' ? t('offer.filter_waiting') : t(`offer.state.${f}`)}</option>)}
        </select>
        {manage && <Button icon={<FilePlus2 className="h-4 w-4" />} onClick={() => setEdit({ id: null })}>{t('offer.new')}</Button>}
      </div>
      <Card className="overflow-hidden">
        {list.error ? <Refused error={list.error} /> : list.loading && !list.data ? <Spinner /> : rows.length === 0 ? (
          <Empty icon={<FileSignature className="h-5 w-5" />} title={t('offer.none')} sub={manage ? t('offer.none_sub') : undefined} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px]">
              <thead><tr>
                <th className="th">{t('offer.number')}</th><th className="th">{t('common.date')}</th><th className="th">{t('ticket.customer')}</th>
                <th className="th">{t('offer.valid_col')}</th><th className="th">{t('offer.state_col')}</th><th className="th text-end">{t('ticket.total')}</th>
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} data-quote={r.number} className="row cursor-pointer hover:bg-brand-tint/40" onClick={() => setOpen(r.id)}>
                    <td className="td num font-bold" dir="ltr">{r.number}</td>
                    <td className="td num text-body">{date(r.created_at)}</td>
                    <td className="td">{r.customer_name}</td>
                    <td className="td num text-body">{date(r.valid_until)}</td>
                    <td className="td"><span className="flex flex-wrap gap-1"><StateBadge state={r.state} />
                      {r.sale_code && <Badge><span className="num" dir="ltr">{r.sale_code}</span></Badge>}</span></td>
                    <td className="td num text-end font-bold">{money(r.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {open && !edit && <QuoteModal id={open} onClose={() => setOpen(null)} onChanged={list.reload} onEdit={() => setEdit({ id: open })} />}
      {edit && <QuoteEditor id={edit.id} onClose={() => setEdit(null)} onSaved={(id) => { setEdit(null); setOpen(id); list.reload() }} />}
    </div>
  )
}

// ───────── One quote: its paper, its state, what can be done with it ─────────
function QuoteModal({ id, onClose, onChanged, onEdit }: { id: string; onClose: () => void; onChanged: () => void; onEdit: () => void }) {
  const { t, lang, date } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const load = useLoad(() => rpc('get_quote', { p_org: s.org, p_quote: id }), [s.org, id])
  const [selling, setSelling] = useState(false)
  usePaperPrint()
  const q = load.data
  const manage = s.can('quotes.manage')
  const setStatus = (status: string) => run(async () => {
    await rpc('set_quote_status', { p_org: s.org, p_quote: id, p_status: status })
    load.reload()
    onChanged()
  }, t('offer.saved'))
  if (selling && q) return <TransformDialog quote={q} onClose={() => setSelling(false)} />
  const state = q?.state as State | undefined
  const open = state === 'draft' || state === 'sent'
  const text = q ? quoteText(q, lang) : ''
  return (
    <Modal wide title={q ? `${t('offer.title')} ${q.number}` : t('offer.title')} sub={q ? <StateBadge state={q.state} /> : undefined} onClose={onClose}
      footer={q && (
        <div className="flex w-full flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" icon={<Printer className="h-4 w-4" />} onClick={() => window.print()}>{t('offer.print')}</Button>
          <a href={waLink(hasPhone(q.customer?.phone) ? q.customer.phone : '', text)} target="_blank" rel="noopener noreferrer" data-testid="quote-wa"
            className="inline-flex items-center justify-center gap-2 rounded-btn bg-brand-tint px-3 py-1.5 text-[13px] font-bold text-brand hover:bg-brand-lav/60">
            <MessageCircle className="h-4 w-4" />{t('offer.whatsapp')}
          </a>
          {manage && state === 'draft' && <Button variant="soft" size="sm" busy={busy} onClick={() => setStatus('sent')}>{t('offer.mark_sent')}</Button>}
          {manage && open && <Button variant="soft" size="sm" busy={busy} icon={<Check className="h-4 w-4" />} onClick={() => setStatus('accepted')}>{t('offer.mark_accepted')}</Button>}
          {manage && (open || state === 'accepted') && <Button variant="ghost" size="sm" busy={busy} icon={<X className="h-4 w-4" />} onClick={() => setStatus('refused')}>{t('offer.mark_refused')}</Button>}
          {manage && state !== 'sold' && <Button variant="ghost" size="sm" icon={<Pencil className="h-4 w-4" />} onClick={onEdit}>{t('offer.edit')}</Button>}
          <span className="flex-1" />
          {canSell(s.can, q) && <Button size="sm" icon={<ShoppingCart className="h-4 w-4" />} onClick={() => setSelling(true)}>{t('offer.to_sale')}</Button>}
        </div>
      )}>
      {load.error ? <Refused error={load.error} /> : !q ? <Spinner /> : (
        <div className="space-y-3">
          {state === 'sold' && <Note tone="ok">{t('offer.sold_note', { ticket: q.sale?.code ?? '—', date: date(q.sale?.at, true) })}</Note>}
          {state === 'expired' && <Note tone="warn">{t('offer.expired_note')}</Note>}
          {state === 'refused' && <Note tone="warn">{t('offer.refused_note')}</Note>}
          {!s.can('quotes.sell') && state === 'accepted' && <Note tone="brand">{t('offer.sell_not_allowed')}</Note>}
          {s.can('quotes.sell') && !manage && open && <Note tone="brand">{t('offer.wait_accept')}</Note>}
          <div className="overflow-x-auto"><QuoteSheet q={q} /></div>
          <OfferPrint><QuoteSheet q={q} /></OfferPrint>
        </div>
      )}
    </Modal>
  )
}

// ───────── Turning a quote into the till's ticket ─────────
function TransformDialog({ quote, onClose }: { quote: any; onClose: () => void }) {
  const { t, money, nm, qty } = useI18n()
  const s = useSession()
  const load = useLoad(() => rpc('quote_for_till', { p_org: s.org, p_quote: quote.id }), [s.org, quote.id])
  // For each line whose price changed since the quote: keep the quoted price (true) or take today's.
  const [keep, setKeep] = useState<Record<string, boolean>>({})
  const d = load.data
  const lines: any[] = d?.lines ?? []
  const changed = lines.filter((l) => l.available && Number(l.today_price) !== Number(l.unit_price))
  const missing = lines.filter((l) => !l.available)
  const kept = (l: any) => keep[l.id] ?? true
  const keepsOther = changed.some((l) => kept(l))
  const go = () => {
    const base: Level = (d.customer?.price_level as Level) ?? 'detail'
    handToTill({
      quote: { id: d.id, number: d.number },
      customer: d.customer?.id ? { id: d.customer.id, name: d.customer.name, price_level: d.customer.price_level, phone: d.customer.phone } : null,
      discount: Number(d.discount) > 0 ? String(Number(d.discount)) : '',
      lines: lines.filter((l) => l.available).map((l) => ({
        product_id: l.product_id, packaging_id: l.packaging_id, qty: Number(l.qty),
        level: l.price_level === base ? null : l.price_level,
        price: Number(l.today_price) !== Number(l.unit_price) && kept(l) ? Number(l.unit_price) : null,
      })),
    })
    s.go('till')
  }
  const name = (l: any) => nm({ name: l.label, name_ar: l.label_ar })
  return (
    <Modal title={t('offer.to_sale_title', { number: quote.number })} sub={quote.customer?.name} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        {d && <Button icon={<ShoppingCart className="h-4 w-4" />} disabled={lines.length === missing.length} onClick={go}>{t('offer.to_till')}</Button>}
      </>}>
      {load.error ? <Refused error={load.error} /> : !d ? <Spinner /> : (
        <div className="space-y-3" data-testid="quote-transform">
          <p className="text-[13.5px] text-body">{t('offer.to_sale_sub')}</p>
          {!s.register && <Note tone="warn">{t('offer.no_register')}</Note>}
          {changed.length > 0 && <Note tone="warn">{t('offer.prices_changed')}</Note>}
          <ul className="divide-y divide-line rounded-btn border border-line">
            {lines.map((l) => {
              const diff = l.available && Number(l.today_price) !== Number(l.unit_price)
              return (
                <li key={l.id} data-transform-line={l.label} className={cx('px-3 py-2', diff && 'bg-warn-tint/40', !l.available && 'opacity-60')}>
                  <div className="flex items-baseline justify-between gap-2 text-[13.5px]">
                    <span className="min-w-0 font-bold text-ink">{qty(l.qty)} × {name(l)} <span className="font-semibold text-body">· {t(`level.${l.price_level}`)}</span></span>
                    <span className="num whitespace-nowrap font-bold">{money(l.unit_price)}</span>
                  </div>
                  {!l.available && <div className="text-[12.5px] font-bold text-bad">{t('offer.line_gone')}</div>}
                  {diff && (
                    <div role="radiogroup" aria-label={name(l)} className="mt-1.5 grid grid-cols-2 gap-1.5">
                      {[true, false].map((k) => (
                        <button key={String(k)} type="button" role="radio" aria-checked={kept(l) === k} data-keep={k ? 'quoted' : 'today'}
                          onClick={() => setKeep((x) => ({ ...x, [l.id]: k }))}
                          className={cx('rounded-btn px-2 py-1.5 text-[12.5px] font-bold', kept(l) === k ? 'bg-brand text-white' : 'border border-line bg-white text-body hover:border-brand')}>
                          {k ? t('offer.keep_quoted', { price: money(l.unit_price) }) : t('offer.take_today', { price: money(l.today_price) })}
                        </button>
                      ))}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
          {keepsOther && !s.can('sales.price_override') && <Note tone="brand">{t('offer.keep_needs_pin')}</Note>}
          {missing.length > 0 && <Note tone="warn">{t('offer.lines_gone', { n: missing.length })}</Note>}
        </div>
      )}
    </Modal>
  )
}

// ───────── Making or changing a quote ─────────
function QuoteEditor({ id, onClose, onSaved }: { id: string | null; onClose: () => void; onSaved: (id: string) => void }) {
  const { t, money, nm, qty } = useI18n()
  const s = useSession()
  const toast = useToast()
  const { busy, run } = useAction()
  const seeCustomers = s.can('customers.view')
  const catalog = useLoad(() => rpc('list_products', { p_org: s.org, p_include_inactive: false }), [s.org])
  const existing = useLoad(() => (id ? rpc('get_quote', { p_org: s.org, p_quote: id }) : Promise.resolve(null)), [s.org, id])
  const products: any[] = catalog.data ?? []
  const clientId = useRef(newId())
  const [mode, setMode] = useState<'card' | 'typed'>(seeCustomers ? 'card' : 'typed')
  const [customer, setCustomer] = useState<any | null>(null)
  const [who, setWho] = useState('')
  const [typed, setTyped] = useState({ name: '', phone: '' })
  const [lines, setLines] = useState<QuoteLine[]>([])
  const [find, setFind] = useState('')
  const [discount, setDiscount] = useState('')
  const [until, setUntil] = useState(addDays(localDay(), 15))
  const [note, setNote] = useState('')
  const [reprice, setReprice] = useState(false)
  const [ready, setReady] = useState(!id)
  // The prices the quote was made at, kept for the lines that stay as they were (as save_quote keeps them).
  const [old, setOld] = useState<Map<string, number>>(new Map())

  // Filling the form from the quote being changed, once the products are known.
  if (!ready && existing.data && catalog.data) {
    const q = existing.data
    const next: QuoteLine[] = []
    for (const l of q.lines ?? []) {
      const p = products.find((x) => x.id === l.product_id)
      if (!p) continue
      const pack = l.packaging_id ? (p.packagings ?? []).find((k: any) => k.id === l.packaging_id) ?? null : null
      if (l.packaging_id && !pack) continue
      next.push({ key: newId(), product: p, pack, qty: Number(l.qty), level: l.price_level })
    }
    setLines(next)
    setOld(new Map((q.lines ?? []).map((l: any) => [`${l.product_id}|${l.packaging_id ?? ''}|${l.price_level}`, Number(l.unit_price)])))
    if (q.customer?.id) { setMode('card'); setCustomer({ id: q.customer.id, name: q.customer.name, phone: q.customer.phone, price_level: q.customer.price_level }) }
    else { setMode('typed'); setTyped({ name: q.customer?.name ?? '', phone: q.customer?.phone ?? '' }) }
    setDiscount(Number(q.discount) > 0 ? String(Number(q.discount)) : '')
    setUntil(q.valid_until)
    setNote(q.note ?? '')
    setReady(true)
  }

  const found = useLoad(() => (seeCustomers && mode === 'card' && !customer && who.trim().length >= 2
    ? rpc('list_customers', { p_org: s.org, p_search: who.trim() }) : Promise.resolve([])), [s.org, who, mode, customer?.id])
  const needle = find.trim().toLowerCase()
  const matches = needle ? products.filter((p) => p.name.toLowerCase().includes(needle) || (p.name_ar ?? '').includes(find.trim()) || (p.barcodes ?? []).includes(find.trim())).slice(0, 8) : []
  const baseLevel: Level = (mode === 'card' && customer?.price_level) || 'detail'
  const add = (p: any) => { setLines((x) => [...x, { key: newId(), product: p, pack: null, qty: 1, level: baseLevel }]); setFind('') }
  const patch = (key: string, v: Partial<QuoteLine>) => setLines((x) => x.map((l) => (l.key === key ? { ...l, ...v } : l)))

  const priced = useMemo(() => lines.map((l) => {
    const r = linePrice(l, lines)
    const was = reprice || !id ? undefined : old.get(`${l.product.id}|${l.pack?.id ?? ''}|${r.level}`)
    const price = was ?? r.price
    return { ...l, ...r, price, total: Math.round(l.qty * price * 100) / 100, kept: was !== undefined && was !== r.price }
  }), [lines, reprice, old, id])
  const sub = Math.round(priced.reduce((n, l) => n + l.total, 0) * 100) / 100
  const disc = Number(discount.replace(',', '.')) || 0
  const total = Math.max(0, Math.round((sub - disc) * 100) / 100)

  const save = () => run(async () => {
    if (lines.length === 0) { toast(t('err.empty_quote'), 'bad'); return }
    const r = await rpc('save_quote', { p_org: s.org, p_quote: {
      ...(id ? { id } : { client_uuid: clientId.current }),
      ...(mode === 'card' && customer ? { customer_id: customer.id } : { customer_name: typed.name.trim(), customer_phone: typed.phone.trim() || null }),
      valid_until: until, discount: disc, note: note.trim() || null, reprice,
      lines: lines.map((l) => ({ product_id: l.product.id, packaging_id: l.pack?.id ?? null, qty: l.qty, price_level: l.level })),
    } })
    onSaved(r.id)
  }, t('offer.saved'))

  return (
    <Modal wide title={id ? t('offer.edit_title', { number: existing.data?.number ?? '' }) : t('offer.new')} onClose={onClose}
      footer={<>
        <span className="me-auto text-[14px] font-extrabold text-ink" data-testid="quote-editor-total">{t(s.m.settings.vat_subject === false ? 'invoice.total_plain' : 'offer.total_ttc')} : <span className="num">{money(total)}</span></span>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!ready || lines.length === 0} onClick={save}>{t('offer.save')}</Button>
      </>}>
      {catalog.error ? <Refused error={catalog.error} /> : existing.error ? <Refused error={existing.error} /> : !ready || !catalog.data ? <Spinner /> : (
        <div className="space-y-4" data-testid="quote-editor">
          {/* The customer: a card of the shop, or a name typed for someone without one. */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] font-extrabold text-ink">{t('ticket.customer')}</span>
              {seeCustomers && <Seg value={mode} onChange={setMode} options={[{ value: 'card', label: t('offer.customer_card') }, { value: 'typed', label: t('offer.customer_typed') }]} />}
            </div>
            {mode === 'card' ? (customer ? (
              <div className="flex items-center justify-between gap-2 rounded-btn border border-brand bg-brand-tint/40 px-3 py-2">
                <span className="min-w-0"><span className="block truncate font-bold text-ink" data-testid="quote-customer">{customer.name}</span>
                  {customer.price_level && <span className="text-[12.5px] text-body">{t('offer.customer_level', { level: t(`level.${customer.price_level}`) })}</span>}</span>
                <Button variant="ghost" size="sm" onClick={() => { setCustomer(null); setWho('') }}>{t('offer.change')}</Button>
              </div>
            ) : (
              <div className="space-y-1.5">
                <input className="input" value={who} placeholder={t('offer.customer_search')} aria-label={t('offer.customer_search')} onChange={(e) => setWho(e.target.value)} />
                <div className="flex flex-wrap gap-1.5">
                  {((found.data ?? []) as any[]).slice(0, 6).map((c) => (
                    <button key={c.id} type="button" className="rounded-full border border-line bg-white px-3 py-1 text-[13px] font-bold text-ink hover:border-brand hover:text-brand"
                      onClick={() => setCustomer(c)}>{c.name}</button>
                  ))}
                </div>
              </div>
            )) : (
              <div className="grid gap-2 sm:grid-cols-2">
                <Field label={t('offer.customer_name')}><input className="input" value={typed.name} maxLength={120} onChange={(e) => setTyped((x) => ({ ...x, name: e.target.value }))} /></Field>
                <Field label={t('common.phone')}><input className="input" dir="ltr" inputMode="tel" value={typed.phone} maxLength={30} onChange={(e) => setTyped((x) => ({ ...x, phone: e.target.value }))} /></Field>
              </div>
            )}
          </div>

          {/* The lines: each with its pack, its quantity and its price level, one tap as at the till. */}
          <div className="space-y-2">
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
              <input className="input ps-9" value={find} placeholder={t('offer.add_product')} aria-label={t('offer.add_product')} onChange={(e) => setFind(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && matches[0]) { e.preventDefault(); add(matches[0]) } }} />
            </div>
            {matches.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {matches.map((p) => (
                  <button key={p.id} type="button" className="rounded-full border border-line bg-white px-3 py-1 text-[13px] font-bold text-ink hover:border-brand hover:text-brand" onClick={() => add(p)}>+ {nm(p)}</button>
                ))}
              </div>
            )}
            {lines.length === 0 ? <p className="rounded-btn bg-panel px-3 py-4 text-center text-[13px] text-body">{t('offer.no_lines')}</p> : (
              <ul className="divide-y divide-line rounded-btn border border-line">
                {priced.map((l) => (
                  <li key={l.key} data-quote-line={l.product.name} className="space-y-1.5 px-3 py-2">
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0 font-bold text-ink">{nm(l.product)}</span>
                      <span className="num whitespace-nowrap font-extrabold text-ink" data-line-total>{money(l.total)}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {(l.product.packagings ?? []).length > 0 && (
                        <select className="input h-9 w-auto py-1 text-[13px]" aria-label={t('offer.pack')} value={l.pack?.id ?? ''}
                          onChange={(e) => patch(l.key, { pack: (l.product.packagings ?? []).find((k: any) => k.id === e.target.value) ?? null, qty: Math.max(1, Math.floor(l.qty)) })}>
                          <option value="">{t(`unit.${l.product.unit || 'piece'}`)}</option>
                          {(l.product.packagings ?? []).map((k: any) => <option key={k.id} value={k.id}>{nm(k)} ×{qty(k.units)}</option>)}
                        </select>
                      )}
                      <input className="input num h-9 w-20 py-1 text-center" dir="ltr" inputMode="decimal" aria-label={t('stock.qty')} value={String(l.qty)}
                        onChange={(e) => {
                          const v = Number(e.target.value.replace(',', '.'))
                          if (!Number.isNaN(v) && v >= 0) patch(l.key, { qty: l.product.sold_by_weight && !l.pack ? Math.round(v * 1000) / 1000 : Math.floor(v) })
                        }} />
                      <span className="num text-[12.5px] text-body">× {money(l.price)}</span>
                      {l.earned && <Badge tone="ok">{t('till.step_earned', { level: t(`level.${l.level}`) })}</Badge>}
                      {l.kept && <Badge tone="warn">{t('offer.price_kept')}</Badge>}
                      <button type="button" className="ms-auto rounded-btn p-1.5 text-mute hover:bg-bad-tint hover:text-bad" aria-label={t('common.remove')}
                        onClick={() => setLines((x) => x.filter((y) => y.key !== l.key))}><Trash2 className="h-4 w-4" /></button>
                    </div>
                    <div role="radiogroup" aria-label={t('till.line_level')} className="grid grid-cols-3 gap-1.5">
                      {LEVELS.map((v) => {
                        const mine = lines.find((x) => x.key === l.key)!.level === v
                        return (
                          <button key={v} type="button" role="radio" aria-checked={mine} aria-label={t(`level.${v}`)} data-level={v} onClick={() => patch(l.key, { level: v })}
                            className={cx('flex h-11 min-w-0 flex-col items-center justify-center rounded-btn px-1 leading-tight transition-colors',
                              mine ? 'bg-brand text-white' : 'border border-line bg-white text-body hover:border-brand hover:text-brand')}>
                            <span className="max-w-full truncate text-[11.5px] font-bold">{t(`level.${v}`)}</span>
                            <span className="num text-[13.5px] font-extrabold" dir="ltr">{money(priceFor(l.product, l.pack, v), false)}</span>
                          </button>
                        )
                      })}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('ticket.discount')}><input className="input num" dir="ltr" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value.replace(',', '.'))} placeholder="0" /></Field>
            <Field label={t('offer.valid_until_field')}><input type="date" className="input" dir="ltr" required value={until} onChange={(e) => setUntil(e.target.value)} /></Field>
            <div className="self-end rounded-btn bg-panel px-3 py-2 text-[13px]">
              <div className="flex justify-between gap-2"><span>{t('ticket.subtotal')}</span><span className="num font-bold">{money(sub)}</span></div>
              {disc > 0 && <div className="flex justify-between gap-2"><span>{t('ticket.discount')}</span><span className="num font-bold">− {money(disc)}</span></div>}
            </div>
          </div>
          <Field label={t('common.note')} hint={t('offer.note_hint')}>
            <textarea className="input min-h-[64px]" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          {id && (
            <label className="flex items-center gap-2 text-[13px] font-bold text-body">
              <input type="checkbox" className="h-4 w-4" checked={reprice} onChange={(e) => setReprice(e.target.checked)} />
              {t('offer.reprice')}
            </label>
          )}
        </div>
      )}
    </Modal>
  )
}
