// La caisse: pick products, choose the customer (which sets the price level:
// détail, demi-gros or gros), take the payment, hand over the ticket.
// The till never decides a price or a right on its own; the back end does.
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownLeft, Banknote, CreditCard, HandCoins, Landmark, Lock, Minus, Plus, Printer, ScanBarcode, Search, ShoppingCart, Trash2, UserRound, Wallet, X } from 'lucide-react'
import { newId, rpc } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { useSession } from '../lib/session'
import type { CatalogProduct, Level } from '../lib/types'
import { useApproval } from '../ui/Approval'
import { TicketView } from '../ui/Ticket'
import { Badge, Button, Card, Empty, Field, Modal, Note, PageHead, Refused, Seg, Spinner, WindowCard, cx, useAction, useLoad } from '../ui/kit'

type Pack = CatalogProduct['packagings'][number]
interface Line { key: string; product: CatalogProduct; pack: Pack | null; qty: number; price: number | null }
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

export default function Till() {
  const { t } = useI18n()
  const s = useSession()
  const reg = s.register
  if (!reg) return <Empty icon={<Wallet className="h-5 w-5" />} title={t('till.no_register')} />
  if (!reg.open_session) return <OpenTill />
  return <Selling />
}

// ───────── Opening the till ─────────
function OpenTill() {
  const { t } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [float, setFloat] = useState('300')
  return (
    <div className="mx-auto max-w-md pt-6">
      <WindowCard title={`${s.register!.name} · ${s.m.org_name}`}>
        <div className="p-6">
          <div className="mb-1 flex h-12 w-12 items-center justify-center rounded-card border-2 border-brand text-brand"><Lock className="h-5 w-5" /></div>
          <h1 className="mt-3 text-[24px] font-extrabold tracking-tight text-ink">{t('till.closed_title')}</h1>
          <p className="mt-1 text-[14px] text-body">{t('till.closed_sub')}</p>
          <form className="mt-5 space-y-4" onSubmit={(e) => { e.preventDefault(); run(async () => {
            await rpc('open_cash_session', { p_org: s.org, p_register: s.register!.id, p_opening_float: Number(float) || 0 })
            await s.reload()
          }, t('till.opened')) }}>
            <Field label={t('till.float')} hint={t('till.float_hint')}>
              <input className="input num text-[20px] font-bold" inputMode="decimal" dir="ltr" value={float} onChange={(e) => setFloat(e.target.value.replace(',', '.'))} />
            </Field>
            <Button type="submit" size="lg" className="w-full" arrow busy={busy}>{t('till.open')}</Button>
          </form>
        </div>
      </WindowCard>
    </div>
  )
}

// ───────── Selling ─────────
function Selling() {
  const { t, money, qty, nm, time, lang } = useI18n()
  const s = useSession()
  const reg = s.register!
  const approve = useApproval()
  const { busy, run } = useAction()
  const catalog = useLoad(() => rpc('pos_catalog', { p_org: s.org, p_register: reg.id }), [s.org, reg.id])
  const [search, setSearch] = useState('')
  const [family, setFamily] = useState<string | null>(null)
  const [lines, setLines] = useState<Line[]>([])
  const [customer, setCustomer] = useState<any | null>(null)
  const [discount, setDiscount] = useState('')
  const [modal, setModal] = useState<null | 'pay' | 'customer' | 'close' | 'cash'>(null)
  const [receipt, setReceipt] = useState<any | null>(null)
  const saleId = useRef(newId())
  const ticketRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const level: Level = customer?.price_level ?? 'detail'
  const listPrice = (l: Line) => (l.pack ? l.pack.prices[level] : l.product.prices[level])
  const priceOf = (l: Line) => l.price ?? listPrice(l)
  const subtotal = r2(lines.reduce((sum, l) => sum + r2(l.qty * priceOf(l)), 0))
  const disc = Math.min(Math.max(Number(discount) || 0, 0), subtotal)
  const total = r2(subtotal - disc)
  const count = lines.reduce((n, l) => n + (l.product.sold_by_weight && !l.pack ? 1 : l.qty), 0)

  const products: CatalogProduct[] = catalog.data?.products ?? []
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return products.filter((p) => (!family || p.family_id === family) && (!q || p.name.toLowerCase().includes(q) || (p.name_ar ?? '').includes(q)
      || (p.sku ?? '').toLowerCase().includes(q) || p.barcodes.includes(q) || p.packagings.some((k) => k.barcodes.includes(q))))
  }, [products, search, family])

  const add = (product: CatalogProduct, pack: Pack | null = null) => {
    setLines((cur) => {
      const key = product.id + (pack?.id ?? '')
      const found = cur.find((l) => l.key === key)
      if (found) return cur.map((l) => l.key === key ? { ...l, qty: l.qty + 1 } : l)
      return [...cur, { key, product, pack, qty: 1, price: null }]
    })
  }
  const setQty = (key: string, value: number) => setLines((cur) => value <= 0 ? cur.filter((l) => l.key !== key) : cur.map((l) => l.key === key ? { ...l, qty: value } : l))
  const clear = () => { setLines([]); setCustomer(null); setDiscount(''); saleId.current = newId() }

  // A scanner types the barcode and presses Enter: an exact match goes straight into the ticket.
  const onScan = () => {
    const code = search.trim()
    if (!code) return
    for (const p of products) {
      if (p.barcodes.includes(code)) { add(p); setSearch(''); return }
      const pack = p.packagings.find((k) => k.barcodes.includes(code))
      if (pack) { add(p, pack); setSearch(''); return }
    }
    if (shown.length === 1) { add(shown[0]); setSearch('') }
  }

  const pay = (payments: Array<Record<string, unknown>>) => run(async () => {
    const sale = await approve((approvalId) => rpc('create_sale', { p_org: s.org, p_sale: {
      client_uuid: saleId.current, register_id: reg.id, customer_id: customer?.id ?? null,
      lines: lines.map((l) => ({ product_id: l.product.id, packaging_id: l.pack?.id ?? null, qty: l.qty, unit_price: l.price ?? undefined })),
      discount: disc, payments, approval_id: approvalId,
    } }))
    setModal(null)
    setReceipt(sale)
    clear()
    catalog.reload()
  })

  useEffect(() => { searchRef.current?.focus() }, [])

  if (catalog.error) return <Refused error={catalog.error} />
  const families: any[] = catalog.data?.families ?? []
  const sess = reg.open_session!

  return (
    <div>
      <PageHead
        kicker={`${reg.name} · ${t('till.open_since', { time: time(sess.opened_at) })}`}
        title={t('nav.till')}
        actions={<>
          <Button variant="ghost" size="sm" icon={<ArrowDownLeft className="h-4 w-4" />} onClick={() => setModal('cash')}>{t('till.cash_move')}</Button>
          <Button variant="secondary" size="sm" icon={<Lock className="h-4 w-4" />} onClick={() => setModal('close')}>{t('till.close')}</Button>
        </>}
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
        {/* Products */}
        <div className="min-w-0">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
            <input ref={searchRef} className="input ps-9 pe-10" placeholder={t('till.search')} value={search} onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') onScan() }} />
            <ScanBarcode className="pointer-events-none absolute end-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
          </div>
          <div className="no-scrollbar mt-3 flex gap-2 overflow-x-auto pb-1">
            <FamilyChip active={!family} onClick={() => setFamily(null)}>{t('common.all')}</FamilyChip>
            {families.map((f) => <FamilyChip key={f.id} active={family === f.id} onClick={() => setFamily(f.id)}>{nm(f)}</FamilyChip>)}
          </div>
          {catalog.loading && !catalog.data ? <Spinner /> : shown.length === 0 ? <Empty icon={<Search className="h-5 w-5" />} title={t('till.nothing_found')} /> : (
            <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
              {shown.map((p) => {
                const out = p.stock !== null && p.stock <= 0
                const low = p.stock !== null && p.stock > 0 && p.stock <= p.min_stock
                return (
                  <div key={p.id} className="group flex flex-col rounded-card border border-line bg-white p-3 text-start shadow-card transition hover:border-brand">
                    <button type="button" className="flex-1 text-start" onClick={() => add(p)}>
                      <div className="line-clamp-2 min-h-[38px] text-[14px] font-bold leading-snug text-ink">{nm(p)}</div>
                      <div className="num mt-1.5 text-[18px] font-extrabold tracking-tight text-brand">{money(p.prices[level], false)}
                        <span className="ms-1 text-[11px] font-bold text-mute">{lang === 'ar' ? 'درهم' : 'DH'}{p.sold_by_weight ? ` / ${t('unit.kg')}` : ''}</span>
                      </div>
                    </button>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {p.stock !== null && <Badge tone={out ? 'bad' : low ? 'warn' : 'neutral'}>{out ? t('stock.out') : `${t('stock.short')} ${qty(p.stock)}`}</Badge>}
                      {p.packagings.map((k) => (
                        <button key={k.id} type="button" onClick={() => add(p, k)} title={money(k.prices[level])}
                          className="rounded-full border border-brand-lav bg-brand-tint px-2 py-0.5 text-[11.5px] font-bold text-brand hover:bg-brand hover:text-white">
                          + {nm(k)}
                        </button>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Ticket */}
        <div ref={ticketRef} className="lg:sticky lg:top-4 lg:self-start">
          <WindowCard title={t('till.ticket')} right={lines.length > 0 && (
            <button type="button" onClick={clear} className="inline-flex items-center gap-1 text-[12px] font-bold text-body hover:text-bad"><Trash2 className="h-3.5 w-3.5" />{t('till.empty_ticket')}</button>
          )}>
            <button type="button" onClick={() => setModal('customer')} className="flex w-full items-center gap-3 border-b border-line px-4 py-3 text-start hover:bg-brand-tint/50">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-tint text-brand"><UserRound className="h-4 w-4" /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-bold text-ink">{customer ? customer.name : t('till.walk_in')}</span>
                <span className="block truncate text-[12px] text-body">
                  {customer ? `${t('customers.owes')} ${money(customer.balance)} · ${t('customers.limit')} ${money(customer.credit_limit)}` : t('till.pick_customer')}
                </span>
              </span>
              <Badge tone="brand">{t(`level.${level}`)}</Badge>
            </button>

            {lines.length === 0 ? <Empty icon={<ShoppingCart className="h-5 w-5" />} title={t('till.ticket_empty')} sub={t('till.ticket_empty_sub')} /> : (
              <ul className="max-h-[46vh] divide-y divide-line overflow-y-auto">
                {lines.map((l) => {
                  const weight = l.product.sold_by_weight && !l.pack
                  const step = weight ? 0.5 : 1
                  return (
                    <li key={l.key} className="px-4 py-2.5">
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[14px] font-bold text-ink">{nm(l.product)}{l.pack ? ` · ${nm(l.pack)}` : ''}</div>
                          <PriceEdit value={priceOf(l)} list={listPrice(l)} onChange={(v) => setLines((cur) => cur.map((x) => x.key === l.key ? { ...x, price: v } : x))} />
                        </div>
                        <div className="num text-[15px] font-extrabold text-ink">{money(r2(l.qty * priceOf(l)), false)}</div>
                      </div>
                      <div className="mt-1.5 flex items-center gap-2" dir="ltr">
                        <button type="button" onClick={() => setQty(l.key, r2(l.qty - step))} className="flex h-8 w-8 items-center justify-center rounded-btn border border-line hover:border-brand hover:text-brand"><Minus className="h-4 w-4" /></button>
                        <input className="num h-8 w-16 rounded-btn border border-line text-center text-[14px] font-bold outline-none focus:border-brand" inputMode="decimal" value={String(l.qty)}
                          onChange={(e) => { const v = Number(e.target.value.replace(',', '.')); if (!Number.isNaN(v)) setQty(l.key, weight ? v : Math.floor(v)) }} />
                        <button type="button" onClick={() => setQty(l.key, r2(l.qty + step))} className="flex h-8 w-8 items-center justify-center rounded-btn border border-line hover:border-brand hover:text-brand"><Plus className="h-4 w-4" /></button>
                        {weight && <span className="text-[12px] font-bold text-mute">{t('unit.kg')}</span>}
                        <button type="button" onClick={() => setQty(l.key, 0)} className="ms-auto rounded-btn p-1.5 text-mute hover:bg-bad-tint hover:text-bad" aria-label={t('common.remove')}><X className="h-4 w-4" /></button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}

            <div className="space-y-2 border-t border-line bg-panel/50 px-4 py-3">
              <div className="flex items-center justify-between gap-3 text-[13.5px] text-body">
                <span>{t('ticket.discount')}</span>
                <span className="flex items-center gap-1.5" dir="ltr">
                  <input className="num h-8 w-24 rounded-btn border border-line bg-white px-2 text-end text-[14px] font-bold outline-none focus:border-brand" inputMode="decimal" placeholder="0" value={discount}
                    onChange={(e) => setDiscount(e.target.value.replace(',', '.'))} />
                  <span className="text-[12px] font-bold text-mute">{lang === 'ar' ? 'درهم' : 'DH'}</span>
                </span>
              </div>
              <div className="flex items-baseline justify-between">
                <span className="text-[14px] font-bold text-ink">{t('ticket.total')}</span>
                <span className="num text-[30px] font-extrabold leading-none tracking-tight text-ink">{money(total)}</span>
              </div>
              <Button size="lg" className="w-full" arrow disabled={lines.length === 0} onClick={() => setModal('pay')}>{t('till.pay')}</Button>
            </div>
          </WindowCard>
        </div>
      </div>

      {/* Phone: a bar that keeps the total in view */}
      {lines.length > 0 && (
        <button type="button" onClick={() => ticketRef.current?.scrollIntoView({ behavior: 'smooth' })}
          className="no-print fixed inset-x-3 bottom-[68px] z-20 flex items-center justify-between rounded-btn bg-brand px-4 py-3 text-white shadow-pop lg:hidden">
          <span className="text-[14px] font-bold">{t('till.items', { n: qty(count) })}</span>
          <span className="num text-[17px] font-extrabold">{money(total)}</span>
        </button>
      )}

      {modal === 'customer' && <CustomerPicker onClose={() => setModal(null)} onPick={(c) => { setCustomer(c); setLines((cur) => cur.map((l) => ({ ...l, price: null }))); setModal(null) }} />}
      {modal === 'pay' && <PayModal total={total} customer={customer} busy={busy} onClose={() => setModal(null)} onPay={pay} />}
      {modal === 'close' && <CloseTill onClose={() => setModal(null)} />}
      {modal === 'cash' && <CashMove onClose={() => setModal(null)} />}
      {receipt && (
        <Modal title={t('till.sold', { code: receipt.ticket_code })} sub={receipt.credit_amount > 0 ? t('till.sold_credit', { amount: money(receipt.credit_amount) }) : receipt.change_given > 0 ? t('till.sold_change', { amount: money(receipt.change_given) }) : undefined}
          onClose={() => setReceipt(null)}
          footer={<>
            <Button variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={() => window.print()}>{t('common.print')}</Button>
            <Button arrow onClick={() => { setReceipt(null); searchRef.current?.focus() }}>{t('till.next_customer')}</Button>
          </>}>
          <TicketView sale={receipt} />
        </Modal>
      )}
    </div>
  )
}

function FamilyChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick}
      className={cx('whitespace-nowrap rounded-full border px-3.5 py-1.5 text-[13px] font-bold transition', active ? 'border-brand bg-brand text-white' : 'border-line bg-white text-body hover:border-brand hover:text-brand')}>
      {children}
    </button>
  )
}

/** The unit price of a line. Changing it away from the list price needs the right, or a manager's PIN. */
function PriceEdit({ value, list, onChange }: { value: number; list: number; onChange: (v: number | null) => void }) {
  const { t, money } = useI18n()
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  if (editing) {
    const done = () => { const v = Number(text.replace(',', '.')); onChange(text === '' || Number.isNaN(v) || v === list ? null : r2(v)); setEditing(false) }
    return <input autoFocus dir="ltr" className="num mt-0.5 h-7 w-24 rounded-[7px] border border-brand px-2 text-[13px] font-bold outline-none" inputMode="decimal" value={text}
      onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done() }} />
  }
  return (
    <button type="button" onClick={() => { setText(String(value)); setEditing(true) }} className="num mt-0.5 text-[12.5px] text-body underline decoration-dotted underline-offset-2 hover:text-brand">
      {money(value, false)}{value !== list && <span className="ms-1.5 rounded-full bg-warn-tint px-1.5 py-px text-[10.5px] font-bold text-warn no-underline">{t('till.price_changed')}</span>}
    </button>
  )
}

// ───────── Choosing the customer ─────────
function CustomerPicker({ onClose, onPick }: { onClose: () => void; onPick: (c: any | null) => void }) {
  const { t, money } = useI18n()
  const s = useSession()
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const { busy, run } = useAction()
  const list = useLoad(() => rpc('list_customers', { p_org: s.org, p_search: q || null }), [q])
  return (
    <Modal title={t('till.choose_customer')} sub={t('till.choose_customer_sub')} onClose={onClose}>
      {adding ? (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(async () => {
          const res = await rpc('upsert_customer', { p_org: s.org, p_customer: { name, phone } })
          const all = await rpc('list_customers', { p_org: s.org, p_search: name })
          onPick(all.find((c: any) => c.id === res.id) ?? null)
        }) }}>
          <Field label={t('customers.name')}><input className="input" autoFocus required minLength={2} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label={t('common.phone')}><input className="input" dir="ltr" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
          {!s.can('customers.manage') && <Note tone="brand">{t('customers.cashier_note')}</Note>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setAdding(false)}>{t('common.back')}</Button>
            <Button type="submit" busy={busy}>{t('common.save')}</Button>
          </div>
        </form>
      ) : (
        <div className="space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
            <input className="input ps-9" autoFocus placeholder={t('customers.search')} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <button type="button" onClick={() => onPick(null)} className="flex w-full items-center gap-3 rounded-btn border border-line px-3 py-2.5 text-start hover:border-brand">
            <UserRound className="h-4 w-4 text-mute" /><span className="flex-1 text-[14px] font-bold text-ink">{t('till.walk_in')}</span><Badge>{t('level.detail')}</Badge>
          </button>
          {list.loading && !list.data ? <Spinner /> : (list.data ?? []).map((c: any) => (
            <button key={c.id} type="button" onClick={() => onPick(c)} className="flex w-full items-center gap-3 rounded-btn border border-line px-3 py-2.5 text-start hover:border-brand">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-bold text-ink">{c.name}</span>
                <span className="num block text-[12px] text-body">{t('customers.owes')} {money(c.balance)} · {t('customers.limit')} {money(c.credit_limit)}</span>
              </span>
              {c.over_limit && <Badge tone="bad">{t('customers.over_limit')}</Badge>}
              <Badge tone="brand">{t(`level.${c.price_level}`)}</Badge>
            </button>
          ))}
          {s.can('customers.create') && <Button variant="soft" className="w-full" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>{t('customers.new')}</Button>}
        </div>
      )}
    </Modal>
  )
}

// ───────── Taking the payment ─────────
type Method = 'cash' | 'card' | 'cheque' | 'transfer'
function PayModal({ total, customer, busy, onClose, onPay }: { total: number; customer: any | null; busy: boolean; onClose: () => void; onPay: (payments: Array<Record<string, unknown>>) => void }) {
  const { t, money } = useI18n()
  const [method, setMethod] = useState<Method>('cash')
  const [received, setReceived] = useState(String(total))
  const [cheque, setCheque] = useState({ bank: '', number: '', due_date: '' })
  const got = Math.max(Number(received.replace(',', '.')) || 0, 0)
  const paid = method === 'cash' ? got : Math.min(got, total)
  const change = method === 'cash' ? r2(Math.max(got - total, 0)) : 0
  const credit = r2(Math.max(total - paid, 0))
  const overLimit = customer && credit > 0 && customer.balance + credit > customer.credit_limit
  const chequeMissing = method === 'cheque' && paid > 0 && (!cheque.number || !cheque.due_date)
  const blocked = (credit > 0 && !customer) || chequeMissing
  const icons: Record<Method, React.ReactNode> = { cash: <Banknote className="h-4 w-4" />, card: <CreditCard className="h-4 w-4" />, cheque: <Landmark className="h-4 w-4" />, transfer: <Landmark className="h-4 w-4" /> }
  const notes = [...new Set([total, Math.ceil(total / 10) * 10, Math.ceil(total / 50) * 50, Math.ceil(total / 100) * 100, Math.ceil(total / 200) * 200])].slice(0, 5)

  return (
    <Modal title={t('pay.title')} sub={customer ? customer.name : t('till.walk_in')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button size="lg" arrow busy={busy} disabled={blocked}
          onClick={() => onPay(paid > 0 ? [{ method, amount: method === 'cash' ? got : paid, cheque: method === 'cheque' ? cheque : undefined }] : [])}>
          {credit > 0 && paid === 0 ? t('pay.confirm_credit') : t('pay.confirm')}
        </Button>
      </>}>
      <div className="space-y-4">
        <div className="rounded-card bg-brand px-4 py-4 text-white">
          <div className="text-[11px] font-bold uppercase tracking-wider text-white/75">{t('pay.to_pay')}</div>
          <div className="num text-[34px] font-extrabold leading-tight tracking-tight">{money(total)}</div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(['cash', 'card', 'cheque', 'transfer'] as Method[]).map((m) => (
            <button key={m} type="button" onClick={() => { setMethod(m); if (m !== 'cash' && got > total) setReceived(String(total)) }}
              className={cx('flex items-center justify-center gap-2 rounded-btn border-2 px-2 py-2.5 text-[13.5px] font-bold transition', method === m ? 'border-brand bg-brand-tint text-brand' : 'border-line text-body hover:border-brand-lav')}>
              {icons[m]}{t(`method.${m}`)}
            </button>
          ))}
        </div>
        <Field label={t('pay.received')}>
          <input className="input num text-[22px] font-extrabold" dir="ltr" inputMode="decimal" autoFocus value={received} onFocus={(e) => e.target.select()} onChange={(e) => setReceived(e.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-2" dir="ltr">
          {method === 'cash' && notes.map((n) => (
            <button key={n} type="button" onClick={() => setReceived(String(n))} className="num rounded-full border border-line px-3 py-1 text-[13px] font-bold text-body hover:border-brand hover:text-brand">{money(n, false)}</button>
          ))}
          {customer && <button type="button" onClick={() => setReceived('0')} className="rounded-full border border-brand-lav bg-brand-tint px-3 py-1 text-[13px] font-bold text-brand"><HandCoins className="me-1 inline h-3.5 w-3.5" />{t('pay.all_credit')}</button>}
        </div>
        {method === 'cheque' && (
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('cheque.bank')}><input className="input" value={cheque.bank} onChange={(e) => setCheque({ ...cheque, bank: e.target.value })} /></Field>
            <Field label={t('cheque.number')}><input className="input" dir="ltr" value={cheque.number} onChange={(e) => setCheque({ ...cheque, number: e.target.value })} /></Field>
            <Field label={t('cheque.due')}><input className="input" type="date" dir="ltr" value={cheque.due_date} onChange={(e) => setCheque({ ...cheque, due_date: e.target.value })} /></Field>
          </div>
        )}
        <dl className="space-y-1.5 rounded-btn border border-line p-3 text-[14px]">
          {change > 0 && <div className="flex justify-between font-bold text-ok"><dt>{t('ticket.change')}</dt><dd className="num">{money(change)}</dd></div>}
          {credit > 0 && <div className="flex justify-between font-bold text-ink"><dt>{t('ticket.on_credit')}</dt><dd className="num">{money(credit)}</dd></div>}
          {credit > 0 && customer && <div className="flex justify-between text-body"><dt>{t('pay.balance_after')}</dt><dd className="num">{money(customer.balance + credit)} / {money(customer.credit_limit)}</dd></div>}
          {change === 0 && credit === 0 && <div className="flex justify-between font-bold text-ok"><dt>{t('pay.exact')}</dt><dd>✓</dd></div>}
        </dl>
        {credit > 0 && !customer && <Note tone="bad">{t('pay.need_customer')}</Note>}
        {overLimit && <Note tone="warn">{t('pay.over_limit')}</Note>}
        {chequeMissing && <Note tone="warn">{t('pay.cheque_missing')}</Note>}
      </div>
    </Modal>
  )
}

// ───────── Cash in / out of the drawer ─────────
function CashMove({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const s = useSession()
  const approve = useApproval()
  const { busy, run } = useAction()
  const [kind, setKind] = useState<'cash_out' | 'cash_in'>('cash_out')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  return (
    <Modal title={t('till.cash_move')} sub={t('till.cash_move_sub')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!(Number(amount) > 0) || note.trim().length < 2} onClick={() => run(async () => {
          await approve((approvalId) => rpc('cash_in_out', { p_org: s.org, p_session: s.register!.open_session!.id, p_kind: kind, p_amount: Number(amount), p_note: note, p_approval_id: approvalId }))
          onClose()
        }, t('common.saved'))}>{t('common.save')}</Button>
      </>}>
      <div className="space-y-3">
        <Seg value={kind} onChange={setKind} options={[{ value: 'cash_out', label: t('till.cash_out') }, { value: 'cash_in', label: t('till.cash_in') }]} />
        <Field label={t('common.amount')}><input className="input num text-[20px] font-bold" dir="ltr" inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value.replace(',', '.'))} /></Field>
        <Field label={t('common.reason')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('till.cash_reason_ph')} /></Field>
      </div>
    </Modal>
  )
}

// ───────── Closing the till: count the drawer, get the Z report ─────────
function CloseTill({ onClose }: { onClose: () => void }) {
  const { t, money } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const sessionId = s.register!.open_session!.id
  const summary = useLoad(() => rpc('cash_session_summary', { p_org: s.org, p_session: sessionId }), [sessionId])
  const [counted, setCounted] = useState('')
  const [note, setNote] = useState('')
  const [z, setZ] = useState<any | null>(null)
  if (z) {
    return (
      <Modal title={t('z.title', { n: z.z_no })} sub={t('z.closed_sub')} onClose={async () => { onClose(); await s.reload() }}
        footer={<Button arrow onClick={async () => { onClose(); await s.reload() }}>{t('common.done')}</Button>}>
        <ZReport z={z} />
      </Modal>
    )
  }
  const d = summary.data
  return (
    <Modal title={t('till.close')} sub={t('till.close_sub')} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={counted === ''} icon={<Lock className="h-4 w-4" />} onClick={() => run(async () => {
          setZ(await rpc('close_cash_session', { p_org: s.org, p_session: sessionId, p_counted_cash: Number(counted) || 0, p_note: note || null }))
        })}>{t('till.close_confirm')}</Button>
      </>}>
      {summary.error ? <Refused error={summary.error} /> : !d ? <Spinner /> : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 text-[13.5px]">
            <Mini k={t('z.tickets')} v={String(d.tickets)} />
            <Mini k={t('z.sales')} v={money(d.sales_total)} />
            <Mini k={t('z.credit_given')} v={money(d.credit_given)} />
            <Mini k={t('z.debt_payments')} v={money(d.debt_payments)} />
          </div>
          {d.expected_cash !== undefined
            ? <Note tone="brand">{t('z.expected_now', { amount: money(d.expected_cash) })}</Note>
            : <Note tone="brand">{t('z.blind')}</Note>}
          <Field label={t('z.counted')}><input className="input num text-[22px] font-extrabold" dir="ltr" inputMode="decimal" autoFocus value={counted} onChange={(e) => setCounted(e.target.value.replace(',', '.'))} /></Field>
          <Field label={t('common.note')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
      )}
    </Modal>
  )
}

function Mini({ k, v }: { k: string; v: string }) {
  return <div className="rounded-btn border border-line px-3 py-2"><div className="text-[11px] font-bold uppercase tracking-wider text-mute">{k}</div><div className="num text-[16px] font-extrabold text-ink">{v}</div></div>
}

/** The Z report: what the till did between opening and closing. */
export function ZReport({ z }: { z: any }) {
  const { t, money, date } = useI18n()
  const rows: Array<[string, string, boolean?]> = [
    [t('z.opening_float'), money(z.opening_float)],
    [t('z.sales'), money(z.sales_total)],
    ...Object.entries(z.sales_by_method ?? {}).map(([m, a]) => [`· ${t(`method.${m}`)}`, money(a as number)] as [string, string]),
    [t('z.credit_given'), money(z.credit_given)],
    [t('z.debt_payments'), money(z.debt_payments)],
    [t('z.cash_in'), money(z.cash_in)],
    [t('z.cash_out'), `\u200E− ${money(z.cash_out)}`],
    [t('z.expenses'), `\u200E− ${money(z.expenses)}`],
    [t('z.refunds'), `\u200E− ${money(z.cash_refunds)}`],
    ...(z.expected_cash == null ? [] : [[t('z.expected'), money(z.expected_cash), true] as [string, string, boolean]]),
    ...(z.status === 'open' ? [] : [[t('z.counted'), money(z.counted_cash), true] as [string, string, boolean]]),
  ]
  const diff = Number(z.difference ?? 0)
  return (
    <div className="print-area mx-auto max-w-[380px] text-[13.5px]">
      <div className="mb-2 flex items-center justify-between text-body">
        <span>{z.register_name} · {z.opened_by_name}</span><span className="num">{date(z.closed_at ?? z.opened_at, true)}</span>
      </div>
      <dl className="divide-y divide-line rounded-btn border border-line">
        {rows.map(([k, v, strong], i) => (
          <div key={i} className={cx('flex justify-between gap-3 px-3 py-1.5', strong && 'bg-panel/60 font-bold')}><dt>{k}</dt><dd className="num whitespace-nowrap">{v}</dd></div>
        ))}
        {z.status !== 'open' && (
          <div className={cx('flex justify-between gap-3 px-3 py-2 text-[15px] font-extrabold', diff === 0 ? 'text-ok' : 'text-bad')}>
            <dt>{t('z.difference')}</dt><dd className="num">{diff > 0 ? '+' : ''}{money(diff)}</dd>
          </div>
        )}
      </dl>
      <div className="mt-2 text-[12px] text-body">{t('z.tickets')} : {z.tickets}{z.voided > 0 ? ` · ${t('z.voided')} : ${z.voided}` : ''}</div>
    </div>
  )
}
