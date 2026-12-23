// La caisse: pick products (tap, search or scan anywhere), choose the customer (which sets the price
// level: détail, demi-gros or gros) or the ticket's level in one tap, take the payment (several ways on one
// ticket), hand over the ticket. A quantity that reaches a product's own step takes the lower price by itself.
// Function keys: F2 search, F3 put on hold, F4 customer, F7 tickets on hold, F8 goods back, F9 pay, F10 a debt
// payment (versement) without touching the ticket, + and −.
// A ticket can wait on hold while its customer fetches something. The printer and the drawer act after
// the sale is saved, so a device never holds up the next customer. (F6 is left alone: Chrome keeps it
// for its address bar whatever the page asks.)
// The till never decides a price or a right on its own; the back end does.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownLeft, Check, ChevronUp, FileSignature, FileText, HandCoins, Inbox, Lock, Maximize2, Minimize2, Minus, Package, PauseCircle, Plus, Printer, RotateCcw, ScanBarcode, Search, ShoppingCart, Star, Trash2, Undo2, UserRound, Volume2, VolumeX, Wallet, X, Image as ImageIcon, ImageOff } from 'lucide-react'
import { newId, rpc } from '../lib/api'
import { kickDrawer, printTicket, printsDirectly } from '../lib/devices/print'
import { useDevicePrefs } from '../lib/devices/prefs'
import { useI18n } from '../lib/i18n'
import { useHasPictures } from '../lib/pictures'
import { useSession } from '../lib/session'
import { cleanCode, useScanner } from '../lib/scanner'
import { beep } from '../lib/sound'
import { readScaleLabel } from '../lib/barcode'
import type { CatalogProduct, Level } from '../lib/types'
import { bookNow, lineOffer, pointsOffer, promoOn, promoShort, promoTakes, withTyped, type LoyaltyRules, type Offer, type PromoBook } from '../lib/promo'
import { useApproval } from '../ui/Approval'
import { TicketView, cashReceived } from '../ui/Ticket'
import { Badge, Button, Empty, Field, Kicker, Modal, Note, Refused, Seg, Spinner, WindowCard, cx, useAction, useLoad, useToast } from '../ui/kit'
import { ProductPicture } from '../ui/ProductPicture'
import { CATEGORIES, Chips, PrintCopy } from './charges/shared'
import { TicketModal } from './Tickets'
import { HeldList, HoldDialog, WeightDialog } from './till/Dialogs'
import { deviceSentence, usePaperWords } from './till/deviceText'
import { useKeys } from './till/keys'
import { Keycap, PayModal, amountText, type Part } from './till/PayModal'
import { draftKey, readDraft, writeDraft, type Draft, type DraftLine } from './till/draft'
import { giveBack, takeFromQuote } from './offers/handover'
import { MiscDialog, QuickProduct, UnknownCode, miscShown, type Misc } from './till/Misc'
import { parseQty, parseTimes, useQtyKeys } from './till/qtyKeys'
import { DeviceStatus } from '../lib/devices/status'
import { VersementDialog, VersementDone, versementDevices } from './till/Versement'
import { CountBlock, CountGrid, GapLine, countLines, countTotal, type Counts } from './till/CountDrawer'
import { useShop } from './customers/Receipt'
import { TillsStatus } from './Tills'
import { LoyaltyCardDialog, PromoTag } from './till/Promo'
import { CameraButton } from '../ui/CameraScan'
import { HelpButton, TillHelpHint } from '../ui/Help'

type Pack = CatalogProduct['packagings'][number]
/** The till's product: `cost` (purchase cost per base unit) comes only to those allowed to see costs. */
type TillProduct = CatalogProduct & { cost?: number | null }
/** A line of the ticket: a product (or one of its packs), or an article "divers" (misc, no product, no stock). */
interface Line { key: string; product: TillProduct | null; pack: Pack | null; qty: number; price: number | null; level?: Level | null; misc?: Misc | null }
const byWeight = (l: Line) => !!l.product?.sold_by_weight && !l.pack
const lineKey = (p: CatalogProduct, pack: Pack | null, level: Level | null) => p.id + (pack?.id ?? '') + (level ? `@${level}` : '')
/** A line as create_sale and hold_ticket take it. */
const saleLine = (l: Line) => l.misc
  ? { misc: { name: l.misc.name, price: l.misc.price, vat_rate: l.misc.vat, code: l.misc.code ?? null }, qty: l.qty }
  : { product_id: l.product!.id, packaging_id: l.pack?.id ?? null, qty: l.qty, unit_price: l.price ?? undefined, price_level: l.level ?? undefined }
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
/** Tiles drawn at once; the search narrows, "more" adds a page. */
export const TILE_PAGE = 48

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
  const { t, money } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [float, setFloat] = useState('300')
  // The float the last closing left in the drawer opens the new day, when it was said.
  const left = useLoad(() => rpc<{ keep: number | null }>('till_next_float', { p_org: s.org, p_register: s.register!.id }).catch(() => ({ keep: null })), [s.org, s.register!.id])
  const keep = left.data?.keep
  useEffect(() => { if (keep != null) setFloat(amountText(Number(keep), 'en')) }, [keep])
  return (
    <div className="mx-auto max-w-md pt-6">
      <TillHelpHint />
      <WindowCard title={`${s.register!.name} · ${s.m.org_name}`}>
        <div className="p-6">
          <div className="mb-1 flex h-12 w-12 items-center justify-center rounded-card border-2 border-brand text-brand"><Lock className="h-5 w-5" /></div>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h1 className="text-[24px] font-extrabold tracking-tight text-ink">{t('till.closed_title')}</h1>
            <HelpButton id="till.open" />
          </div>
          <p className="mt-1 text-[14px] text-body">{t('till.closed_sub')}</p>
          <form className="mt-5 space-y-4" onSubmit={(e) => { e.preventDefault(); run(async () => {
            await rpc('open_cash_session', { p_org: s.org, p_register: s.register!.id, p_opening_float: Number(float) || 0 })
            await s.reload()
          }, t('till.opened')) }}>
            <Field label={t('till.float')} hint={keep != null ? t('tillfast.float_left', { amount: money(Number(keep)) }) : t('till.float_hint')}>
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
  const { t, money, qty, nm, time, date, lang } = useI18n()
  const s = useSession()
  const reg = s.register!
  const approve = useApproval()
  const toast = useToast()
  const { busy, run } = useAction()
  const [prefs, putPrefs] = useDevicePrefs()
  const words = usePaperWords()
  const catalog = useLoad(() => rpc('pos_catalog', { p_org: s.org, p_register: reg.id }), [s.org, reg.id])
  // The products sold most often here ("Fréquents"); a till that cannot read them simply shows no such chip.
  const top = useLoad(() => rpc<string[]>('pos_top', { p_org: s.org, p_register: reg.id }).catch(() => [] as string[]), [s.org, reg.id])
  const [frequent, setFrequent] = useState(prefs.tillFrequent)
  // The tiles show pictures once the shop has put some on its products; each till can hide them.
  const hasPics = useHasPictures()
  const showPics = hasPics && prefs.tillPictures
  const held = useLoad(() => rpc('list_held_tickets', { p_org: s.org, p_register: reg.id }), [s.org, reg.id])
  // The shop's promotions and loyalty points, read again every two minutes and before each payment, so the till
  // shows the price the back end will charge (see lib/promo.ts). A back end without them simply has none.
  const promoLoad = useLoad(() => rpc('till_promos', { p_org: s.org }).catch(() => null), [s.org])
  const [book, setBook] = useState<PromoBook | null>(null)
  const [loyalty, setLoyalty] = useState<LoyaltyRules | null>(null)
  useEffect(() => {
    const d = promoLoad.data
    if (!d) return
    setBook({ promos: d.promotions ?? [], tz: d.timezone || 'Africa/Casablanca', skew: d.now ? Date.parse(d.now) - Date.now() : 0 })
    setLoyalty(d.loyalty ?? null)
  }, [promoLoad.data])
  const [clock, setClock] = useState(() => Date.now())
  useEffect(() => {
    const tick = window.setInterval(() => setClock(Date.now()), 30_000)
    const again = window.setInterval(() => promoLoad.reload(), 120_000)
    return () => { window.clearInterval(tick); window.clearInterval(again) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const moment = useMemo(() => (book ? bookNow(book) : new Date()), [book, clock])
  const running = useMemo(() => (book ? book.promos.filter((p) => promoOn(p, moment, book.tz)) : []), [book, moment])
  const [search, setSearch] = useState('')
  const [family, setFamily] = useState<string | null>(null)
  // Only a page of tiles is drawn (search first, more on demand): thousands of tiles would slow an old PC.
  const [pages, setPages] = useState(1)
  useEffect(() => { setPages(1) }, [search, family])
  const [lines, setLines] = useState<Line[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [customer, setCustomer] = useState<any | null>(null)
  const [pick, setPick] = useState<Level | null>(null)
  // The points on the card of the ticket's customer, when the shop gives points.
  const [cardPoints, setCardPoints] = useState<number | null>(null)
  const loyaltyOn = !!loyalty?.enabled
  useEffect(() => {
    setCardPoints(null)
    if (!customer?.id || !loyaltyOn) return
    if (customer.points != null) setCardPoints(Number(customer.points))
    let live = true
    rpc('customer_points', { p_org: s.org, p_customer: customer.id, p_limit: 0 })
      .then((d: any) => { if (live) setCardPoints(Number(d?.points ?? 0)) }).catch(() => {})
    return () => { live = false }
  }, [customer?.id, loyaltyOn, s.org])
  const [discount, setDiscount] = useState('')
  const [note, setNote] = useState('')
  const [noteOpen, setNoteOpen] = useState(false)
  // A quote loaded from Tickets › Devis: the sale is saved through sell_quote, which marks the quote sold.
  const [quote, setQuote] = useState<{ id: string; number: string } | null>(null)
  // A long ticket is not thrown away by one stray tap: from 3 lines on, "Vider" asks once, for a few seconds.
  const [sureClear, setSureClear] = useState(false)
  const [modal, setModal] = useState<null | 'pay' | 'customer' | 'close' | 'cash' | 'hold' | 'held' | 'return' | 'debtor' | 'versement' | 'card'>(null)
  // A debt payment taken at the till: whose (not the ticket's customer unless chosen), then its receipt.
  const [payFor, setPayFor] = useState<any | null>(null)
  const [paid, setPaid] = useState<any | null>(null)
  const canCollect = s.has('credit') && s.can('payments.collect')
  const shop = useShop()
  const [weighing, setWeighing] = useState<{ product: CatalogProduct; price: number } | null>(null)
  const [unknown, setUnknown] = useState<string | null>(null)
  const [miscFor, setMiscFor] = useState<{ code: string | null } | null>(null)
  const [creating, setCreating] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<any | null>(null)
  // The last sale stays in sight on the empty ticket (its change, a reprint) until the next article.
  const [lastSale, setLastSale] = useState<any | null>(null)
  const [full, setFull] = useState(false)
  const [paper, setPaper] = useState<{ id: string; mode: 'invoice' | 'return' } | null>(null)
  const saleId = useRef(newId())
  const debtPayId = useRef(newId())                 // the payment on old credit taken with this ticket, saved once
  const holdId = useRef(newId())
  const ticketRef = useRef<HTMLDivElement>(null)
  const linesRef = useRef<HTMLUListElement>(null)
  const fitRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const paperIds = useRef<string[]>([])           // the products of a ticket opened for goods back: read again after

  // The ticket's level: the customer's, unless the till chose another one for this ticket (a shopkeeper with no card).
  const baseLevel: Level = customer?.price_level ?? 'detail'
  const level: Level = pick ?? baseLevel
  const levelOf = (l: Line): Level => l.level ?? level
  // How much of each product the ticket holds, in the product's own unit (a carton of 12 counts 12): the price
  // by quantity looks at the whole ticket, exactly as the back end does at the sale.
  const baseQty = useMemo(() => {
    const m = new Map<string, number>()
    for (const l of lines) if (l.product) m.set(l.product.id, (m.get(l.product.id) ?? 0) + l.qty * (l.pack ? Number(l.pack.units) : 1))
    return m
  }, [lines])
  const pricesOf = (l: Line) => (l.pack ? l.pack.prices : l.product!.prices)
  /** The line's price as the back end will work it out (lib/promo.ts): the level, the step the quantity earns, the
   * promotion of the moment, then a price typed by hand. `base` is the same without the price typed. */
  const offerOf = (l: Line): { base: Offer; o: Offer & { typed: boolean } } => {
    const base = lineOffer(l.product!, l.pack, levelOf(l), baseQty.get(l.product!.id) ?? 0, l.qty, book, moment)
    return { base, o: withTyped(base, l.price, l.qty) }
  }
  /** The level a line is really sold at: the chosen one, or the one its quantity earned when that is cheaper. */
  const soldLevel = (l: Line): Level => (l.product ? offerOf(l).o.level : levelOf(l))
  const listPrice = (l: Line) => (l.misc ? l.misc.price : offerOf(l).base.price)
  /** What is still missing on the ticket for this line's next lower price, when the product has such a step. */
  const nextStep = (l: Line): { level: Level; missing: number } | null => {
    const st = l.product?.steps
    if (!st || l.price != null) return null
    const q = baseQty.get(l.product!.id) ?? 0
    for (const lv of ['demi_gros', 'gros'] as const) {
      const from = st[lv] == null ? null : Number(st[lv])
      if (from !== null && q < from && pricesOf(l)[lv] < listPrice(l)) return { level: lv, missing: Math.round((from - q) * 1000) / 1000 }
    }
    return null
  }
  const priceOf = (l: Line) => (l.misc ? l.price ?? l.misc.price : offerOf(l).o.price)
  const totalOf = (l: Line) => (l.misc ? r2(l.qty * priceOf(l)) : offerOf(l).o.total)
  const subtotal = r2(lines.reduce((sum, l) => sum + totalOf(l), 0))
  const promoSaving = r2(lines.reduce((sum, l) => sum + (l.misc ? 0 : offerOf(l).o.saving), 0))
  const disc = Math.min(Math.max(Number(discount) || 0, 0), subtotal)
  const total = r2(subtotal - disc)
  const count = lines.reduce((n, l) => n + (byWeight(l) ? 1 : l.qty), 0)
  // How much of each product the ticket already holds, shown on its tile.
  const inTicket = useMemo(() => {
    const m = new Map<string, number>()
    for (const l of lines) if (l.product) m.set(l.product.id, r2((m.get(l.product.id) ?? 0) + l.qty * (byWeight(l) ? 1 : l.pack?.units ?? 1)))
    return m
  }, [lines])
  // The purchase cost of one line's unit (a pack costs its units), known only to those allowed to see costs.
  const seeCost = s.can('cost.view')
  const costOf = (l: Line): number | null => {
    const c = l.product?.cost
    return seeCost && c != null && Number(c) > 0 ? r2(Number(c) * (l.pack?.units ?? 1)) : null
  }
  // A discount above the cashier's ceiling: the back end will ask a manager's code; say so now, not at the end.
  const maxPct = Number(s.m.settings.cashier_max_discount_pct ?? 0)
  const discNeedsCode = !s.can('sales.discount') && disc > 0 && subtotal > 0 && (disc * 100) / subtotal > maxPct + 1e-9
  const heldRows: any[] = held.data ?? []

  // The catalogue is read once; after a sale or a new product only the products that changed are read again
  // and replaced in place (pos_catalog_items), so a shop of thousands of products stays instant.
  const [products, setProducts] = useState<TillProduct[]>([])
  useEffect(() => { if (catalog.data) setProducts(catalog.data.products ?? []) }, [catalog.data])
  const refresh = async (ids: string[]): Promise<TillProduct[]> => {
    const want = [...new Set(ids)].slice(0, 200)
    if (!want.length) return []
    const r = await rpc('pos_catalog_items', { p_org: s.org, p_register: reg.id, p_ids: want })
    const fresh: TillProduct[] = r.products ?? []
    const gone = new Set<string>(r.gone ?? [])
    setProducts((cur) => {
      const byId = new Map(fresh.map((p) => [p.id, p]))
      const next = cur.filter((p) => !gone.has(p.id)).map((p) => byId.get(p.id) ?? p)
      for (const p of fresh) if (!cur.some((c) => c.id === p.id)) next.push(p)
      return next.sort((a, b) => a.name.localeCompare(b.name))
    })
    return fresh
  }

  // ── The ticket in progress, kept in this browser for this person on this till (see till/draft.ts) ──
  const sessionId = reg.open_session!.id
  const key = draftKey(s.org, s.ctx.user_id, reg.id)
  const ready = useRef(false)                    // nothing is written before the kept ticket has been read back
  const [offer, setOffer] = useState<Draft | null>(null)
  const linesFrom = (list: DraftLine[], all = products): { lines: Line[]; missing: number } => {
    const out: Line[] = []
    let missing = 0
    for (const x of list) {
      const q = Number(x.qty)
      if (x.misc && Number(x.misc.price) > 0 && q > 0) {
        out.push({ key: `misc:${newId()}`, product: null, pack: null, qty: q, price: null, misc: { ...x.misc, price: Number(x.misc.price), vat: Number(x.misc.vat ?? s.m.settings.default_vat_rate) } })
        continue
      }
      const p = all.find((pp) => pp.id === x.product_id)
      const pack = p && x.packaging_id ? p.packagings.find((k) => k.id === x.packaging_id) ?? null : null
      if (!p || (x.packaging_id && !pack) || !(q > 0)) { missing++; continue }
      out.push({ key: lineKey(p, pack, x.level ?? null), product: p, pack, qty: q, price: x.price == null ? null : Number(x.price), level: x.level ?? null })
    }
    return { lines: out, missing }
  }
  const toDraft = (l: Line): DraftLine => ({ product_id: l.product?.id ?? null, packaging_id: l.pack?.id ?? null, qty: l.qty, price: l.price, level: l.level ?? null, misc: l.misc ?? null })
  const restore = (d: Draft, all = products) => {
    const r = linesFrom(d.lines, all)
    setLines(r.lines)
    setSelected(r.lines.length ? r.lines[r.lines.length - 1].key : null)
    setCustomer(d.customer ?? null)
    setPick(d.level ?? null)
    setDiscount(d.discount ?? '')
    setNote(d.note ?? '')
    if (d.note) setNoteOpen(true)
    setQuote(d.quote ?? null)
    if (r.missing > 0) toast(t('held.missing', { n: r.missing }), 'bad')
    // The customer's debt may have changed meanwhile (a payment taken in Clients): read it again.
    if (d.customer?.id) {
      rpc('list_customers', { p_org: s.org, p_search: d.customer.name }).then((all: any[]) => {
        const fresh = all.find((c) => c.id === d.customer!.id)
        if (fresh) setCustomer((cur: any) => (cur?.id === fresh.id ? fresh : cur))
      }).catch(() => {})
    }
  }
  useEffect(() => {
    if (ready.current || !catalog.data) return
    ready.current = true
    const old = readDraft(key + ':old')
    const d = readDraft(key)
    if (d && d.session === sessionId) restore(d, catalog.data.products ?? [])
    else if (d) { writeDraft(key + ':old', d); writeDraft(key, null); setOffer(d) }
    if (old && !(d && d.session !== sessionId)) setOffer(old)
    // A quote handed over by Tickets › Devis: its lines become the ticket. A ticket already in progress is
    // kept aside and offered back (as an earlier day's ticket is); with one kept aside already, the quote waits.
    const h = takeFromQuote()
    if (h) {
      const busy = d && d.session === sessionId && d.lines.length > 0
      if (busy && old) { giveBack(h); toast(t('offer.till_busy', { number: h.quote.number }), 'bad') }
      else {
        if (busy) { writeDraft(key + ':old', d); setOffer(d) }
        restore({ v: 1, session: sessionId, saved_at: new Date().toISOString(), lines: h.lines, customer: h.customer, level: null, discount: h.discount, note: '', quote: h.quote }, catalog.data.products ?? [])
        saleId.current = newId()
        toast(t('offer.till_loaded', { number: h.quote.number }))
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog.data])
  useEffect(() => {
    if (!ready.current) return
    writeDraft(key, {
      v: 1, session: sessionId, saved_at: new Date().toISOString(), customer, level: pick, discount, note, quote,
      lines: lines.map(toDraft),
    })
  }, [key, sessionId, lines, customer, pick, discount, note, quote])
  const takeOffer = () => { if (offer && lines.length === 0) { restore(offer); writeDraft(key + ':old', null); setOffer(null) } }
  const dropOffer = () => { writeDraft(key + ':old', null); setOffer(null) }
  const topIds: string[] = Array.isArray(top.data) ? top.data : []
  const hasTop = topIds.length >= 4
  const onTop = frequent && hasTop && !family
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    // "Fréquents" narrows the tiles, never the search: a name typed is looked for among every product.
    if (onTop && !q) {
      const byId = new Map(products.map((p) => [p.id, p]))
      return topIds.flatMap((id) => { const p = byId.get(id); return p ? [p] : [] })
    }
    return products.filter((p) => (!family || p.family_id === family) && (!q || p.name.toLowerCase().includes(q) || (p.name_ar ?? '').includes(q)
      || (p.sku ?? '').toLowerCase().includes(q) || p.barcodes.includes(q) || p.packagings.some((k) => k.barcodes.includes(q))))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, search, family, onTop, top.data])

  // The line an article goes to: the one at the ticket's price, or else the line of this article that was given
  // a price of its own (set to الجملة, then scanned again: the same line counts on, at الجملة).
  const lineFor = (list: Line[], product: CatalogProduct, pack: Pack | null): Line | null => {
    const same = list.filter((l) => !l.misc && l.product?.id === product.id && (l.pack?.id ?? null) === (pack?.id ?? null))
    return same.find((l) => l.key === lineKey(product, pack, null)) ?? same[same.length - 1] ?? null
  }
  const addQty = (product: CatalogProduct, pack: Pack | null, amount: number) => {
    const key = lineKey(product, pack, null)
    setLines((cur) => {
      const found = lineFor(cur, product, pack)
      if (found) return cur.map((l) => l.key === found.key ? { ...l, qty: r2(l.qty + amount) } : l)
      return [...cur, { key, product, pack, qty: amount, price: null }]
    })
    setSelected(lineFor(lines, product, pack)?.key ?? key)
  }
  const addMisc = (m: Misc, amount: number) => {
    const key = `misc:${newId()}`
    setLines((cur) => [...cur, { key, product: null, pack: null, qty: amount, price: null, misc: m }])
    setSelected(key)
  }
  const canMisc = s.can('sales.misc_line')
  // A price level for the ticket or for one line (gros for a shopkeeper with no card, or on the cartons of a
  // walk-in): for those who may choose levels, or who may change a price; the back end decides again at the sale.
  const canLevel = s.can('sales.price_level') || s.can('sales.price_override')
  const chooseLevel = (lvl: Level) => {
    setPick(lvl === baseLevel ? null : lvl)
    // A line that had this level as its own simply follows the ticket now; two lines that become the same are joined.
    const moved = (l: Line): Line => (l.product && l.level === lvl ? { ...l, level: null, key: lineKey(l.product, l.pack, null) } : l)
    const sel = lines.find((x) => x.key === selected)
    setLines((cur) => {
      const out: Line[] = []
      for (const l of cur.map(moved)) {
        const twin = out.findIndex((x) => x.key === l.key)
        if (twin >= 0) out[twin] = { ...out[twin], qty: r2(out[twin].qty + l.qty) }
        else out.push(l)
      }
      return out
    })
    if (sel) setSelected(moved(sel).key)
  }
  const setLineLevel = (k: string, lvl: Level) => {
    setLines((cur) => {
      const l = cur.find((x) => x.key === k)
      if (!l || !l.product) return cur
      const own = lvl === level ? null : lvl
      const nk = lineKey(l.product, l.pack, own)
      const twin = cur.find((x) => x.key === nk && x.key !== k)
      if (twin) return cur.filter((x) => x.key !== k).map((x) => x.key === nk ? { ...x, qty: r2(x.qty + l.qty) } : x)
      return cur.map((x) => x.key === k ? { ...x, key: nk, level: own } : x)
    })
    setSelected(lineKey(lines.find((x) => x.key === k)!.product!, lines.find((x) => x.key === k)!.pack, lvl === level ? null : lvl))
  }
  // A loose product sold by weight asks for the kilos; everything else goes in one at a time,
  // or as many as were typed before it ("12*").
  const add = (product: CatalogProduct, pack: Pack | null = null) => {
    const times = timesRef.current
    if (times !== null) {
      qk.setTimes(null)
      addQty(product, pack, product.sold_by_weight && !pack ? times : Math.max(1, Math.floor(times)))
    } else if (product.sold_by_weight && !pack) setWeighing({ product, price: product.prices[level] })
    else addQty(product, pack, 1)
  }
  const setQty = (key: string, value: number) => setLines((cur) => value <= 0 ? cur.filter((l) => l.key !== key) : cur.map((l) => l.key === key ? { ...l, qty: value } : l))
  const clear = () => { setLines([]); setSelected(null); setCustomer(null); setPick(null); setDiscount(''); setNote(''); setNoteOpen(false); setQuote(null); saleId.current = newId(); debtPayId.current = newId() }
  const askClear = () => {
    if (lines.length < 3 || sureClear) { setSureClear(false); clear(); return }
    setSureClear(true)
    window.setTimeout(() => setSureClear(false), 4000)
  }

  const byCode = (code: string): { product: CatalogProduct; pack: Pack | null } | null => {
    for (const p of products) {
      if (p.barcodes.includes(code)) return { product: p, pack: null }
      const pack = p.packagings.find((k) => k.barcodes.includes(code))
      if (pack) return { product: p, pack }
    }
    const sku = products.find((p) => (p.sku ?? '').toLowerCase() === code.toLowerCase())
    return sku ? { product: sku, pack: null } : null
  }
  // A label printed by the shop's scale (20…29, item code, value, check digit), read when no product carries the
  // code itself. Per-product rule, as the scale is set up: a product sold by weight reads the value as grams;
  // a product sold by the piece reads it as a price in centimes, which must make a whole number of pieces.
  const byScale = (code: string): boolean => {
    const label = readScaleLabel(code, 'weight')
    if (!label) return false
    const plain = String(Number(label.item))
    const p = products.find((x) => [x.sku ?? '', ...x.barcodes].some((c) => c === label.item || c === plain))
    if (!p) return false
    if (p.sold_by_weight) { addQty(p, null, Math.round(label.grams!) / 1000); return true }
    const amount = readScaleLabel(code, 'price')!.price!
    const unit = p.prices[level]
    const n = unit > 0 ? amount / unit : 0
    if (Math.round(n) >= 1 && Math.abs(n - Math.round(n)) < 1e-6) addQty(p, null, Math.round(n))
    else toast(t('till.scale_bad', { product: nm(p) }), 'bad')
    return true
  }
  // A scan anywhere on the till: a product's code adds it, a pack's code adds the pack, anything else is said.
  const onScan = (raw: string) => {
    qk.scanned()                                           // the scan's digits were not a quantity
    const code = cleanCode(raw)
    if (!code || !catalog.data) return
    if (receipt) setReceipt(null)                          // the next customer's first article closes the last ticket
    const hit = byCode(code)
    if (hit) { beep('ok', prefs.sound); add(hit.product, hit.pack); return }
    if (byScale(code)) { beep('ok', prefs.sound); return }
    beep('bad', prefs.sound)
    setUnknown(code)
  }
  const anyDialog = modal !== null || paid !== null || weighing !== null || unknown !== null || paper !== null || miscFor !== null || creating !== null
  useScanner(onScan, { enabled: !anyDialog })

  // Enter in the search box: an exact code, or the one product the search leaves.
  const onSearchEnter = () => {
    const code = search.trim()
    if (!code) return
    const hit = byCode(cleanCode(code))
    if (hit) { add(hit.product, hit.pack); setSearch(''); return }
    // A code typed by hand that nothing carries: the same choice as a scanned one (never a quantity of 6 digits or more).
    if (/^\d{6,}$/.test(code) && shown.length === 0) {
      if (!byScale(code)) setUnknown(code)
      setSearch('')
      return
    }
    // A number alone, with a line in hand: its quantity.
    const n = parseQty(code)
    if (n !== null && setSelectedQty(n)) { setSearch(''); return }
    if (shown.length === 1) { add(shown[0]); setSearch(''); return }
    if (byScale(cleanCode(code))) { setSearch(''); return }
  }

  const bump = (sign: 1 | -1) => {
    const l = lines.find((x) => x.key === selected) ?? lines[lines.length - 1]
    if (!l) return
    setSelected(l.key)
    setQty(l.key, r2(l.qty + sign * (byWeight(l) ? 0.5 : 1)))
  }
  // Fast quantities (see till/qtyKeys.ts): 12* then an article, a number then Enter, arrows, Delete.
  const setSelectedQty = (n: number): boolean => {
    const l = lines.find((x) => x.key === selected)
    if (!l) return false
    setQty(l.key, byWeight(l) || l.misc ? Math.round(n * 1000) / 1000 : Math.max(1, Math.floor(n)))
    return true
  }
  const qk = useQtyKeys({
    enabled: !receipt && !anyDialog,
    onSetQty: setSelectedQty,
    onMove: (step) => {
      if (!lines.length) return
      const i = lines.findIndex((x) => x.key === selected)
      const next = i < 0 ? lines.length - 1 : Math.min(Math.max(i + step, 0), lines.length - 1)
      setSelected(lines[next].key)
    },
    onDelete: () => {
      const i = lines.findIndex((x) => x.key === selected)
      if (i < 0) return
      const rest = lines.filter((_, n) => n !== i)
      setQty(lines[i].key, 0)
      setSelected(rest.length ? rest[Math.min(i, rest.length - 1)].key : null)      // the next line comes in hand
    },
  })
  const timesRef = useRef<number | null>(null)
  timesRef.current = qk.times
  // The line in hand is brought into view inside the ticket's own list only: never the page (on a phone, the
  // page moving down to the ticket hid the title and the search box).
  useEffect(() => {
    const box = linesRef.current
    const el = selected && box ? [...box.querySelectorAll<HTMLElement>('[data-line]')].find((x) => x.dataset.line === selected) : null
    if (!box || !el) return
    const b = box.getBoundingClientRect(), r = el.getBoundingClientRect()
    if (r.top < b.top) box.scrollTop -= b.top - r.top
    else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom
  }, [selected, lines])
  // Wide screens: the till fills the window and never makes the page scroll (header, search, totals and
  // "Encaisser" stay in view; the tiles and the ticket's lines scroll inside their own areas). Its height is
  // the window's less what stands above it (the shell's bars and padding), measured, as the bars come and go.
  useLayoutEffect(() => {
    const el = fitRef.current
    if (!el) return
    const set = () => {
      const top = Math.max(0, Math.round(el.getBoundingClientRect().top + window.scrollY))
      el.style.setProperty('--till-h', `calc(100dvh - ${top + 16}px)`)
    }
    set()
    window.addEventListener('resize', set)
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(set) : null
    if (el.parentElement?.parentElement) ro?.observe(el.parentElement.parentElement)
    return () => { window.removeEventListener('resize', set); ro?.disconnect() }
  }, [])
  // The whole screen for the till (what F11 does), where the browser allows it.
  const canFull = typeof document !== 'undefined' && !!document.fullscreenEnabled
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])
  const toggleFull = () => { void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}) }
  useKeys({
    F2: () => searchRef.current?.focus(),
    F4: () => setModal('customer'),
    F3: () => { if (lines.length && !quote) setModal('hold') },
    F7: () => setModal('held'),
    F8: () => setModal('return'),
    F9: () => { if (lines.length) setModal('pay') },
    F10: () => { if (canCollect) startVersement() },
    '+': () => bump(1),
    '-': () => bump(-1),
  }, { enabled: !receipt })

  const deviceFault = (e: unknown) => toast(deviceSentence(e, t), 'bad')
  // After the sale is saved: the paper and the drawer, never in the way of the next customer.
  const afterSale = (sale: any) => {
    const cash = (sale.payments ?? []).some((p: any) => p.method === 'cash') || Number(sale.change_given) > 0
    const direct = printsDirectly(prefs)
    if (prefs.autoPrint) {
      if (direct) printTicket(sale, words, prefs, { drawer: cash }).catch(deviceFault)
      else setTimeout(() => printTicket(sale, words, prefs).catch(deviceFault), 120)   // once the ticket is on screen
    } else if (cash && direct && prefs.drawer) {
      kickDrawer(prefs).catch(deviceFault)
    }
  }

  const pay = (payments: Part[], onDebt?: number, pointsUsed?: number) => run(async () => {
    const p_sale = (approvalId?: string) => ({
      client_uuid: saleId.current, register_id: reg.id, customer_id: customer?.id ?? null, price_level: pick ?? undefined,
      lines: lines.map(saleLine),
      discount: disc, payments, approval_id: approvalId, note: note.trim() || null,
      ...(pointsUsed ? { points_used: pointsUsed } : {}),
    })
    // A loaded quote is sold through sell_quote (no old credit then); part of the change on the customer's older
    // credit saves the sale and the payment together.
    const sale = await approve((approvalId) => quote
      ? rpc('sell_quote', { p_org: s.org, p_quote: quote.id, p_sale: p_sale(approvalId) })
      : onDebt ? rpc('create_sale_with_payment', { p_org: s.org, p_sale: p_sale(approvalId), p_payment: { client_uuid: debtPayId.current, amount: onDebt } })
        : rpc('create_sale', { p_org: s.org, p_sale: p_sale(approvalId) }))
    if (quote) toast(t('offer.sold_toast', { number: quote.number, ticket: sale.ticket_code }))
    setModal(null)
    setReceipt(sale)
    setLastSale(sale)
    beep('done', prefs.sound)
    const sold = lines.flatMap((l) => (l.product ? [l.product.id] : []))
    if (sale.points_balance != null) setCardPoints(Number(sale.points_balance))
    clear()
    refresh(sold).catch(() => {})
    afterSale(sale)
  })

  const hold = (label: string) => run(async () => {
    await rpc('hold_ticket', { p_org: s.org, p_ticket: {
      client_uuid: holdId.current, register_id: reg.id, label, customer_id: customer?.id ?? null, discount: disc, total,
      // A ticket on hold keeps no level of its own: the one chosen for this ticket is written on each line.
      lines: lines.map((l) => ({ ...saleLine(l), unit_price: l.misc ? null : l.price, ...(l.product && pick && !l.level ? { price_level: pick } : {}) })),
    } })
    holdId.current = newId()
    setModal(null)
    clear()
    held.reload()
    searchRef.current?.focus()
  }, t('held.held_done'))

  const take = async (id: string) => {
    const r = await rpc('take_held_ticket', { p_org: s.org, p_id: id })
    const { lines: next, missing } = linesFrom((r.lines ?? []).map((x: any): DraftLine => ({
      product_id: x.product_id, packaging_id: x.packaging_id, qty: Number(x.qty), price: x.unit_price, level: x.price_level ?? null,
      misc: x.misc ? { name: x.misc.name, price: Number(x.misc.price), vat: Number(x.misc.vat_rate ?? s.m.settings.default_vat_rate), code: x.misc.code ?? null } : null,
    })))
    setLines(next)
    setSelected(next.length ? next[next.length - 1].key : null)
    setCustomer(r.customer ?? null)
    setPick(null)
    setQuote(null)
    setDiscount(Number(r.discount) > 0 ? amountText(Number(r.discount), 'en') : '')
    saleId.current = newId()
    setModal(null)
    held.reload()
    toast(missing > 0 ? t('held.missing', { n: missing }) : t('held.taken', { name: r.label }), missing > 0 ? 'bad' : 'ok')
  }

  // ── A debt payment at the till (F10): the ticket in progress stays exactly as it is ──
  const startVersement = () => {
    const owes = customer && Number(customer.balance) > 0
    setPayFor(owes ? customer : null)
    setModal(owes ? 'versement' : 'debtor')
  }
  const versementPaid = (r: any) => {
    setModal(null)
    setPayFor(null)
    setPaid(r)
    // The ticket's own customer, when it is the one who paid, shows the new balance.
    setCustomer((cur: any) => (cur && cur.id === r.customer_id ? { ...cur, balance: Number(r.balance), over_limit: Number(r.balance) > Number(cur.credit_limit) } : cur))
    beep('done', prefs.sound)
    versementDevices(r, shop, words, prefs, deviceFault)
  }

  const drawerHere = prefs.drawer && printsDirectly(prefs)
  const openDrawer = () => run(async () => {
    await approve((approvalId) => rpc('open_drawer', { p_org: s.org, p_register: reg.id, p_reason: null, p_approval_id: approvalId }))
    await kickDrawer(prefs).catch(deviceFault)
  })

  useEffect(() => { searchRef.current?.focus() }, [])

  if (catalog.error) return <Refused error={catalog.error} />
  const families: any[] = catalog.data?.families ?? []
  const sess = reg.open_session!

  return (
    <div ref={fitRef} data-testid="till-fit" className="lg:-mb-6 lg:flex lg:h-[var(--till-h)] lg:min-h-[480px] lg:flex-col">
      {/* One row: the selling area below keeps the height. */}
      <div data-testid="till-head" className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1 className="text-[24px] font-extrabold leading-none tracking-tight text-ink">{t('nav.till')}</h1>
        <HelpButton id="till" />
        <Kicker>{`${reg.name} · ${t('till.open_since', { time: time(sess.opened_at) })}`}</Kicker>
        <div className="ms-auto flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
          <CameraButton />
          <TillsStatus />
          <DeviceStatus />
          <button type="button" data-testid="till-sound" aria-pressed={prefs.sound} aria-label={t(prefs.sound ? 'ux.sound_on' : 'ux.sound_off')} title={t(prefs.sound ? 'ux.sound_on' : 'ux.sound_off')}
            onClick={() => { putPrefs({ sound: !prefs.sound }); beep('ok', !prefs.sound) }}
            className={cx('rounded-btn p-2 hover:bg-panel', prefs.sound ? 'text-brand' : 'text-mute')}>
            {prefs.sound ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>
          {hasPics && (
            <button type="button" data-testid="till-pictures" aria-pressed={prefs.tillPictures} aria-label={t(prefs.tillPictures ? 'pic.till_on' : 'pic.till_off')} title={t(prefs.tillPictures ? 'pic.till_on' : 'pic.till_off')}
              onClick={() => putPrefs({ tillPictures: !prefs.tillPictures })}
              className={cx('rounded-btn p-2 hover:bg-panel', prefs.tillPictures ? 'text-brand' : 'text-mute')}>
              {prefs.tillPictures ? <ImageIcon className="h-4 w-4" /> : <ImageOff className="h-4 w-4" />}
            </button>
          )}
          {canFull && (
            <button type="button" aria-pressed={full} aria-label={t(full ? 'ux.full_leave' : 'ux.full')} title={t(full ? 'ux.full_leave' : 'ux.full')} onClick={toggleFull}
              className="hidden rounded-btn p-2 text-body hover:bg-panel lg:block">
              {full ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
          )}
          <Button variant="ghost" size="sm" className="whitespace-nowrap" icon={<Undo2 className="h-4 w-4" />} onClick={() => setModal('return')} title={t('till.return')}><span className="max-sm:sr-only">{t('till.return')}</span><Keycap k="F8" /></Button>
          {drawerHere && <Button variant="ghost" size="sm" className="whitespace-nowrap" icon={<Inbox className="h-4 w-4" />} busy={busy} onClick={openDrawer} title={t('till.open_drawer')}><span className="max-sm:sr-only">{t('till.open_drawer')}</span></Button>}
          {canCollect && <Button variant="ghost" size="sm" className="whitespace-nowrap" icon={<HandCoins className="h-4 w-4" />} onClick={startVersement} title={t('tillfast.versement')}><span className="max-sm:sr-only">{t('tillfast.versement')}</span><Keycap k="F10" /></Button>}
          <Button variant="ghost" size="sm" className="whitespace-nowrap" icon={<ArrowDownLeft className="h-4 w-4" />} onClick={() => setModal('cash')} title={t('till.cash_move')}><span className="max-sm:sr-only">{t('till.cash_move')}</span></Button>
          <Button variant="secondary" size="sm" className="whitespace-nowrap" icon={<Lock className="h-4 w-4" />} onClick={() => setModal('close')}>{t('till.close')}</Button>
        </div>
      </div>
      <TillHelpHint />
      <div className={cx('grid grid-cols-[minmax(0,1fr)] gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_400px] lg:grid-rows-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_420px]', lines.length > 0 && 'pb-36 lg:pb-0')}>
        {/* Products */}
        <div className="min-w-0 lg:flex lg:min-h-0 lg:flex-col">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
            <input ref={searchRef} className="input ps-9 pe-10 lg:pe-16" placeholder={t('till.search')} value={search} data-keys="pass"
              onChange={(e) => { const n = parseTimes(e.target.value); if (n !== null) { qk.setTimes(n); setSearch('') } else setSearch(e.target.value) }}
              onKeyDown={(e) => {
                // The Enter is the search box's own: once read here, no window opened by it (the unknown code's
                // choice) may take the same key press as its own "Enter".
                if (e.key === 'Enter' && !e.nativeEvent.defaultPrevented) { e.preventDefault(); onSearchEnter() }
              }} />
            <span className="pointer-events-none absolute end-3 top-1/2 flex -translate-y-1/2 items-center text-mute"><ScanBarcode className="h-4 w-4" /><Keycap k="F2" /></span>
          </div>
          <div data-testid="till-families" className="no-scrollbar mt-3 flex max-w-full gap-2 overflow-x-auto overscroll-x-contain pb-1">
            {canMisc && (
              <button type="button" onClick={() => setMiscFor({ code: null })}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-dashed border-brand px-3.5 py-1.5 text-[13px] font-bold text-brand hover:bg-brand-tint">
                <Plus className="h-3.5 w-3.5" />{t('till.misc')}
              </button>
            )}
            {hasTop && (
              <FamilyChip active={onTop} onClick={() => { setFrequent(true); setFamily(null); putPrefs({ tillFrequent: true }) }}>
                <span data-testid="till-frequent" className="inline-flex items-center gap-1"><Star className="h-3.5 w-3.5" />{t('ux.frequent')}</span>
              </FamilyChip>
            )}
            <FamilyChip active={!family && !onTop} onClick={() => { setFamily(null); setFrequent(false); putPrefs({ tillFrequent: false }) }}>{t('common.all')}</FamilyChip>
            {families.map((f) => <FamilyChip key={f.id} active={family === f.id} onClick={() => setFamily(f.id)}>{nm(f)}</FamilyChip>)}
          </div>
          <div data-testid="till-tiles" className="thin-scroll lg:-mx-1 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:px-1 lg:pb-2">
          {catalog.loading && !catalog.data ? <Spinner /> : shown.length === 0 ? <Empty icon={<Search className="h-5 w-5" />} title={t('till.nothing_found')} /> : (
            <div className="mt-3 grid grid-cols-2 gap-2 pt-1 sm:grid-cols-[repeat(auto-fill,minmax(148px,1fr))]">
              {shown.slice(0, pages * TILE_PAGE).map((p) => {
                const out = p.stock !== null && p.stock <= 0
                const low = p.stock !== null && p.stock > 0 && p.stock <= p.min_stock
                const have = inTicket.get(p.id) ?? 0
                const onPromo = running.find((pr) => promoTakes(pr, p, null, level))
                return (
                  <div key={p.id} className={cx('group relative flex flex-col rounded-card border bg-white p-2.5 text-start shadow-card transition hover:border-brand', have > 0 ? 'border-brand' : 'border-line')}>
                    <button type="button" data-tile="" className="flex flex-1 flex-col justify-between text-start" onClick={(e) => { add(p); e.currentTarget.blur() }}>
                      {/* The picture, or a quiet mark for a product that has none yet: every tile keeps the same height. */}
                      {showPics && (
                        <span data-tile-picture="" className={cx('mb-1.5 flex h-[76px] w-full items-center justify-center overflow-hidden rounded-[10px]', out && 'opacity-60')}>
                          <ProductPicture id={p.id} className="h-full w-full object-contain" empty={<Package className="h-6 w-6 text-line" aria-hidden />} />
                        </span>
                      )}
                      <div className={cx('line-clamp-2 min-h-[36px] text-[13.5px] font-bold leading-[18px]', out ? 'text-body' : 'text-ink')}>{nm(p)}</div>
                      <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                        <span className="num text-[17px] font-extrabold tracking-tight text-brand">{money(p.prices[level], false)}
                          {' '}<span className="text-[10.5px] font-bold text-mute">{lang === 'ar' ? 'درهم' : 'DH'}{p.sold_by_weight ? ` / ${t('unit.kg')}` : ''}</span>
                        </span>
                        {/* What is left on the shelf: the word when there is none, the number otherwise (orange when low). */}
                        {p.stock !== null && (out
                          ? <span data-stock="out" className="rounded-full bg-bad-tint px-1.5 py-px text-[11px] font-bold text-bad">{t('stock.out')}</span>
                          : <span data-stock={low ? 'low' : 'ok'} title={`${t('stock.short')} ${qty(p.stock)}`} className={cx('num inline-flex items-center gap-1 text-[11.5px] font-bold', low ? 'rounded-full bg-warn-tint px-1.5 py-px text-warn' : 'text-mute')}>
                              <Package className="h-3 w-3" aria-hidden /><span className="sr-only">{t('stock.short')} </span>{qty(p.stock)}
                            </span>)}
                      </div>
                    </button>
                    {p.packagings.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1">
                        {p.packagings.map((k) => (
                          <button key={k.id} type="button" onClick={() => add(p, k)} title={money(k.prices[level])}
                            className="rounded-full border border-brand-lav bg-brand-tint px-2 py-0.5 text-[11.5px] font-bold text-brand hover:bg-brand hover:text-white">
                            + {nm(k)}
                          </button>
                        ))}
                      </div>
                    )}
                    {onPromo && <span data-promo-tile="" title={onPromo.name} className="pointer-events-none absolute -top-2 start-2 rounded-full bg-ok px-1.5 py-px text-[11px] font-extrabold text-white shadow-card">{t('promo.tag')} {promoShort(onPromo, money)}</span>}
                    {have > 0 && <span data-have="" className="num pointer-events-none absolute -top-2 end-2 rounded-full bg-brand px-1.5 py-px text-[11.5px] font-extrabold text-white shadow-card" dir="ltr">× {qty(have)}</span>}
                  </div>
                )
              })}
            </div>
          )}
          {shown.length > pages * TILE_PAGE && (
            <div className="mt-3 flex flex-wrap items-center justify-center gap-3 text-[13px] text-body">
              <span>{t('till.tiles_shown', { n: pages * TILE_PAGE, total: shown.length })}</span>
              <Button variant="soft" size="sm" onClick={() => setPages((n) => n + 1)}>{t('till.tiles_more')}</Button>
            </div>
          )}
          </div>
        </div>

        {/* Ticket */}
        <div ref={ticketRef} className="scroll-mt-4 lg:flex lg:min-h-0 lg:flex-col">
          <WindowCard className="lg:flex lg:min-h-0 lg:flex-1 lg:flex-col" title={t('till.ticket')} right={lines.length > 0 && (
            <button type="button" onClick={askClear} className={cx('inline-flex items-center gap-1 text-[12px] font-bold hover:text-bad', sureClear ? 'text-bad' : 'text-body')}><Trash2 className="h-3.5 w-3.5" />{sureClear ? t('till.empty_sure', { n: lines.length }) : t('till.empty_ticket')}</button>
          )}>
            <button type="button" onClick={() => setModal('customer')} className="flex w-full items-center gap-3 border-b border-line px-4 py-3 text-start hover:bg-brand-tint/50">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-tint text-brand"><UserRound className="h-4 w-4" /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-bold text-ink">{customer ? customer.name : t('till.walk_in')}</span>
                <span className="block truncate text-[12px] text-body">
                  {customer ? `${t('customers.owes')} ${money(customer.balance)} · ${t('customers.limit')} ${money(customer.credit_limit)}` : t('till.pick_customer')}
                </span>
                {customer && loyalty?.enabled && cardPoints != null && (
                  <span data-testid="till-card-points" className="block truncate text-[12px] font-bold text-brand">{t('promo.points_have', { n: cardPoints, value: money(r2(cardPoints * loyalty.point_value)) })}</span>
                )}
              </span>
              {!canLevel && <Badge tone="brand">{t(`level.${level}`)}</Badge>}
              <Keycap k="F4" />
            </button>
            {!customer && loyalty?.enabled && loyalty.can_card && (
              <button type="button" data-testid="till-card" onClick={() => setModal('card')} className="flex w-full items-center gap-2 border-b border-line px-4 py-2 text-start text-[13px] font-bold text-brand hover:bg-brand-tint/50">
                <Star className="h-4 w-4 shrink-0" aria-hidden />{t('promo.card_button')}
              </button>
            )}
            {canLevel && (
              <div role="radiogroup" aria-label={t('till.ticket_level')} className="grid grid-cols-3 gap-1.5 border-b border-line px-3 py-2">
                {(['detail', 'demi_gros', 'gros'] as Level[]).map((v) => (
                  <button key={v} type="button" role="radio" aria-checked={level === v} onClick={() => chooseLevel(v)}
                    className={cx('h-9 truncate rounded-btn px-1 text-[13px] font-extrabold transition-colors', level === v ? 'bg-brand text-white' : 'border border-line bg-white text-body hover:border-brand hover:text-brand')}>
                    {t(`level.${v}`)}
                  </button>
                ))}
              </div>
            )}

            {quote && (
              <div data-testid="till-quote" className="flex items-center gap-2 border-b border-line bg-brand-tint/60 px-4 py-2 text-[13px] font-bold text-brand">
                <FileSignature className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{t('offer.till_banner', { number: quote.number })}</span>
                <button type="button" onClick={() => setQuote(null)} className="rounded-btn px-2 py-0.5 text-[12px] underline decoration-dotted underline-offset-2 hover:bg-white/60">{t('offer.till_detach')}</button>
              </div>
            )}
            {offer && (
              <div className="border-b border-line bg-warn-tint/50 px-4 py-3">
                <div className="text-[13.5px] font-bold text-ink">{t('till.kept_title', { date: date(offer.saved_at, true), n: offer.lines.length })}</div>
                {lines.length > 0 && <div className="mt-0.5 text-[12.5px] text-body">{t('held.finish_first')}</div>}
                <div className="mt-2 flex flex-wrap justify-end gap-2">
                  <Button size="sm" variant="ghost" icon={<Trash2 className="h-4 w-4" />} onClick={dropOffer}>{t('till.kept_drop')}</Button>
                  <Button size="sm" disabled={lines.length > 0} icon={<RotateCcw className="h-4 w-4" />} onClick={takeOffer}>{t('till.kept_take')}</Button>
                </div>
              </div>
            )}
            {(qk.times !== null || qk.typed !== '') && (
              <div data-testid="qty-keys" className="flex items-center gap-2 border-b border-line bg-brand-tint/60 px-4 py-2 text-[13.5px] font-bold text-brand">
                <span className="num rounded-btn bg-brand px-2 py-0.5 text-[16px] font-extrabold text-white" dir="ltr">{qk.typed !== '' ? qk.typed : `× ${qty(qk.times!)}`}</span>
                <span className="min-w-0 flex-1 truncate">{qk.typed !== '' ? t('till.qty_typed') : t('till.qty_times', { n: qty(qk.times!) })}</span>
                {qk.times !== null && qk.typed === '' && <button type="button" onClick={() => qk.setTimes(null)} className="rounded-btn p-1 hover:bg-white/60" aria-label={t('common.cancel')}><X className="h-4 w-4" /></button>}
              </div>
            )}
            {lines.length === 0 ? (
              <div className="lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
                {lastSale && !receipt && (
                  <LastSale sale={lastSale} onSee={() => setReceipt(lastSale)} onPrint={() => printTicket(lastSale, words, prefs).catch(deviceFault)} />
                )}
                {lastSale && !receipt
                  ? <div className="px-6 pb-4 pt-1 text-center"><div className="text-[14px] font-bold text-ink">{t('till.ticket_empty')}</div><div className="mt-0.5 text-[13px] text-body">{t('till.ticket_empty_sub')}</div></div>
                  : <Empty icon={<ShoppingCart className="h-5 w-5" />} title={t('till.ticket_empty')} sub={t('till.ticket_empty_sub')} />}
              </div>
            ) : (
              <ul ref={linesRef} data-testid="till-lines" className="thin-scroll relative max-h-[46vh] divide-y divide-line overflow-y-auto lg:max-h-none lg:min-h-0 lg:flex-1">
                {lines.map((l) => {
                  const weight = byWeight(l)
                  const step = weight ? 0.5 : 1
                  // The line in hand opens with its − and +, its price and its level; the others stay on one
                  // short row (quantity, name, total), so a long ticket shows twice as many lines. The same
                  // elements serve both: only their places change, and a box being typed in keeps its cursor.
                  const on = l.key === selected
                  const c = costOf(l)
                  const label = l.misc ? miscShown(l.misc.name, t('till.misc')) : `${nm(l.product!)}${l.pack ? ` · ${nm(l.pack)}` : ''}`
                  return (
                    <li key={l.key} data-line={l.key} data-open={on ? '' : undefined} aria-selected={on} onClick={() => setSelected(l.key)}
                      className={cx('grid cursor-pointer items-center gap-x-2 px-4',
                        on ? 'grid-cols-[minmax(0,1fr)_auto] gap-y-1 bg-brand-tint/40 py-2 shadow-[inset_3px_0_0_var(--tw-shadow-color)] shadow-brand'
                          : 'grid-cols-[auto_minmax(0,1fr)_auto] py-1.5 hover:bg-panel/60')}>
                      <div title={label} className={cx('min-w-0 truncate font-bold text-ink', on ? 'col-start-1 row-start-1 text-[14px]' : 'col-start-2 row-start-1 text-[13.5px] leading-tight')}>
                        {label}
                        {l.misc && <span className="ms-1.5 rounded-full bg-warn-tint px-1.5 py-px text-[10.5px] font-bold text-warn">{t('till.misc_badge')}</span>}
                      </div>
                      <div className={cx('num font-extrabold text-ink', on ? 'col-start-2 row-start-1 text-end text-[15px]' : 'col-start-3 row-span-2 row-start-1 self-center text-[14.5px]')}>{money(totalOf(l), false)}</div>
                      <div className={cx('flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1', on ? 'col-start-1 row-start-2' : 'col-start-2 row-start-2')}>
                        {l.misc ? <span className="num text-[12.5px] text-body">{money(l.misc.price, false)}</span>
                          : <PriceEdit value={priceOf(l)} list={listPrice(l)} onChange={(v) => setLines((cur) => cur.map((x) => x.key === l.key ? { ...x, price: v } : x))} />}
                        {!l.misc && !(on && canLevel) && l.level ? <span className="mt-0.5"><Badge tone="brand">{t(`level.${l.level}`)}</Badge></span> : null}
                        {!l.misc && !offerOf(l).o.typed && soldLevel(l) !== levelOf(l) && <Badge tone="ok">{t('till.step_earned', { level: t(`level.${soldLevel(l)}`) })}</Badge>}
                        {!l.misc && (() => { const { o } = offerOf(l); return o.promo ? <PromoTag promo={o.promo} saving={o.saving} free={o.free} /> : null })()}
                        {on && !l.misc && (() => { const n = nextStep(l); return n ? <span className="text-[12px] font-bold text-body">{t('till.step_next', { n: qty(n.missing), level: t(`level.${n.level}`) })}</span> : null })()}
                        {c !== null && priceOf(l) < c && <Badge tone="bad">{t('till.below_cost', { cost: money(c) })}</Badge>}
                      </div>
                      <div dir="ltr" className={cx('flex shrink-0 items-center', on ? 'col-start-2 row-start-2 gap-1.5' : 'col-start-1 row-span-2 row-start-1 gap-1 self-center')}>
                        {on && <button key="minus" type="button" aria-label="−" onClick={() => setQty(l.key, r2(l.qty - step))} className="flex h-10 w-10 items-center justify-center rounded-btn border border-line bg-white hover:border-brand hover:text-brand lg:h-9 lg:w-9"><Minus className="h-4 w-4" /></button>}
                        <input key="qty" data-qty="" aria-label={t('till.qty')} inputMode="decimal" value={String(l.qty)}
                          className={cx('num rounded-btn border border-line bg-white text-center font-extrabold outline-none focus:border-brand', on ? 'h-10 w-20 text-[17px] lg:h-9 lg:w-16' : 'h-8 w-12 text-[14px]', !on && String(l.qty).length > 4 && 'w-14')}
                          onChange={(e) => { const v = Number(e.target.value.replace(',', '.')); if (!Number.isNaN(v)) setQty(l.key, weight || l.misc ? Math.round(v * 1000) / 1000 : Math.floor(v)) }} />
                        {on && <button key="plus" type="button" aria-label="+" onClick={() => setQty(l.key, r2(l.qty + step))} className="flex h-10 w-10 items-center justify-center rounded-btn border border-line bg-white hover:border-brand hover:text-brand lg:h-9 lg:w-9"><Plus className="h-4 w-4" /></button>}
                        {weight && <span key="kg" className="text-[11.5px] font-bold text-mute">{t('unit.kg')}</span>}
                        {on && <button key="x" type="button" onClick={(e) => { e.stopPropagation(); setQty(l.key, 0) }} className="rounded-btn p-1.5 text-mute hover:bg-bad-tint hover:text-bad" aria-label={t('common.remove')}><X className="h-4 w-4" /></button>}
                      </div>
                      {on && canLevel && !l.misc && (
                        // The three prices of this article, each a key with its amount: one tap sets this line
                        // only, and the other lines keep theirs. A price the product does not have cannot be taken.
                        <div role="radiogroup" aria-label={t('till.line_level')} data-line-levels="" className="col-span-2 row-start-3 grid grid-cols-3 gap-1.5 pt-0.5">
                          {(['detail', 'demi_gros', 'gros'] as Level[]).map((v) => {
                            const P = pricesOf(l)
                            const mine = (l.price == null ? soldLevel(l) : levelOf(l)) === v
                            const none = !mine && (v === 'demi_gros' ? !(P.demi_gros < P.detail) : v === 'gros' ? !(P.gros < P.demi_gros) : false)
                            return (
                              <button key={v} type="button" role="radio" aria-checked={mine} aria-label={t(`level.${v}`)} data-level={v} disabled={none}
                                onClick={(e) => { e.stopPropagation(); setLineLevel(l.key, v) }}
                                className={cx('flex h-11 min-w-0 flex-col items-center justify-center rounded-btn px-1 leading-tight transition-colors',
                                  mine ? 'bg-brand text-white' : none ? 'cursor-not-allowed border border-dashed border-line bg-panel/40 text-mute' : 'border border-line bg-white text-body hover:border-brand hover:text-brand')}>
                                <span className="max-w-full truncate text-[11.5px] font-bold">{t(`level.${v}`)}</span>
                                <span className="num text-[13.5px] font-extrabold" dir="ltr">{none ? '—' : money(P[v], false)}</span>
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
            {/* The keys are recalled while the ticket is short; a long one keeps the room for its lines. */}
            {lines.length > 1 && lines.length < 6 && <div className="hidden px-4 pb-2 pt-1 text-[11.5px] text-mute lg:block">{t('till.keys_hint')}</div>}

            <div className="shrink-0 space-y-2 border-t border-line bg-panel/50 px-4 py-3">
              <div className="flex items-center justify-between gap-3 text-[13.5px] text-body">
                <span>{t('ticket.discount')}</span>
                <span className="flex items-center gap-1.5" dir="ltr">
                  <input className="num h-8 w-24 rounded-btn border border-line bg-white px-2 text-end text-[14px] font-bold outline-none focus:border-brand" inputMode="decimal" placeholder="0" value={discount}
                    onChange={(e) => setDiscount(e.target.value.replace(',', '.'))} />
                  <span className="text-[12px] font-bold text-mute">{lang === 'ar' ? 'درهم' : 'DH'}</span>
                </span>
              </div>
              {noteOpen ? (
                <input className="input h-9 text-[13.5px]" maxLength={200} placeholder={t('till.note_ph')} aria-label={t('common.note')} value={note} onChange={(e) => setNote(e.target.value)} />
              ) : (
                <button type="button" onClick={() => setNoteOpen(true)} className="text-[12.5px] font-bold text-body underline decoration-dotted underline-offset-2 hover:text-brand">{t('till.add_note')}</button>
              )}
              {discNeedsCode && <Note tone="warn">{t('till.discount_needs_code', { max: maxPct })}</Note>}
              {promoSaving > 0 && (
                <div data-testid="till-promo-saving" className="flex items-center justify-between gap-3 text-[13.5px] font-bold text-ok">
                  <span>{t('promo.till_saving')}</span><span className="num">{'\u200E'}− {money(promoSaving)}</span>
                </div>
              )}
              <div className="flex items-end justify-between gap-3">
                <span className="min-w-0">
                  <span className="block text-[14px] font-bold text-ink">{t('ticket.total')}</span>
                  {lines.length > 0 && <span data-testid="till-count" className="block truncate text-[12px] text-body">{t('till.bar_lines', { n: lines.length })} · {t('till.items', { n: qty(count) })}</span>}
                </span>
                <span className="num text-[32px] font-extrabold leading-none tracking-tight text-ink">{money(total)}</span>
              </div>
              <div className="flex gap-2">
                <Button variant="soft" size="sm" className="flex-1 whitespace-nowrap" icon={<PauseCircle className="h-4 w-4" />} disabled={lines.length === 0 || !!quote} onClick={() => setModal('hold')}>{t('till.hold')}<Keycap k="F3" /></Button>
                <Button variant="ghost" size="sm" className="whitespace-nowrap" icon={<RotateCcw className="h-4 w-4" />} onClick={() => setModal('held')}>
                  {t('till.held')}{heldRows.length > 0 && <Badge tone="brand">{heldRows.length}</Badge>}<Keycap k="F7" />
                </Button>
              </div>
              <Button size="lg" className="w-full" arrow disabled={lines.length === 0} onClick={() => setModal('pay')}>{t('till.pay')}<Keycap k="F9" /></Button>
            </div>
          </WindowCard>
        </div>
      </div>

      {/* Phone and narrow windows: the total and "Encaisser" stay in view at the bottom, above the phone menu. */}
      {lines.length > 0 && (
        <div data-testid="till-bar" className="no-print fixed inset-x-3 bottom-[68px] z-20 flex items-center gap-2 rounded-card bg-brand p-2 text-white shadow-pop lg:hidden">
          <button type="button" onClick={() => ticketRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-btn px-2 py-1.5 text-start hover:bg-white/10">
            <ChevronUp className="h-4 w-4 shrink-0" />
            <span className="min-w-0">
              <span className="block truncate text-[12.5px] font-bold text-white/80">{t('till.bar_lines', { n: lines.length })} · {t('till.items', { n: qty(count) })}</span>
              <span className="num block text-[18px] font-extrabold leading-tight">{money(total)}</span>
            </span>
          </button>
          <button type="button" onClick={() => setModal('pay')} aria-label={t('till.bar_pay', { amount: money(total) })}
            className="shrink-0 rounded-btn bg-white px-4 py-2.5 text-[15px] font-extrabold text-brand hover:bg-brand-tint">
            {t('till.pay')}
          </button>
        </div>
      )}

      {modal === 'customer' && <CustomerPicker onClose={() => setModal(null)} onPick={(c) => { setCustomer(c); setPick(null); setModal(null) }} />}
      {modal === 'pay' && <PayModal total={total} customer={customer} busy={busy} refRequired={prefs.cardRefRequired} collect={canCollect && !quote}
        points={customer ? pointsOffer(loyalty, cardPoints ?? 0, total) : null} onClose={() => setModal(null)} onPay={pay} />}
      {modal === 'card' && <LoyaltyCardDialog onClose={() => setModal(null)} onCard={(c) => { setCustomer(c); setPick(null); setModal(null); searchRef.current?.focus() }} />}
      {modal === 'debtor' && <CustomerPicker debtors onClose={() => { setModal(null); searchRef.current?.focus() }} onPick={(c) => { if (c) { setPayFor(c); setModal('versement') } }} />}
      {modal === 'versement' && payFor && (
        <VersementDialog key={payFor.id} customer={payFor} registerId={reg.id} onPickOther={() => setModal('debtor')}
          onClose={() => { setModal(null); setPayFor(null); searchRef.current?.focus() }} onPaid={versementPaid} />
      )}
      {paid && <VersementDone r={paid} onBack={() => { setPaid(null); searchRef.current?.focus() }} />}
      {modal === 'hold' && <HoldDialog suggestion={customer?.name ?? ''} lines={lines.length} total={total} busy={busy} onClose={() => setModal(null)} onHold={hold} />}
      {modal === 'held' && <HeldList registerId={reg.id} canTake={lines.length === 0} onClose={() => setModal(null)} onTake={take} onChanged={held.reload} />}
      {modal === 'return' && <FindTicket onClose={() => setModal(null)} onPick={(id) => {
        setModal(null)
        setPaper({ id, mode: 'return' })
        rpc('get_sale', { p_org: s.org, p_sale_id: id }).then((sale: any) => { paperIds.current = (sale.lines ?? []).flatMap((l: any) => (l.product_id ? [l.product_id] : [])) }).catch(() => {})
      }} />}
      {modal === 'close' && <CloseTill onClose={() => setModal(null)} />}
      {modal === 'cash' && <CashMove onClose={() => setModal(null)} />}
      {weighing && <WeightDialog product={weighing.product} price={weighing.price} onClose={() => setWeighing(null)} onOk={(kg) => { addQty(weighing.product, null, kg); setWeighing(null) }} />}
      {unknown && (
        <UnknownCode code={unknown} onClose={() => { setUnknown(null); searchRef.current?.focus() }}
          onMisc={() => { setMiscFor({ code: unknown }); setUnknown(null) }}
          onCreate={() => { setCreating(unknown); setUnknown(null) }} />
      )}
      {miscFor && <MiscDialog code={miscFor.code} onClose={() => setMiscFor(null)} onOk={(m, q) => { addMisc(m, q); setMiscFor(null) }} />}
      {creating !== null && (
        <QuickProduct code={creating} families={families} warehouse={reg.warehouse_id} onClose={() => setCreating(null)}
          onDone={async (id) => {
            setCreating(null)
            const [p] = await refresh([id]).catch(() => [] as TillProduct[])
            if (p) add(p)
          }} />
      )}
      {paper && <TicketModal id={paper.id} initial={paper.mode} onClose={() => { const ids = paperIds.current; paperIds.current = []; setPaper(null); refresh(ids).catch(() => {}) }} />}
      {receipt && !paper && (
        <Modal title={t('till.sold', { code: receipt.ticket_code })} onClose={() => setReceipt(null)}
          footer={<>
            <Button variant="ghost" icon={<FileText className="h-4 w-4" />} onClick={() => setPaper({ id: receipt.id, mode: 'invoice' })}>{t('tickets.invoice')}</Button>
            <Button variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={() => printTicket(receipt, words, prefs).catch(deviceFault)}>{t('common.print')}</Button>
            <Button arrow onClick={() => { setReceipt(null); searchRef.current?.focus() }}>{t('till.next_customer')}</Button>
          </>}>
          <SoldPanel sale={receipt} />
          <TicketView sale={receipt} paper={prefs.paper} />
        </Modal>
      )}
    </div>
  )
}

/** What the caissier must do with the money, in figures read from across the counter: the change to give back, or the credit written. */
function SoldPanel({ sale }: { sale: any }) {
  const { t, money } = useI18n()
  const change = Number(sale.change_given ?? 0)
  const credit = Number(sale.credit_amount ?? 0)
  const v = sale.versement
  return (
    <div data-testid="sold-panel" className={cx('mb-4 rounded-card px-4 py-3', change > 0 ? 'bg-ok-tint' : credit > 0 ? 'bg-warn-tint' : 'bg-panel')}>
      {v && <div data-testid="sold-versement" className="mb-2 text-[13.5px] font-bold text-brand">{t('tillfast.sold_versement', { amount: money(v.amount), balance: money(v.balance_after ?? v.balance) })}</div>}
      {change > 0 ? (
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
          <div className="min-w-0">
            <div className="text-[12px] font-extrabold uppercase tracking-wider text-ok">{t('ux.change_due')}</div>
            <div className="mt-0.5 text-[12.5px] text-body">{t('ux.received_total', { received: money(cashReceived(sale)), total: money(sale.total) })}</div>
          </div>
          <div data-testid="sold-change" className="num text-[40px] font-extrabold leading-none tracking-tight text-ok">{money(change)}</div>
        </div>
      ) : credit > 0 ? (
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
          <div className="min-w-0">
            <div className="text-[12px] font-extrabold uppercase tracking-wider text-warn">{t('ticket.on_credit')}</div>
            <div className="mt-0.5 text-[12.5px] text-body">{sale.customer?.name ? `${sale.customer.name} · ` : ''}{t('ux.total_of', { total: money(sale.total) })}</div>
          </div>
          <div className="num text-[32px] font-extrabold leading-none tracking-tight text-warn">{money(credit)}</div>
        </div>
      ) : (
        <div className="flex items-center gap-2 text-[15px] font-bold text-ink"><Check className="h-5 w-5 shrink-0 text-ok" />{t('ux.paid_exact', { total: money(sale.total) })}</div>
      )}
      {(Number(sale.points_earned ?? 0) > 0 || Number(sale.points_used ?? 0) > 0) && (
        <div data-testid="sold-points" className="mt-2 text-[13px] font-bold text-brand">
          {Number(sale.points_used ?? 0) > 0 && <span>{t('promo.ticket_points_used', { n: Number(sale.points_used), value: money(sale.points_value) })} · </span>}
          {t('promo.ticket_points_earned', { n: Number(sale.points_earned ?? 0) })} · {t('promo.ticket_points_card', { n: Number(sale.points_balance ?? 0) })}
        </div>
      )}
    </div>
  )
}

/** The last sale, kept on the empty ticket: its change, and a way back to its paper. */
function LastSale({ sale, onSee, onPrint }: { sale: any; onSee: () => void; onPrint: () => void }) {
  const { t, money } = useI18n()
  const change = Number(sale.change_given ?? 0)
  const credit = Number(sale.credit_amount ?? 0)
  return (
    <div data-testid="till-last" className="m-3 rounded-card border border-line bg-panel/60 p-3">
      <div className="flex items-center gap-1.5 text-[11.5px] font-extrabold uppercase tracking-wider text-mute">
        <Check className="h-3.5 w-3.5 text-ok" />{t('ux.last_ticket')}<span className="num text-ink" dir="ltr">{sale.ticket_code}</span>
      </div>
      <div className="mt-2 flex items-end justify-between gap-3">
        <div>
          <div className="text-[12px] text-body">{t('ticket.total')}</div>
          <div className="num text-[18px] font-extrabold leading-tight text-ink">{money(sale.total)}</div>
        </div>
        {change > 0 && (
          <div className="text-end">
            <div className="text-[12px] font-bold text-ok">{t('ux.change_due')}</div>
            <div className="num text-[22px] font-extrabold leading-tight text-ok">{money(change)}</div>
          </div>
        )}
        {change <= 0 && credit > 0 && (
          <div className="text-end">
            <div className="text-[12px] font-bold text-warn">{t('ticket.on_credit')}</div>
            <div className="num text-[18px] font-extrabold leading-tight text-warn">{money(credit)}</div>
          </div>
        )}
      </div>
      <div className="mt-2 flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="ghost" icon={<Printer className="h-4 w-4" />} onClick={onPrint}>{t('ux.reprint')}</Button>
        <Button size="sm" variant="soft" icon={<FileText className="h-4 w-4" />} onClick={onSee}>{t('ux.see_ticket')}</Button>
      </div>
    </div>
  )
}

/** "Retour": find the ticket the goods came with, by its number or the customer's name. */
function FindTicket({ onClose, onPick }: { onClose: () => void; onPick: (id: string) => void }) {
  const { t, money, date } = useI18n()
  const s = useSession()
  const [q, setQ] = useState('')
  const list = useLoad(() => rpc('list_sales', { p_org: s.org, p_filter: { q: q.trim() || null, status: 'completed', limit: 8 } }), [s.org, q])
  const rows: any[] = list.data ?? []
  return (
    <Modal title={t('till.return_title')} sub={t('till.return_sub')} onClose={onClose} help={<HelpButton id="till.return" />}>
      <div className="space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mute" />
          <input className="input ps-9" autoFocus data-scan="own" value={q} placeholder={t('tickets.search')} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && rows[0]) onPick(rows[0].id) }} />
        </div>
        {list.error ? <Refused error={list.error} /> : list.loading && !list.data ? <Spinner /> : rows.length === 0 ? <Empty title={t('tickets.none')} /> : (
          <ul className="space-y-1.5">
            {rows.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => onPick(r.id)} className="flex w-full items-center gap-3 rounded-btn border border-line px-3 py-2 text-start hover:border-brand">
                  <span className="num font-bold text-ink" dir="ltr">{r.ticket_code}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px] text-body">{r.customer_name ?? t('till.walk_in')} · <span className="num">{date(r.created_at, true)}</span></span>
                  <span className="num font-bold text-ink">{money(r.total)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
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
  const { t, money, lang } = useI18n()
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  if (editing) {
    const done = () => { const v = Number(text.replace(',', '.')); onChange(text === '' || Number.isNaN(v) || v === list ? null : r2(v)); setEditing(false) }
    return <input autoFocus dir="ltr" className="num mt-0.5 h-7 w-24 rounded-[7px] border border-brand px-2 text-[13px] font-bold outline-none" inputMode="decimal" value={text}
      onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done() }} />
  }
  return (
    <button type="button" onClick={() => { setText(value.toFixed(2).replace('.', lang === 'en' ? '.' : ',')); setEditing(true) }} className="num mt-0.5 text-[12.5px] text-body underline decoration-dotted underline-offset-2 hover:text-brand">
      {money(value, false)}{value !== list && <span className="ms-1.5 rounded-full bg-warn-tint px-1.5 py-px text-[10.5px] font-bold text-warn no-underline">{t('till.price_changed')}</span>}
    </button>
  )
}

// ───────── Choosing the customer ─────────
/** The till's customer picker (F4). With `debtors`, for a debt payment: only customers who owe, no walk-in, no new one. */
function CustomerPicker({ onClose, onPick, debtors = false }: { onClose: () => void; onPick: (c: any | null) => void; debtors?: boolean }) {
  const { t, money } = useI18n()
  const s = useSession()
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const { busy, run } = useAction()
  const list = useLoad(() => rpc('list_customers', { p_org: s.org, p_search: q || null, p_only_debtors: debtors }), [q])
  return (
    <Modal title={debtors ? t('tillfast.pick_debtor') : t('till.choose_customer')} sub={debtors ? t('tillfast.versement_sub') : t('till.choose_customer_sub')} onClose={onClose}>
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
          {!debtors && (
            <button type="button" onClick={() => onPick(null)} className="flex w-full items-center gap-3 rounded-btn border border-line px-3 py-2.5 text-start hover:border-brand">
              <UserRound className="h-4 w-4 text-mute" /><span className="flex-1 text-[14px] font-bold text-ink">{t('till.walk_in')}</span><Badge>{t('level.detail')}</Badge>
            </button>
          )}
          {debtors && list.data && list.data.length === 0 && <Empty icon={<HandCoins className="h-5 w-5" />} title={t('tillfast.no_debtor')} />}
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
          {!debtors && s.can('customers.create') && <Button variant="soft" className="w-full" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>{t('customers.new')}</Button>}
        </div>
      )}
    </Modal>
  )
}

// ───────── Cash in / out of the drawer ─────────
function CashMove({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const s = useSession()
  const approve = useApproval()
  const { busy, run } = useAction()
  const [kind, setKind] = useState<'cash_out' | 'cash_in' | 'expense'>('cash_out')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [category, setCategory] = useState<(typeof TILL_CATEGORIES)[number]>('supplies')
  // One id for this expense, so a retry after the manager's code never pays it twice.
  const [clientId] = useState(newId)
  const withCharges = s.has('charges')
  const expense = kind === 'expense'
  const minNote = expense ? 3 : 2
  return (
    <Modal title={t('till.cash_move')} sub={expense ? t('till.expense_sub') : t('till.cash_move_sub')} onClose={onClose} help={<HelpButton id="till.cash" />}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!(Number(amount) > 0) || note.trim().length < minNote} onClick={() => run(async () => {
          const session = s.register!.open_session!.id
          if (expense) {
            await approve((approvalId) => rpc('till_expense', { p_org: s.org, p_session: session, p_expense: { category, amount: Number(amount), note: note.trim(), client_uuid: clientId }, p_approval_id: approvalId }))
          } else {
            await approve((approvalId) => rpc('cash_in_out', { p_org: s.org, p_session: session, p_kind: kind, p_amount: Number(amount), p_note: note, p_approval_id: approvalId }))
          }
          onClose()
        }, t('common.saved'))}>{t('common.save')}</Button>
      </>}>
      <div className="space-y-3">
        <Seg value={kind} onChange={setKind} options={[
          { value: 'cash_out', label: t('till.cash_out') },
          { value: 'cash_in', label: t('till.cash_in') },
          ...(withCharges ? [{ value: 'expense' as const, label: t('till.expense') }] : []),
        ]} />
        {expense && (
          <Field label={t('till.expense_category')}>
            <Chips value={category} onChange={setCategory} options={TILL_CATEGORIES.map((c) => ({ value: c, label: t(`expense.${c}`) }))} />
          </Field>
        )}
        <Field label={t('common.amount')}><input className="input num text-[20px] font-bold" dir="ltr" inputMode="decimal" autoFocus aria-label={t('common.amount')} value={amount} onChange={(e) => setAmount(e.target.value.replace(',', '.'))} /></Field>
        <Field label={t('common.reason')} hint={note.trim().length < minNote ? <span data-testid="reason-hint">{t('till.reason_needed')}</span> : undefined}><input className="input" required aria-required="true" aria-label={t('common.reason')} value={note} onChange={(e) => setNote(e.target.value)} placeholder={expense ? t('till.expense_ph') : t('till.cash_reason_ph')} /></Field>
      </div>
    </Modal>
  )
}

/** What a caissier may pay from the drawer: every charge category but salaries. */
const TILL_CATEGORIES = CATEGORIES.filter((c) => c !== 'salary')

// ───────── Closing the till: count the drawer, get the Z report ─────────
// The drawer is counted note by note (a grid of Moroccan notes and coins, the total adding up as one counts), or
// as one typed total on a computer set so. The expected amount and the gap show before closing only to those who
// may see the expected cash (cash.manage); a caissier counts blind and sees the gap on the Z, as before. What
// stays in the drawer for tomorrow is said here too, and the rest is what goes to the bank.
function CloseTill({ onClose }: { onClose: () => void }) {
  const { t, money, lang } = useI18n()
  const s = useSession()
  const { busy, run } = useAction()
  const [prefs, putPrefs] = useDevicePrefs()
  const sessionId = s.register!.open_session!.id
  const summary = useLoad(() => rpc('cash_session_summary', { p_org: s.org, p_session: sessionId }), [sessionId])
  const misc = useLoad(() => rpc('till_misc_summary', { p_org: s.org, p_session: sessionId }), [sessionId])
  const grid = prefs.countGrid
  const [counts, setCounts] = useState<Counts>({})
  const [counted, setCounted] = useState('')
  const [keepText, setKeepText] = useState<string | null>(null)       // null: the day's own opening float, as far as it goes
  const [note, setNote] = useState('')
  const [z, setZ] = useState<any | null>(null)
  if (z) {
    return (
      <Modal title={t('z.title', { n: z.z_no })} sub={t('z.closed_sub')} onClose={async () => { onClose(); await s.reload() }}
        footer={<>
          <Button variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={() => window.print()}>{t('common.print')}</Button>
          <Button arrow onClick={async () => { onClose(); await s.reload() }}>{t('common.done')}</Button>
        </>}>
        <ZReport z={z} misc={misc.data} />
        <CountBlock count={z.count} />
        <PrintCopy><ZReport z={z} misc={misc.data} /><CountBlock count={z.count} /></PrintCopy>
      </Modal>
    )
  }
  const d = summary.data
  const touched = grid ? Object.values(counts).some((v) => v !== '') : counted.trim() !== ''
  const total = grid ? countTotal(counts) : Math.round((Number(counted.replace(',', '.')) || 0) * 100) / 100
  const opening = Number(d?.opening_float ?? 0)
  const keep = keepText === null ? Math.min(opening, total) : Math.round((Number(keepText.replace(',', '.')) || 0) * 100) / 100
  const keepBad = keep < 0 || keep > total
  const deposit = Math.round((total - keep) * 100) / 100
  const seeExpected = d?.expected_cash !== undefined && d?.expected_cash !== null
  const close = () => run(async () => {
    setZ(await rpc('close_cash_session_counted', { p_org: s.org, p_session: sessionId, p_note: note || null,
      p_count: { detail: grid ? countLines(counts) : null, counted: total, keep } }))
  })
  return (
    <Modal wide={grid} title={t('till.close')} sub={t('till.close_sub')} onClose={onClose} help={<HelpButton id="till.close" />}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button busy={busy} disabled={!touched || keepBad} icon={<Lock className="h-4 w-4" />} onClick={close}>{t('till.close_confirm')}</Button>
      </>}>
      {summary.error ? <Refused error={summary.error} /> : !d ? <Spinner /> : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 text-[13.5px] sm:grid-cols-4">
            <Mini k={t('z.tickets')} v={String(d.tickets)} />
            <Mini k={t('z.sales')} v={money(d.sales_total)} />
            <Mini k={t('z.credit_given')} v={money(d.credit_given)} />
            <Mini k={t('z.debt_payments')} v={money(d.debt_payments)} />
          </div>
          {Number(misc.data?.lines) > 0 && <MiscNote misc={misc.data} />}
          <Seg value={grid ? 'grid' : 'total'} onChange={(v) => putPrefs({ countGrid: v === 'grid' })}
            options={[{ value: 'grid', label: t('tillfast.mode_grid') }, { value: 'total', label: t('tillfast.mode_total') }]} />
          {grid
            ? <CountGrid counts={counts} onChange={setCounts} />
            : <Field label={t('z.counted')}><input className="input num text-[22px] font-extrabold" dir="ltr" inputMode="decimal" autoFocus aria-label={t('z.counted')} value={counted} onChange={(e) => setCounted(e.target.value.replace(',', '.'))} /></Field>}
          <div className="space-y-2">
            <div className="flex items-end justify-between gap-3 rounded-card border-2 border-brand px-4 py-3">
              <span className="text-[14px] font-extrabold text-ink">{t('tillfast.total_counted')}</span>
              <span data-testid="count-total" className="num text-[30px] font-extrabold leading-none tracking-tight text-ink">{money(total)}</span>
            </div>
            {seeExpected ? <>
              <div data-testid="count-expected" className="px-1 text-[14px] font-bold text-body">{t('z.expected_now', { amount: money(d.expected_cash) })}</div>
              {touched && <GapLine counted={total} expected={Number(d.expected_cash)} />}
            </> : <Note tone="brand">{t('z.blind')}</Note>}
          </div>
          <div className="grid items-end gap-3 sm:grid-cols-2">
            <Field label={t('tillfast.keep')} hint={t('tillfast.keep_hint')}>
              <input className="input num text-[18px] font-bold" dir="ltr" inputMode="decimal" aria-label={t('tillfast.keep')}
                value={keepText ?? amountText(keep, lang)} onFocus={(e) => e.target.select()} onChange={(e) => setKeepText(e.target.value)} />
            </Field>
            <div className="flex items-end justify-between gap-3 rounded-btn border border-line px-3 py-2.5">
              <span className="text-[14px] font-bold text-body">{t('tillfast.deposit')}</span>
              <span data-testid="count-deposit" className="num text-[20px] font-extrabold text-ink">{money(keepBad ? 0 : deposit)}</span>
            </div>
          </div>
          {keepBad && touched && <Note tone="warn">{t('err.keep_over_counted')}</Note>}
          <Field label={t('common.note')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
      )}
    </Modal>
  )
}

function Mini({ k, v }: { k: string; v: string }) {
  return <div className="rounded-btn border border-line px-3 py-2"><div className="text-[11px] font-bold uppercase tracking-wider text-mute">{k}</div><div className="num text-[16px] font-extrabold text-ink">{v}</div></div>
}

/** The day's articles "divers": how many lines and their total, to be tidied up in Stock. */
function MiscNote({ misc }: { misc: any }) {
  const { t, money } = useI18n()
  return <Note tone="warn">{t('z.misc', { n: Number(misc.lines), amount: money(Number(misc.total)) })} · {t('z.misc_hint')}</Note>
}

/** The Z report: what the till did between opening and closing. */
export function ZReport({ z, misc }: { z: any; misc?: { lines: number; total: number } | null }) {
  const { t, money, date } = useI18n()
  const n = (v: unknown) => Number(v ?? 0)
  // Taken away from the drawer: no minus sign in front of a zero.
  const less = (v: unknown) => (n(v) > 0 ? `\u200E− ${money(n(v))}` : money(0))
  const byMethod = (o: Record<string, number> | undefined) =>
    Object.entries(o ?? {}).filter(([, a]) => n(a) !== 0).map(([m, a]) => [`· ${t(`method.${m}`)}`, money(a as number)] as [string, string])
  // What the till did, whatever the way of paying.
  const rows: Array<[string, string, boolean?]> = [
    [t('z.sales'), money(z.sales_total)],
    ...byMethod(z.sales_by_method),
    [t('z.credit_given'), money(z.credit_given)],
    [t('z.debt_payments'), money(z.debt_payments)],
    ...byMethod(z.debt_payments_by_method),
  ]
  // The drawer: only cash, line by line, so that the expected amount can be checked by hand.
  // Cash from sales is what is left once every other movement is counted, so the lines always add up.
  const debtCash = n(z.debt_payments_by_method?.cash)
  const cashSales = z.expected_cash == null ? null
    : n(z.expected_cash) - n(z.opening_float) - debtCash - n(z.cash_in) + n(z.cash_out) + n(z.expenses) + n(z.salaries) + n(z.cash_refunds)
  const drawer: Array<[string, string, boolean?]> = cashSales == null ? [] : [
    [t('z.opening_float'), money(z.opening_float)],
    [t('z.cash_sales'), money(cashSales)],
    [t('z.cash_debt_payments'), money(debtCash)],
    [t('z.cash_in'), money(z.cash_in)],
    [t('z.cash_out'), less(z.cash_out)],
    [t('z.expenses'), less(z.expenses)],
    ...(n(z.salaries) > 0 ? [[t('z.salaries'), less(z.salaries)] as [string, string]] : []),
    [t('z.refunds'), less(z.cash_refunds)],
    [t('z.expected'), money(z.expected_cash), true],
    ...(z.status === 'open' ? [] : [[t('z.counted'), money(z.counted_cash), true] as [string, string, boolean]]),
  ]
  const diff = Number(z.difference ?? 0)
  return (
    <div className="print-area mx-auto max-w-[380px] text-[13.5px]">
      <div className="mb-2 flex items-center justify-between text-body">
        <span>{z.register_name} · {z.opened_by_name}</span><span className="num">{date(z.closed_at ?? z.opened_at, true)}</span>
      </div>
      <div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-mute">{t('z.block_activity')}</div>
      <dl className="mb-3 divide-y divide-line rounded-btn border border-line">
        {rows.map(([k, v, strong], i) => (
          <div key={i} className={cx('flex justify-between gap-3 px-3 py-1.5', strong && 'bg-panel/60 font-bold')}><dt>{k}</dt><dd className="num whitespace-nowrap">{v}</dd></div>
        ))}
      </dl>
      {drawer.length > 0 && <div className="mb-1 text-[11px] font-bold uppercase tracking-wider text-mute">{t('z.block_drawer')}</div>}
      <dl className="divide-y divide-line rounded-btn border border-line">
        {drawer.map(([k, v, strong], i) => (
          <div key={i} className={cx('flex justify-between gap-3 px-3 py-1.5', strong && 'bg-panel/60 font-bold')}><dt>{k}</dt><dd className="num whitespace-nowrap">{v}</dd></div>
        ))}
        {z.status !== 'open' && (
          <div className={cx('flex justify-between gap-3 px-3 py-2 text-[15px] font-extrabold', diff === 0 ? 'text-ok' : 'text-bad')}>
            <dt>{t('z.difference')}</dt><dd className="num">{diff > 0 ? '+' : ''}{money(diff)}</dd>
          </div>
        )}
      </dl>
      <div className="mt-2 text-[12px] text-body">{t('z.tickets')} : {z.tickets}{z.voided > 0 ? ` · ${t('z.voided')} : ${z.voided}` : ''}</div>
      {misc && Number(misc.lines) > 0 && <div className="mt-1 text-[12px] font-bold text-warn">{t('z.misc', { n: Number(misc.lines), amount: money(Number(misc.total)) })}</div>}
    </div>
  )
}
