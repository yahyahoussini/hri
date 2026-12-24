// Several tills and a phone on one shop's data (lib/local/tills.ts):
//   Réglages › Caisses et téléphones   the main till shows a code to pair a new device, lists the devices with their
//                                      last contact and what waits, removes one, and shows what to look at;
//   Rejoindre un magasin               a new device types the code (first start);
//   the phone page                     prices and stock on the shelves, and counting for the gérant and the owner;
//   the status line                    in the till's header: "2 appareils · à jour", or the first thing to look at;
//   a removed device's screen.
// In the demo, the tab shows made-up devices and opens the phone page on the demo's data.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Check, KeyRound, MonitorSmartphone, Plus, RefreshCw, Search, Send, Smartphone, Store, Tag, Trash2, X } from 'lucide-react'
import { HriError, rpc } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { useRuntime } from '../lib/local/runtime'
import type { LocalShop } from '../lib/local/shop'
import type { LiveData, LiveKept } from '../lib/local/live'
import { joinShop, statusLine, type DeviceRow, type Flag, type JoinProblem, type MeshKind, type PairState } from '../lib/local/tills'
import { useSession } from '../lib/session'
import { Badge, Button, Card, cx, Empty, Field, Modal, Note, Seg, Spinner, Toggle, useAction, useToast } from '../ui/kit'
import { LiveView } from './Live'
import { settingsTab } from './Settings'
import { cleanCode, useScanner } from '../lib/scanner'
import { CameraButton } from '../ui/CameraScan'
import { HelpButton } from '../ui/Help'

const MIN = 60_000

// ───────────────────────── Réglages › Caisses et téléphones ─────────────────────────
export default function TillsSettings() {
  const { t } = useI18n()
  const s = useSession()
  const rt = useRuntime()
  if (s.mode === 'demo' || (rt.demo && !rt.shop)) return <DemoTills />
  if (!rt.shop) return <Card className="p-5"><Note tone="warn">{t('tills.no_server')}</Note></Card>
  if (rt.shop.meshDevice) return <ThisDevice shop={rt.shop} />
  return <MainTills shop={rt.shop} />
}

function MainTills({ shop }: { shop: LocalShop }) {
  const { t, time } = useI18n()
  const toast = useToast()
  const { busy, run } = useAction()
  const mesh = shop.mesh
  const [list, setList] = useState<Awaited<ReturnType<typeof mesh.list>> | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [result, setResult] = useState<PairState | null>(null)
  const [removing, setRemoving] = useState<DeviceRow | null>(null)
  const pairing = mesh.pairing
  const load = useCallback(() => { mesh.list().then(setList, setError) }, [mesh])
  useEffect(load, [load])

  // While a code is on screen: a look every 2 seconds whether the device typed it. The code leaves the screen as soon
  // as a device used it, before its answer is known, so the answer is shown even after this look has stopped.
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])
  useEffect(() => {
    if (!pairing) return
    let looking = false
    const timer = setInterval(() => {
      if (looking) return
      looking = true
      mesh.pollPairing().then((r) => {
        if (!mounted.current || r.state === 'waiting') return
        setResult(r)
        if (r.state === 'done') { toast(t('tills.paired', { name: r.device.name })); load() }
      }).catch(() => { /* tried again in 2 seconds */ }).finally(() => { looking = false })
    }, 2_000)
    return () => clearInterval(timer)
  }, [pairing, mesh, load, t, toast])

  if (error) return <Card className="p-5"><Note tone="bad">{error instanceof HriError && error.code === 'mesh_not_allowed' ? t('tills.for_gerant') : t('err.generic')}</Note></Card>
  const why = mesh.unavailable
  const full = !!list && list.room.used >= list.room.max

  return (
    <div className="space-y-4" data-testid="tills-main">
      <Card className="p-5">
        <div className="flex flex-wrap items-center gap-2">
          <MonitorSmartphone className="h-5 w-5 text-brand" />
          <span className="text-[15px] font-extrabold text-ink">{t('tills.title')}</span>
        </div>
        <p className="mt-2 text-[13.5px] text-body">{t('tills.sub')}</p>
        {why && <div className="mt-3"><Note tone="warn">{t(why === 'no_server' ? 'tills.no_server' : 'tills.not_linked')}</Note></div>}
        {list && <p className="mt-3 text-[13.5px] font-semibold text-ink">{t('tills.room', { used: list.room.used, max: list.room.max })}</p>}
        {full && !pairing && <div className="mt-3"><Note tone="warn">{t('tills.pair_limit', { max: list!.room.max })}</Note></div>}
        {result && result.state !== 'done' && (
          <div className="mt-3"><Note tone={result.state === 'limit' ? 'warn' : 'bad'}>
            {result.state === 'limit' ? t('tills.pair_limit', { max: result.max }) : result.state === 'wrong_code' ? t('tills.pair_wrong') : t('tills.pair_expired')}
          </Note></div>
        )}
        {pairing ? (
          <div className="mt-4 rounded-card border-2 border-brand bg-brand-tint/40 p-4" data-testid="tills-code">
            <div className="text-[13px] font-semibold text-ink">{t('tills.code_title')}</div>
            <div className="num mt-1 text-[34px] font-extrabold tracking-[0.12em] text-brand" dir="ltr">{pairing.code}</div>
            <p className="mt-1 text-[13px] text-body">{t('tills.code_help', { time: time(pairing.expires_at) })}</p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Spinner label={t('tills.code_wait')} />
              <Button variant="ghost" size="sm" icon={<X className="h-4 w-4" />} onClick={() => { mesh.closePairing() }}>{t('tills.code_stop')}</Button>
            </div>
          </div>
        ) : (
          <div className="mt-4">
            <Button icon={<Plus className="h-4 w-4" />} busy={busy} disabled={!!why || full}
              onClick={() => run(async () => { setResult(null); await mesh.openPairing() })}>{t('tills.add')}</Button>
          </div>
        )}
      </Card>

      {list && list.flags.length > 0 && (
        <Card className="p-5">
          <div className="text-[14px] font-extrabold text-ink">{t('tills.flags_title')}</div>
          <FlagList flags={list.flags} onSeen={(id) => run(async () => { await mesh.flagSeen(id); load() })} />
        </Card>
      )}

      {list && list.devices.length > 0 && (
        <Card className="p-0">
          <DeviceList devices={list.devices} busy={busy}
            onRetry={(d) => run(async () => { await mesh.retry(d.id); load() })}
            onRemove={(d) => setRemoving(d)} />
        </Card>
      )}

      <LiveSwitch read={() => shop.local('live_settings', { p_org: shop.org })}
        write={(on) => shop.local('set_live_gerant', { p_org: shop.org, p_on: on })} />

      <p className="text-[12.5px] text-mute">{t('tills.server_sees')}</p>

      {removing && (
        <Modal title={t('tills.remove_title', { name: removing.name })} onClose={() => setRemoving(null)}
          footer={<>
            <Button variant="ghost" onClick={() => setRemoving(null)}>{t('common.cancel')}</Button>
            <Button variant="danger" busy={busy} icon={<Trash2 className="h-4 w-4" />}
              onClick={() => run(async () => { await mesh.remove(removing.id); setRemoving(null); load() }, t('tills.removed'))}>{t('tills.remove')}</Button>
          </>}>
          <p className="text-[14px] text-body">{t('tills.remove_text')}</p>
        </Modal>
      )}
    </div>
  )
}

/** The owner's switch: gérants see "Ma boutique" on the phone too (default: the owner only). */
export function LiveSwitch({ read, write }: { read: () => Promise<{ gerant: boolean; can_change: boolean }>; write: (on: boolean) => Promise<unknown> }) {
  const { t } = useI18n()
  const { busy, run } = useAction()
  const [st, setSt] = useState<{ gerant: boolean; can_change: boolean } | null>(null)
  // Read once when the screen opens (the caller's function may be new at each render).
  const reader = useRef(read)
  useEffect(() => {
    let on = true
    Promise.resolve().then(() => reader.current()).then((v) => { if (on) setSt(v) }, () => { if (on) setSt(null) })
    return () => { on = false }
  }, [])
  if (!st) return null
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center gap-2" data-testid="live-switch">
        <Store className="h-5 w-5 text-brand" />
        <span className="text-[15px] font-extrabold text-ink">{t('live.set_title')}</span>
      </div>
      <p className="mt-2 text-[13.5px] text-body">{t('live.set_text')}</p>
      <div className="mt-3 flex items-center gap-3">
        <Toggle on={st.gerant} disabled={!st.can_change || busy} label={t('live.set_gerant')}
          onChange={(on) => run(async () => { await write(on); setSt({ ...st, gerant: on }) })} />
        <span className="text-[14px] font-semibold text-ink">{t('live.set_gerant')}</span>
      </div>
      <p className="mt-2 text-[12.5px] text-mute">{st.can_change ? t('live.set_hint') : t('live.set_owner_only')}</p>
    </Card>
  )
}

function FlagList({ flags, onSeen }: { flags: Flag[]; onSeen: (id: string) => void }) {
  const { t, money } = useI18n()
  return (
    <ul className="mt-2 space-y-2">
      {flags.map((f) => (
        <li key={f.id} className="flex flex-wrap items-start gap-3 rounded-btn bg-warn/10 p-3">
          <p className="min-w-0 flex-1 text-[13.5px] text-ink">{t('tills.flag_over', {
            device: f.device ?? '—', ticket: f.data.ticket ?? '—', customer: f.data.customer ?? '—',
            balance: money(Number(f.data.balance), true), limit: money(Number(f.data.credit_limit), true),
          })}</p>
          <Button size="sm" variant="secondary" icon={<Check className="h-4 w-4" />} onClick={() => onSeen(f.id)}>{t('tills.flag_seen')}</Button>
        </li>
      ))}
    </ul>
  )
}

export function DeviceList({ devices, busy, onRetry, onRemove }: { devices: DeviceRow[]; busy?: boolean; onRetry?: (d: DeviceRow) => void; onRemove?: (d: DeviceRow) => void }) {
  const { t, tt, date } = useI18n()
  const what = (kind: string, ticket: string | null) => kind === 'sale' ? t('tills.what_sale', { ticket: ticket ?? '' })
    : kind === 'cash' ? t('tills.what_cash') : kind === 'day_open' ? t('tills.what_day_open') : kind === 'day_close' ? t('tills.what_day_close') : t('tills.what_count')
  return (
    <ul className="divide-y divide-line" data-testid="tills-devices">
      {devices.map((d) => {
        const contact = d.seen ?? d.last_contact
        return (
          <li key={d.id} className="flex flex-wrap items-start gap-3 p-4" data-device={d.kind}>
            <div className="mt-0.5 rounded-btn bg-brand-tint p-2 text-brand">{d.kind === 'phone' ? <Smartphone className="h-5 w-5" /> : <MonitorSmartphone className="h-5 w-5" />}</div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[15px] font-extrabold text-ink">{d.name}</span>
                <Badge tone="neutral">{t(d.kind === 'phone' ? 'tills.kind_phone' : 'tills.kind_annex')}{d.code ? ` · ${d.code}` : ''}</Badge>
                {d.waiting === 0 && d.failed.length === 0 && contact && <Badge tone="ok">{t('tills.uptodate')}</Badge>}
              </div>
              <p className="mt-1 text-[13px] text-body">{contact ? t('tills.last_contact', { date: date(contact, true) }) : t('tills.never')}</p>
              {d.waiting > 0 && <p className="mt-1 text-[13px] text-warn">{t('tills.waiting', { n: d.waiting })}</p>}
              {d.failed.length > 0 && (
                <div className="mt-2 rounded-btn bg-bad/10 p-3">
                  <div className="text-[13px] font-bold text-bad">{t('tills.failed_title')}</div>
                  <ul className="mt-1 space-y-0.5 text-[13px] text-ink">
                    {d.failed.map((f) => <li key={f.seq}>{what(f.kind, f.ticket)} — {tt(`err.${f.error}`, t('err.generic'))}</li>)}
                  </ul>
                  {onRetry && <Button className="mt-2" size="sm" variant="secondary" busy={busy} icon={<RefreshCw className="h-4 w-4" />} onClick={() => onRetry(d)}>{t('tills.retry')}</Button>}
                </div>
              )}
            </div>
            {onRemove && <Button size="sm" variant="ghost" icon={<Trash2 className="h-4 w-4" />} onClick={() => onRemove(d)}>{t('tills.remove')}</Button>}
          </li>
        )
      })}
    </ul>
  )
}

/** What a paired device says about itself in its own settings. */
function ThisDevice({ shop }: { shop: LocalShop }) {
  const { t, date } = useI18n()
  const dev = shop.meshDevice!
  const at = shop.summary ? (dev.lastRound?.at ? new Date(dev.lastRound.at).toISOString() : null) : null
  return (
    <Card className="p-5">
      <p className="text-[14px] font-semibold text-ink">{dev.role === 'phone' ? t('tills.this_phone', { shop: dev.self.shop }) : t('tills.this_annex', { code: dev.self.code ?? '', shop: dev.self.shop })}</p>
      <p className="mt-2 text-[13px] text-body">{t('tills.main_only')}</p>
      {at && <p className="mt-2 text-[13px] text-body">{t('tills.copy_at', { date: date(at, true) })}</p>}
    </Card>
  )
}

// ───────────────────────── The demo: made-up devices ─────────────────────────
function demoDevices(now: number): DeviceRow[] {
  const at = (ms: number) => new Date(now - ms).toISOString()
  return [
    { id: 'demo-annex', kind: 'annex', name: 'Caisse comptoir', number: 2, code: 'C2', register_id: null, paired_at: at(20 * 86_400_000),
      last_contact: at(40_000), done_seq: 412, waiting: 0, waiting_sales: 0, waiting_since: null, failed: [], open_day: null, seen: at(40_000), to_main: 0, to_device: 0 },
    { id: 'demo-phone', kind: 'phone', name: 'Téléphone dépôt', number: 1, code: null, register_id: null, paired_at: at(9 * 86_400_000),
      last_contact: at(12 * MIN), done_seq: 6, waiting: 0, waiting_sales: 0, waiting_since: null, failed: [], open_day: null, seen: at(12 * MIN), to_main: 0, to_device: 0 },
  ]
}

function DemoTills() {
  const { t } = useI18n()
  const s = useSession()
  const [demoSwitch] = useState(() => {
    let on = false
    return {
      read: async () => ({ gerant: on, can_change: s.m.role === 'owner' }),
      write: async (v: boolean) => { on = v },
    }
  })
  const [phone, setPhone] = useState(false)
  return (
    <div className="space-y-4" data-testid="tills-demo">
      <Card className="p-5">
        <div className="flex flex-wrap items-center gap-2">
          <MonitorSmartphone className="h-5 w-5 text-brand" />
          <span className="text-[15px] font-extrabold text-ink">{t('tills.title')}</span>
        </div>
        <p className="mt-2 text-[13.5px] text-body">{t('tills.sub')}</p>
        <div className="mt-3"><Note tone="brand">{t('tills.demo_note')}</Note></div>
        <p className="mt-3 text-[13.5px] font-semibold text-ink">{t('tills.room', { used: 2, max: 2 })}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button icon={<Smartphone className="h-4 w-4" />} onClick={() => setPhone(true)}>{t('tills.phone_demo')}</Button>
        </div>
      </Card>
      <Card className="p-0"><DeviceList devices={demoDevices(Date.now())} /></Card>
      <LiveSwitch read={demoSwitch.read} write={demoSwitch.write} />
      <p className="text-[12.5px] text-mute">{t('tills.server_sees')}</p>
      {phone && (
        <Modal wide title={t('tills.phone_title')} onClose={() => setPhone(false)}>
          <DemoPhone />
        </Modal>
      )}
    </div>
  )
}

function DemoPhone() {
  const { t } = useI18n()
  const s = useSession()
  const canCount = s.m.role === 'owner' || s.m.role === 'gerant'
  // The demo has no main till: "Ma boutique" reads the demo shop's own figures for today, as the person signed in.
  const [kept, setKept] = useState<LiveKept | null>(null)
  const { busy, run } = useAction()
  const read = useCallback(() => rpc<LiveData>('live_summary', { p_org: s.org })
    .then((data) => setKept({ for: s.ctx.user_id, data, got_at: new Date().toISOString() }), () => setKept(null)), [s.org, s.ctx.user_id])
  useEffect(() => { if (s.m.role === 'owner') void read() }, [read, s.m.role])
  const live = s.m.role === 'owner' ? <LiveView kept={kept} now={Date.now()} busy={busy} onRefresh={() => run(read)} note={<Note tone="brand">{t('live.demo_note')}</Note>} /> : null
  return <PhoneTabs live={live} prices={<DemoPrices canCount={canCount} />} />
}

function DemoPrices({ canCount }: { canCount: boolean }) {
  const s = useSession()
  return <PhonePage canCount={canCount} lookup={(q) => rpc('phone_lookup', { p_org: s.org, p_q: q })}
    sendCount={async (lines) => {
      // The demo has no main till: the lines go straight into the open count of that stock room (Stock › Inventaire).
      for (const wh of [...new Set(lines.map((l) => l.warehouse_id))]) {
        let draft: string
        try {
          draft = (await rpc<{ id: string }>('start_count_draft', { p_org: s.org, p_draft: { warehouse_id: wh, note: 'Téléphone dépôt' } })).id
        } catch (e) {
          if (!(e instanceof HriError && e.code === 'count_already_open' && e.detail?.id)) throw e
          draft = String(e.detail.id)
        }
        await rpc('save_count_lines', { p_org: s.org, p_draft: draft, p_lines: lines.filter((l) => l.warehouse_id === wh).map((l) => ({ product_id: l.product_id, counted_qty: l.counted_qty })) })
      }
    }} />
}

// ───────────────────────── The phone page ─────────────────────────
interface Found {
  warehouses: Array<{ id: string; name: string; kind: string }>
  products: Array<{
    id: string; name: string; name_ar: string | null; unit: string; track_stock: boolean
    price_detail: number; price_demi_gros: number; price_gros: number
    packs: Array<{ id: string; label: string; label_ar: string | null; units: number; price_detail: number; price_demi_gros: number; price_gros: number }>
    stock: Record<string, number>
  }>
}
export interface CountLine { product_id: string; warehouse_id: string; counted_qty: number; name: string; place: string }

export function PhonePage({ canCount, lookup, sendCount }: { canCount: boolean; lookup: (q: string) => Promise<Found>; sendCount: (lines: CountLine[]) => Promise<void> }) {
  const { t, money, qty, nm } = useI18n()
  const { busy, run } = useAction()
  const [q, setQ] = useState('')
  const [found, setFound] = useState<Found | null>(null)
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [lines, setLines] = useState<CountLine[]>([])
  const search = (what = q) => run(async () => { if (what.trim()) setFound(await lookup(what.trim())) })
  // A code from the phone's camera, or from a scanner paired with the phone: searched at once.
  useScanner((raw) => { const code = cleanCode(raw); setQ(code); void search(code) })
  const add = (p: Found['products'][number], w: Found['warehouses'][number]) => {
    const v = Number((typed[`${p.id}:${w.id}`] ?? '').replace(',', '.'))
    if (!Number.isFinite(v) || v < 0 || (typed[`${p.id}:${w.id}`] ?? '').trim() === '') return
    setLines((ls) => [...ls.filter((l) => !(l.product_id === p.id && l.warehouse_id === w.id)), { product_id: p.id, warehouse_id: w.id, counted_qty: v, name: nm(p), place: w.name }])
    setTyped((x) => ({ ...x, [`${p.id}:${w.id}`]: '' }))
  }
  return (
    <div className="mx-auto max-w-xl space-y-3" data-testid="phone-page">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void search() }}>
        <input className="input flex-1" aria-label={t('tills.phone_search')} placeholder={t('tills.phone_search')} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <Button type="submit" busy={busy} icon={<Search className="h-4 w-4" />}>{t('tills.phone_find')}</Button>
        <CameraButton className="px-3" />
      </form>
      {!canCount && <Note tone="brand">{t('tills.count_managers')}</Note>}
      {found && found.products.length === 0 && <Empty title={t('tills.phone_none')} />}
      {found?.products.map((p) => (
        <Card key={p.id} className="p-4">
          <div className="text-[16px] font-extrabold text-ink">{nm(p)}</div>
          <div className="mt-2 grid grid-cols-3 gap-2 text-center">
            {[[t('tills.p_detail'), p.price_detail], [t('tills.p_demi'), p.price_demi_gros], [t('tills.p_gros'), p.price_gros]].map(([k, v]) => (
              <div key={String(k)} className="rounded-btn bg-panel p-2">
                <div className="text-[11.5px] font-semibold text-mute">{k}</div>
                <div className="num text-[17px] font-extrabold text-ink">{money(Number(v))}</div>
              </div>
            ))}
          </div>
          {p.packs.map((k) => (
            <p key={k.id} className="mt-1.5 text-[12.5px] text-body">{nm(k)} : <span className="num">{money(Number(k.price_detail))} · {money(Number(k.price_demi_gros))} · {money(Number(k.price_gros))}</span></p>
          ))}
          {p.track_stock && (
            <ul className="mt-3 space-y-2">
              {found.warehouses.map((w) => (
                <li key={w.id} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 text-[13.5px] text-body">{t('tills.stock')} · {w.name}</span>
                  <span className="num text-[15px] font-bold text-ink">{qty(Number(p.stock[w.id] ?? 0), p.unit)}</span>
                  {canCount && (
                    <span className="flex w-full items-center gap-2 sm:w-auto">
                      <input className="input num w-28" dir="ltr" inputMode="decimal" aria-label={`${t('tills.count_qty')} · ${w.name}`} placeholder={t('tills.count_qty')}
                        value={typed[`${p.id}:${w.id}`] ?? ''} onChange={(e) => setTyped((x) => ({ ...x, [`${p.id}:${w.id}`]: e.target.value }))} />
                      <Button size="sm" variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => add(p, w)}>{t('tills.count_add')}</Button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      ))}
      {canCount && lines.length > 0 && (
        <div data-testid="phone-count"><Card className="p-4">
          <div className="text-[14px] font-extrabold text-ink">{t('tills.count_list')}</div>
          <ul className="mt-2 space-y-1">
            {lines.map((l) => (
              <li key={`${l.product_id}:${l.warehouse_id}`} className="flex items-center gap-2 text-[13.5px] text-ink">
                <span className="min-w-0 flex-1">{l.name} · {l.place}</span>
                <span className="num font-bold">{qty(l.counted_qty)}</span>
                <button type="button" aria-label={t('common.remove')} className="rounded-btn p-1 text-mute hover:bg-panel"
                  onClick={() => setLines((ls) => ls.filter((x) => x !== l))}><X className="h-4 w-4" /></button>
              </li>
            ))}
          </ul>
          <Button className="mt-3 w-full" busy={busy} icon={<Send className="h-4 w-4" />}
            onClick={() => run(async () => { await sendCount(lines); setLines([]) }, t('tills.count_sent'))}>{t('tills.count_send')}</Button>
        </Card></div>
      )}
    </div>
  )
}

/** The phone's two tabs: "Ma boutique" first for whoever may see it, then prices and stock. */
export function PhoneTabs({ live, prices }: { live: React.ReactNode | null; prices: React.ReactNode }) {
  const { t } = useI18n()
  const [tab, setTab] = useState<'live' | 'prices'>('live')
  const on = live ? tab : 'prices'
  return (
    <div className="mx-auto max-w-xl space-y-3">
      {live && (
        <div role="tablist" className="grid grid-cols-2 gap-2" data-testid="phone-tabs">
          {([['live', t('live.tab'), <Store key="i" className="h-5 w-5" />], ['prices', t('live.tab_prices'), <Tag key="i" className="h-5 w-5" />]] as const).map(([id, label, icon]) => (
            <button key={id} type="button" role="tab" aria-selected={on === id} onClick={() => setTab(id)}
              className={cx('flex min-h-[52px] items-center justify-center gap-2 rounded-btn border-2 px-3 text-[15px] font-extrabold transition',
                on === id ? 'border-brand bg-brand text-white' : 'border-line bg-white text-ink hover:border-brand')}>
              {icon}{label}
            </button>
          ))}
        </div>
      )}
      {on === 'live' ? live : prices}
    </div>
  )
}

/** How long "asked" shows a spinner instead of saying the main till is silent. */
const ASKING_FOR = 2 * MIN

/** The phone after sign-in: "Ma boutique" for the owner (or an allowed gérant), the price page, and a way to hand the phone over. */
export function PhoneHome({ shop }: { shop: LocalShop }) {
  const { t } = useI18n()
  const s = useSession()
  const version = useSyncExternalStore(shop.subscribe, shop.getVersion, shop.getVersion)
  const may = s.m.role === 'owner' || s.m.role === 'gerant'
  const [kept, setKept] = useState<LiveKept | null>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!may) { setKept(null); return }
    shop.local<LiveKept | null>('live_read', { p_org: s.org }).then(setKept, () => setKept(null))
  }, [shop, s.org, may, version])
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(timer) }, [])
  const dev = shop.meshDevice
  const { busy, run } = useAction()
  // The owner always has the tab; a gérant once the main till has sent figures made for them (the owner allows it).
  const showLive = s.m.role === 'owner' || (s.m.role === 'gerant' && !!kept)
  const asking = !!dev?.liveAskedAt && now - dev.liveAskedAt < ASKING_FOR
  const live = showLive ? (
    <LiveView kept={kept} now={now} offline={!!dev?.lastRound && !dev.lastRound.ok} asking={asking} busy={busy}
      onRefresh={() => run(async () => { await dev?.askLive(); setNow(Date.now()) })} />
  ) : null
  return (
    <div className="min-h-screen bg-white px-4 py-4">
      <header className="mx-auto mb-3 flex max-w-xl items-center gap-2">
        <Smartphone className="h-5 w-5 text-brand" />
        <h1 className="flex-1 text-[19px] font-extrabold tracking-tight text-ink">{t('tills.phone_title')}</h1>
        <HelpButton id="phone" />
        <TillsStatus />
        <Button size="sm" variant="ghost" onClick={s.signOut}>{t('tills.phone_leave')}</Button>
      </header>
      <PhoneTabs live={live} prices={
        <PhonePage canCount={s.m.role === 'owner' || s.m.role === 'gerant'}
          lookup={(q) => rpc('phone_lookup', { p_org: s.org, p_q: q })}
          sendCount={async (lines) => {
            await shop.local('mesh_phone_count', { p_org: s.org, p_id: globalThis.crypto.randomUUID(),
              p_lines: lines.map((l) => ({ product_id: l.product_id, warehouse_id: l.warehouse_id, counted_qty: l.counted_qty })) })
          }} />} />
    </div>
  )
}

// ───────────────────────── Joining a shop (first start of a new device) ─────────────────────────
export function JoinShop({ shop, onBack }: { shop: LocalShop; onBack: () => void }) {
  const { t } = useI18n()
  const { busy, run } = useAction()
  const [kind, setKind] = useState<MeshKind>('annex')
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [problem, setProblem] = useState<JoinProblem | null>(null)
  const [step, setStep] = useState<'form' | 'confirm' | 'copy'>('form')
  const go = () => run(async () => {
    setProblem(null)
    setStep('confirm')
    const r = await joinShop(shop, code, kind, name)
    if (!r.ok) { setProblem(r.problem); setStep('form'); return }
    setStep('copy')
    // The first copy of the shop: the main till sends it at once; the screen changes by itself once it is here.
    for (let i = 0; i < 60 && !shop.org; i++) {
      await shop.meshDevice?.round()
      if (!shop.org) await new Promise((r2) => setTimeout(r2, 2_000))
    }
  })
  if (step !== 'form') {
    return (
      <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-8">
        <Card className="p-6"><Spinner label={t(step === 'confirm' ? 'tills.join_confirm' : 'tills.join_waiting')} /></Card>
      </div>
    )
  }
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-5 py-8" data-testid="join-shop">
      <Card className="p-6">
        <h1 className="text-[22px] font-extrabold tracking-tight text-ink">{t('tills.join')}</h1>
        <p className="mt-1 text-[14px] text-body">{t('tills.join_sub')}</p>
        {!shop.config.server ? <div className="mt-4"><Note tone="warn">{t('tills.join_no_server')}</Note></div> : (
          <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); void go() }}>
            <Field label={t('tills.join_kind')}>
              <Seg value={kind} onChange={setKind} options={[{ value: 'annex', label: t('tills.kind_annex') }, { value: 'phone', label: t('tills.kind_phone') }]} />
            </Field>
            <Field label={t('tills.join_name')} hint={t('tills.join_name_hint')}>
              <input className="input" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label={t('tills.join_code')} hint={t('tills.join_code_hint')}>
              <input className="input num text-[20px] tracking-[0.1em]" dir="ltr" inputMode="numeric" autoComplete="off" spellCheck={false} maxLength={20}
                value={code} onChange={(e) => setCode(e.target.value)} />
            </Field>
            {problem && <Note tone="bad">{t(`tills.join_${problem}`)}</Note>}
            <Button type="submit" className="w-full" busy={busy} disabled={code.replace(/\D/g, '').length < 10} icon={<KeyRound className="h-4 w-4" />}>{t('tills.join_go')}</Button>
          </form>
        )}
        <Button className="mt-3 w-full" variant="ghost" onClick={onBack}>{t('common.back')}</Button>
      </Card>
    </div>
  )
}

/** A paired device that has not received the main till's data yet (after a restart, for instance). */
export function WaitingCopy() {
  const { t } = useI18n()
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-8">
      <Card className="p-6"><Spinner label={t('tills.join_waiting')} /></Card>
    </div>
  )
}

// ───────────────────────── A removed device ─────────────────────────
export function RemovedDevice({ shop }: { shop: LocalShop }) {
  const { t } = useI18n()
  const { busy, run } = useAction()
  const [sure, setSure] = useState(false)
  const n = shop.meshDevice?.waiting.n ?? 0
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-8" data-testid="tills-removed">
      <Card className="p-6">
        <h1 className="text-[22px] font-extrabold tracking-tight text-ink">{t('tills.removed_title')}</h1>
        <p className="mt-2 text-[14px] text-body">{t('tills.removed_text')}</p>
        {n > 0 && <div className="mt-3"><Note tone="warn">{t('tills.removed_unsent', { n })}</Note></div>}
        {!sure ? <Button className="mt-4 w-full" variant="secondary" icon={<Trash2 className="h-4 w-4" />} onClick={() => setSure(true)}>{t('tills.removed_erase')}</Button>
          : <Button className="mt-4 w-full" variant="danger" busy={busy} icon={<Trash2 className="h-4 w-4" />} onClick={() => run(() => shop.forgetDevice())}>{t('tills.removed_erase')}</Button>}
      </Card>
    </div>
  )
}

// ───────────────────────── The status line ─────────────────────────
const TONE = { ok: 'border-line text-body', warn: 'border-warn/50 text-warn', bad: 'border-bad/50 text-bad' } as const
const DOT = { ok: 'bg-ok', warn: 'bg-warn', bad: 'bg-bad' } as const

/** In the till's header: where the other devices stand (main till), or where this device stands (annex, phone). */
export function TillsStatus() {
  const { t, date } = useI18n()
  const rt = useRuntime()
  const s = useSession()
  const shop = rt.shop
  const manager = s.m.role === 'owner' || s.m.role === 'gerant'
  useEffect(() => { if (shop && !shop.meshDevice && manager) void shop.mesh.loadStatus().then(() => shop.touch()).catch(() => null) }, [shop, manager])
  const open = () => { if (!manager) return; settingsTab.next = 'tills'; s.go('settings') }
  let tone: 'ok' | 'warn' | 'bad' = 'ok'
  let text: string | null = null
  if (s.mode === 'demo') {
    if (!manager) return null
    text = t('tills.status_ok', { n: 2 })
  } else if (shop?.meshDevice) {
    const dev = shop.meshDevice
    if (dev.waiting.n > 0) { tone = 'warn'; text = t('tills.status_sending', { n: dev.waiting.n }) }
    else if (dev.lastRound && !dev.lastRound.ok) { tone = 'warn'; text = t('tills.status_offline') }
    else text = t('tills.status_main_ok')
  } else if (shop && manager) {
    const line = statusLine(shop.mesh.status, Date.now())
    if (!line) return null
    tone = line.tone
    text = line.key === 'tills.status_ok' ? t('tills.status_ok', line.vars)
      : line.key === 'tills.status_failed' ? t('tills.status_failed', line.vars)
      : line.key === 'tills.status_flag' ? t('tills.status_flag')
      : line.key === 'tills.status_waiting' ? t('tills.status_waiting', line.vars)
      : t('tills.status_silent', { name: line.vars.name, date: date(line.vars.date, true) })
  }
  if (!text) return null
  return (
    <button type="button" onClick={open} data-tills-status={tone}
      className={cx('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[12.5px] font-bold', TONE[tone])}>
      <MonitorSmartphone className="h-3.5 w-3.5" />
      <span className={cx('inline-block h-2 w-2 rounded-full', DOT[tone])} />
      {text}
    </button>
  )
}
