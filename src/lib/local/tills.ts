// Several tills and a phone on one shop's data (db/local_140_tills.sql says what each side keeps).
//
// The MAIN till is the shop's computer as it always was: its database is the only one that is true. An ANNEX till
// (a second counter) or a PHONE (stock counts, price checks) is paired with it once, with a code the main till
// shows and the person types on the new device. From then on they talk through the seller's server, which only
// passes sealed letters on, like a post office box:
//   main → device  a copy of what the device needs (products and prices, stock, customers for an annex, the
//                  people with their PINs as kept, the settings): when something changed, and every few minutes;
//   device → main  what the device did, in order: an annex's sales, cash in and out, its day opened and closed;
//                  a phone's counts. The main till records each once, through the same functions as its own counter.
//
// What the server sees: which shop's computer and which device a letter goes between, when, and how big it is.
// What it cannot see: anything inside. Each device has its own key, made during the pairing by an exchange
// (SPAKE2, lib/pairing.ts) in which the code's secret part never leaves the two screens: the server, which relays
// the exchange, cannot work the key out, even knowing the code's first four digits (it picks them). The key is kept
// in the program's own store on each side, outside the database and its backups. Products' pictures never travel.
import { HriError } from '../api'
import {
  exportKey, finishExchange, importKey, newSecret, newToken, readCode, seal, showCode, startExchange, unseal, type Half,
} from '../pairing'
import type { Session } from '../session'
import { ASK_AGAIN, asUuid, isLiveAsk, isLiveLetter, liveDue, type LiveAsk, type LiveLetter } from './live'
import { runtime } from './runtime'
import type { LocalShop } from './shop'

export type MeshKind = 'annex' | 'phone'

/** What a paired device keeps about itself (in the program's own store, never in the database). */
export interface MeshSelf {
  role: MeshKind
  id: string
  name: string
  number: number
  code: string | null
  register_id: string | null
  main_device: string
  shop: string
  server: string
  token: string
  key: string
  paired_at: string
  removed?: boolean
}

export interface DeviceRow {
  id: string; kind: MeshKind; name: string; number: number; code: string | null; register_id: string | null
  paired_at: string; last_contact: string | null; done_seq: number
  waiting: number; waiting_sales: number; waiting_since: string | null
  failed: Array<{ seq: number; kind: string; error: string; ticket: string | null; total: string | null; made_at: string | null }>
  open_day: { id: string; opened_at: string } | null
  /** From the server: when it last heard from the device, and what waits in each direction. */
  seen: string | null
  to_main: number
  to_device: number
}
export interface Flag { id: string; kind: 'over_limit'; sale_id: string | null; device: string | null; created_at: string; data: Record<string, any> }
export interface MeshList { room: { max: number; used: number; tills: number }; devices: DeviceRow[]; flags: Flag[]; server: boolean }

export type PairState =
  | { state: 'waiting' }
  | { state: 'done'; device: { id: string; kind: MeshKind; name: string; number: number; code: string | null } }
  | { state: 'limit'; max: number }
  | { state: 'wrong_code' }
  | { state: 'expired' }

export interface Pairing { slot: string; code: string; expires_at: string; half: Half; secret: string }

/** Why the screen "Caisses et téléphones" cannot pair: no server named in the settings, or this computer not linked yet. */
export type MeshUnavailable = 'no_server' | 'not_linked' | null

const SELF_KEY = 'mesh:self'
const keyOf = (id: string) => `mesh:key:${id}`
const SNAPSHOT_EVERY = 5 * 60_000
const DEVICE_TICK = 15_000
const MAIN_TICK = 20_000

type Answer = { status: number; json: any }

async function post(shop: LocalShop, server: string, path: string, body: unknown, bearer: string): Promise<Answer> {
  const fetcher = shop.link?.fetcher ?? globalThis.fetch?.bind(globalThis)
  if (!fetcher) throw new HriError('mesh_unreachable')
  let res: Response
  try {
    res = await fetcher(`${server}/shop/v1/${path}`, {
      method: 'POST', body: JSON.stringify(body), cache: 'no-store', credentials: 'omit', redirect: 'error',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${bearer}` },
    })
  } catch { throw new HriError('mesh_unreachable') }
  let json: any = null
  try { json = await res.json() } catch { /* a bad answer is judged by its status */ }
  return { status: res.status, json }
}

/** The server's refusal, as a code the screens have words for. */
const codeOf = (a: Answer): string => {
  const c = String(a.json?.error?.code ?? '')
  return c === 'srv_not_linked' ? 'mesh_not_linked' : c === 'srv_too_many' ? 'mesh_busy' : c === 'srv_mesh_removed' ? 'mesh_unknown' : 'mesh_answer'
}

async function sha(text: string): Promise<string> {
  const d = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return Array.from(d, (x) => x.toString(16).padStart(2, '0')).join('')
}

const uuid = (): string => globalThis.crypto.randomUUID()

// ───────────────────────── The main till ─────────────────────────
export class MeshMain {
  pairing: Pairing | null = null
  private lastSent = new Map<string, { hash: string; at: number }>()
  private running: Promise<void> | null = null
  private soon: ReturnType<typeof setTimeout> | null = null
  private keys = new Map<string, CryptoKey>()
  /** Facts from the server's last answer, for the screen and the status line. */
  serverRows = new Map<string, { last_seen: string | null; to_main: number; to_device: number }>()
  lastRound: { at: number; ok: boolean } | null = null
  /** Why the last round stopped, for the screens (an error's code, never a letter's content). */
  lastError: string | null = null

  constructor(private readonly shop: LocalShop) {}

  get unavailable(): MeshUnavailable {
    if (!this.shop.link) return 'no_server'
    return this.shop.link.linked ? null : 'not_linked'
  }

  private async bearer(): Promise<string> {
    const b = await this.shop.link?.bearer()
    if (!b) throw new HriError('mesh_not_linked')
    return b
  }

  private async call(path: string, body: Record<string, unknown>): Promise<Answer> {
    if (!this.shop.link) throw new HriError('mesh_no_server')
    return post(this.shop, this.shop.link.server, path, { device: this.shop.device, ...body }, await this.bearer())
  }

  private async keyFor(id: string): Promise<CryptoKey | null> {
    const k = this.keys.get(id)
    if (k) return k
    const raw = await this.shop.vault.get<string>(keyOf(id))
    if (!raw) return null
    const key = await importKey(raw)
    this.keys.set(id, key)
    return key
  }

  /** The devices, for the owner or a gérant (the database checks who asks). */
  async list(): Promise<MeshList> {
    const r = await this.shop.local<Omit<MeshList, 'server'>>('mesh_list', { p_org: this.shop.org })
    let server = false
    if (!this.unavailable && r.devices.length) {
      try {
        const a = await this.call('mesh/devices', {})
        if (a.status === 200 && Array.isArray(a.json?.devices)) {
          server = true
          for (const d of a.json.devices) this.serverRows.set(String(d.id), { last_seen: d.last_seen ?? null, to_main: Number(d.to_main) || 0, to_device: Number(d.to_device) || 0 })
        }
      } catch { /* the list shows what this computer knows */ }
    }
    const devices = r.devices.map((d) => {
      const s = this.serverRows.get(d.id)
      return { ...d, seen: s?.last_seen ?? null, to_main: s?.to_main ?? 0, to_device: s?.to_device ?? 0 }
    })
    return { ...r, devices, server }
  }

  /** Shows a new pairing code (the one before stops working). Owner or gérant. */
  async openPairing(): Promise<Pairing> {
    await this.shop.local('mesh_list', { p_org: this.shop.org })        // the rights, as the database judges them
    if (this.unavailable) throw new HriError(this.unavailable === 'no_server' ? 'mesh_no_server' : 'mesh_not_linked')
    const secret = newSecret()
    const half = await startExchange(secret, 'main')
    const a = await this.call('pair/open', { msg: half.msg })
    if (a.status !== 200 || typeof a.json?.slot !== 'string') throw new HriError(codeOf(a))
    this.pairing = { slot: a.json.slot, code: showCode(a.json.slot, secret), expires_at: String(a.json.expires_at), half, secret }
    this.shop.touch()
    return this.pairing
  }

  /** Looks whether the device typed the code; when it did, adds it (within the licence) and answers it. */
  async pollPairing(): Promise<PairState> {
    const p = this.pairing
    if (!p) return { state: 'expired' }
    const a = await this.call('pair/state', { slot: p.slot })
    if (a.status !== 200) {
      if (a.status === 404) { this.pairing = null; return { state: 'expired' } }
      throw new HriError(codeOf(a))
    }
    const st = a.json?.state
    if (st === 'expired' || Date.parse(p.expires_at) < this.shop.now()) { this.pairing = null; this.shop.touch(); return { state: 'expired' } }
    if (st !== 'joined' || typeof a.json?.hello !== 'string' || typeof a.json?.device_msg !== 'string') return { state: 'waiting' }
    this.pairing = null                                    // one code, one device, whatever comes next
    this.shop.touch()
    let key: CryptoKey
    let hello: { kind?: unknown; name?: unknown }
    try {
      key = await finishExchange(p.half, a.json.device_msg, p.slot)
      hello = await unseal(key, a.json.hello, p.slot, 'pair')
    } catch {
      // Right first digits, wrong secret: the two sides made different keys. Nothing of the shop was sent; the
      // answer is sealed with a key nobody holds, so the device reads it as "the code was mistyped".
      const nobody = await importKey(globalThis.crypto.getRandomValues(new Uint8Array(32)))
      await this.call('pair/answer', { slot: p.slot, accept: false, answer: await seal(nobody, { ok: false }, p.slot, 'pair') }).catch(() => null)
      return { state: 'wrong_code' }
    }
    const kind: MeshKind = hello.kind === 'phone' ? 'phone' : 'annex'
    const name = typeof hello.name === 'string' ? hello.name.slice(0, 40) : ''
    const id = uuid()
    let added: { id: string; kind: MeshKind; name: string; number: number; register_id: string | null; code: string | null }
    try {
      added = await this.shop.local('mesh_add', { p_org: this.shop.org, p_id: id, p_kind: kind, p_name: name })
    } catch (e) {
      const limit = e instanceof HriError && (e.code === 'mesh_limit' || e.code === 'till_limit')
      const answer = await seal(key, { ok: false, reason: limit ? 'limit' : 'refused', max: limit ? Number(e.detail?.max ?? 0) : 0 }, p.slot, 'pair')
      await this.call('pair/answer', { slot: p.slot, accept: false, answer }).catch(() => null)
      if (limit) return { state: 'limit', max: Number((e as HriError).detail?.max ?? 0) }
      throw e
    }
    await this.shop.vault.set(keyOf(id), await exportKey(key))
    this.keys.set(id, key)
    const answer = await seal(key, {
      ok: true, id, kind, name: added.name, number: added.number, code: added.code, register_id: added.register_id,
      main_device: this.shop.device, shop: this.shop.summary?.shop?.name ?? '',
    }, p.slot, 'pair')
    const r = await this.call('pair/answer', { slot: p.slot, accept: true, device_id: id, answer })
    if (r.status !== 200) {
      // The server did not take the answer: the device never learns it was added, so it is taken off again.
      await this.shop.local('mesh_remove', { p_org: this.shop.org, p_id: id }).catch(() => null)
      throw new HriError(codeOf(r))
    }
    await this.sendSnapshot(id, true).catch((e) => { this.lastError = e instanceof HriError ? e.code : String(e?.message ?? e) })
    return { state: 'done', device: { id, kind, name: added.name, number: added.number, code: added.code } }
  }

  /** Stops the code on screen. */
  closePairing(): void { this.pairing = null; this.shop.touch() }

  /** Removes a device: from now on the server refuses it and this computer takes nothing more from it. */
  async remove(id: string): Promise<void> {
    await this.shop.local('mesh_remove', { p_org: this.shop.org, p_id: id })
    await this.shop.vault.del(keyOf(id))
    this.keys.delete(id)
    this.lastSent.delete(id)
    this.liveAt.delete(id)
    try { await this.call('mesh/remove', { id }) } catch { /* removed here; the server is told at the next round */ }
    this.shop.touch()
  }

  async retry(id: string): Promise<void> {
    await this.shop.local('mesh_retry', { p_org: this.shop.org, p_device: id })
    await this.round()
  }

  async flagSeen(id: string): Promise<void> {
    await this.shop.local('mesh_flag_seen', { p_org: this.shop.org, p_id: id })
    this.shop.touch()
  }

  private async sendSnapshot(id: string, force = false): Promise<boolean> {
    const key = await this.keyFor(id)
    if (!key) return false
    const snap = await this.shop.local<Record<string, unknown>>('mesh_snapshot', { p_org: this.shop.org, p_device: id }, null)
    const text = JSON.stringify(snap)
    const hash = await sha(text)
    const last = this.lastSent.get(id)
    if (!force && last && last.hash === hash && this.shop.now() - last.at < SNAPSHOT_EVERY) return false
    const a = await this.call('mail/send', { to: id, body: await seal(key, snap, id, 'down'), replace: 'snapshot' })
    if (a.status !== 200) throw new HriError(codeOf(a))
    this.lastSent.set(id, { hash, at: this.shop.now() })
    return true
  }

  /** Something changed here: the devices get a fresh copy in a few seconds (one copy for several changes). */
  changed(delayMs = 15_000): void {
    this.liveDirty = true
    if (!this.started || this.soon) return
    this.soon = setTimeout(() => { this.soon = null; void this.round().catch(() => { /* next round */ }) }, delayMs)
  }

  private started = false
  private timer: ReturnType<typeof setInterval> | null = null
  start(everyMs = MAIN_TICK): void {
    if (this.timer) return
    this.started = true
    this.timer = setInterval(() => { void this.round().catch(() => { /* next round */ }) }, everyMs)
  }
  stop(): void {
    if (this.timer) clearInterval(this.timer)
    if (this.soon) clearTimeout(this.soon)
    this.timer = null; this.soon = null; this.started = false
  }

  /** One round: what the devices sent is opened, recorded, acknowledged; each device gets a copy when needed. */
  round(): Promise<void> {
    this.running ??= this.doRound().finally(() => { this.running = null })
    return this.running
  }

  private async doRound(): Promise<void> {
    const shop = this.shop
    if (!shop.org || shop.db.closed || this.unavailable) return
    const ids = (await shop.db.query<{ id: string }>('select id from hri_local.mesh_devices where removed_at is null')).rows.map((r) => r.id)
    if (!ids.length) return
    let ok = true
    try {
      // What the devices sent.
      for (let n = 0; n < 10; n++) {
        const a = await this.call('mail/take', {})
        if (a.status !== 200 || !Array.isArray(a.json?.letters)) throw new HriError(codeOf(a))
        const done: unknown[] = []
        for (const l of a.json.letters) {
          done.push(l.id)
          const from = String(l.from ?? '')
          const key = ids.includes(from) ? await this.keyFor(from) : null
          if (!key) continue                                // a removed device's letter: dropped
          let opened: { letters?: unknown; version?: unknown }
          try { opened = await unseal(key, String(l.body), from, 'up') } catch { continue }
          if (isLiveAsk(opened)) {
            // Who is signed in on that phone now: the figures of "Ma boutique" go to them (or stop).
            await shop.local('live_ask', { p_device: from, p_user: asUuid(opened.by), p_refresh: opened.refresh === true }, null).catch(() => null)
            continue
          }
          await shop.local('mesh_receive', { p_org: shop.org, p_device: from, p_letters: Array.isArray(opened.letters) ? opened.letters : [],
            p_version: typeof opened.version === 'string' ? opened.version : null }, null)
        }
        // Kept here first, then deleted there: a letter is never lost between the two.
        if (done.length) await this.call('mail/ack', { ids: done })
        if (!a.json.more) break
      }
      const r = await shop.local<{ done: number; failed: number }>('mesh_process', { p_org: shop.org }, null)
      if (r.done || r.failed) { await shop.refresh(); this.changedHere = true }
      if (r.done) this.liveDirty = true
      for (const id of ids) await this.sendSnapshot(id).catch(() => { ok = false })
      await this.sendLive(ids).catch(() => { ok = false })
      this.lastError = null
    } catch (e) {
      ok = false
      this.lastError = e instanceof HriError ? e.code : String((e as Error)?.message ?? e).slice(0, 200)
    }
    this.lastRound = { at: shop.now(), ok }
    await this.loadStatus().catch(() => null)
    shop.touch()
  }
  /** Set when a round recorded letters, so the screens read their figures again. */
  changedHere = false

  // ───── "Ma boutique": today's figures for the owner's phone (lib/local/live.ts) ─────
  /** Something was sold, closed or changed since the figures last went. */
  liveDirty = false
  /** When each phone last got its figures (this computer's clock). */
  private liveAt = new Map<string, number>()

  /**
   * Sends each phone whose signed-in person wants them today's figures: at once when "Actualiser" was pressed there,
   * at most once a minute after a change here, and every few minutes anyway. Worked out as that person (their rights),
   * sealed with the phone's key; the server keeps only the newest. Someone who may not see them gets a refusal, once.
   */
  private async sendLive(ids: string[]): Promise<void> {
    const shop = this.shop
    const targets = await shop.local<Array<{ device_id: string; refresh: boolean }>>('live_targets', {}, null)
    let left = false
    for (const tg of targets) {
      if (!ids.includes(tg.device_id)) continue
      const now = shop.now()
      if (!liveDue({ refresh: tg.refresh, dirty: this.liveDirty, last: this.liveAt.get(tg.device_id) ?? 0, now })) {
        if (this.liveDirty) left = true
        continue
      }
      const key = await this.keyFor(tg.device_id)
      if (!key) continue
      const made = await shop.local<{ data?: LiveLetter['data']; refused?: string; for?: string }>('live_for', { p_org: shop.org, p_device: tg.device_id }, null)
      const letter: LiveLetter = { t: 'live', v: 1, to: tg.device_id, for: made.for ?? null, ...(made.data ? { data: made.data } : { refused: made.refused ?? 'error' }) }
      const a = await this.call('mail/send', { to: tg.device_id, body: await seal(key, letter, tg.device_id, 'down'), replace: 'live' })
      if (a.status !== 200) throw new HriError(codeOf(a))
      await shop.local('live_sent', { p_device: tg.device_id, p_refused: !made.data }, null)
      this.liveAt.set(tg.device_id, now)
    }
    this.liveDirty = left
  }

  /** What the status line shows (names and counts only), read again after each round. */
  status: MeshStatus | null = null
  async loadStatus(): Promise<MeshStatus | null> {
    if (!this.shop.org || this.shop.db.closed || this.shop.meshDevice) return null
    this.status = await this.shop.local<MeshStatus>('mesh_status', {}, null)
    return this.status
  }
}

export interface MeshStatus {
  devices: Array<{ id: string; name: string; kind: MeshKind; last_contact: string | null; waiting_sales: number; waiting_since: string | null; failed: number }>
  flags: number
}

// ───────────────────────── An annex till or a phone ─────────────────────────
export class MeshDevice {
  private keyObj: CryptoKey | null = null
  private running: Promise<void> | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private soon: ReturnType<typeof setTimeout> | null = null
  lastRound: { at: number; ok: boolean } | null = null
  /** Why the last round stopped, for the screens (an error's code, never a letter's content). */
  lastError: string | null = null
  /** What waits to go to the main till, as the last round counted it. */
  waiting = { n: 0, sales: 0, since: null as string | null }
  /** A phone: "Actualiser" was pressed, the main till is asked at the next round. */
  liveRefresh = false
  /** A phone: who the main till was last told is signed in here (undefined: not told yet since this start), and when. */
  private liveTold: string | null | undefined = undefined
  private liveToldAt = 0
  /** A phone: when "Actualiser" was last sent, to say "asked at…" until the figures come. */
  liveAskedAt: number | null = null

  constructor(private readonly shop: LocalShop, public self: MeshSelf) {}

  get role(): MeshKind { return this.self.role }
  get removed(): boolean { return !!this.self.removed }

  private async key(): Promise<CryptoKey> {
    this.keyObj ??= await importKey(this.self.key)
    return this.keyObj
  }

  private call(path: string, body: Record<string, unknown>): Promise<Answer> {
    return post(this.shop, this.self.server, path, body, this.self.token)
  }

  start(everyMs = DEVICE_TICK): void {
    if (this.timer) return
    this.timer = setInterval(() => { void this.round().catch(() => { /* next round */ }) }, everyMs)
    void this.round().catch(() => { /* next round */ })
  }
  stop(): void {
    if (this.timer) clearInterval(this.timer)
    if (this.soon) clearTimeout(this.soon)
    this.timer = null; this.soon = null
  }
  /** Something was done here: it goes to the main till in a moment. */
  changed(delayMs = 2_000): void {
    if (!this.timer || this.soon) return
    this.soon = setTimeout(() => { this.soon = null; void this.round().catch(() => { /* next round */ }) }, delayMs)
  }

  round(): Promise<void> {
    this.running ??= this.doRound().finally(() => { this.running = null })
    return this.running
  }

  /** A phone's "Actualiser": the main till is asked for fresh figures now, and answers at its next round. */
  async askLive(): Promise<void> {
    this.liveRefresh = true
    await this.round()
    if (this.liveRefresh) await this.round()           // a round already under way had passed the asking
  }

  /** A phone tells the main till who is signed in here, when that changed, when asked to refresh, and now and then. */
  private async tellLive(): Promise<boolean> {
    const shop = this.shop
    if (this.role !== 'phone' || !shop.org) return true
    const me = await shop.local<{ user: string } | null>('live_viewer', {}).catch(() => null)
    const by = asUuid(me?.user)
    const now = shop.now()
    if (!this.liveRefresh && by === this.liveTold && !(by && now - this.liveToldAt > ASK_AGAIN)) return true
    const refresh = this.liveRefresh && !!by
    const ask: LiveAsk = { t: 'live_ask', v: 1, by, refresh, at: new Date(now).toISOString() }
    const a = await this.call('mail/send', { to: 'main', body: await seal(await this.key(), ask, this.self.id, 'up'), replace: 'ask' })
    if (a.status === 403 && a.json?.error?.code === 'srv_mesh_removed') { await this.markRemoved(); return false }
    if (a.status !== 200) throw new HriError(codeOf(a))
    // Someone new signed in, or "Actualiser": the main till answers at its next round; the screen says it asked.
    if (refresh || (by && by !== this.liveTold)) this.liveAskedAt = now
    this.liveTold = by
    this.liveToldAt = now
    this.liveRefresh = false
    return true
  }

  /** The main till's figures for this phone: kept (only the newest), or forgotten when the person may not see them. */
  private async keepLive(l: LiveLetter): Promise<void> {
    if (l.to !== this.self.id) return
    if (l.data && asUuid(l.for)) await this.shop.local('live_keep', { p_live: { for: l.for, data: l.data } }, null)
    else await this.shop.local('live_forget', { p_user: asUuid(l.for) }, null)
    this.liveAskedAt = null
  }

  private async markRemoved(): Promise<void> {
    this.self = { ...this.self, removed: true }
    await this.shop.vault.set(SELF_KEY, this.self)
    this.stop()
    this.shop.touch()
  }

  private async doRound(): Promise<void> {
    const shop = this.shop
    if (shop.db.closed || this.removed) return
    let ok = true
    try {
      // What this device did, in order.
      if (shop.org && this.role === 'annex') await shop.local('mesh_collect', { p_org: shop.org }, null)
      const p = await shop.local<{ letters: Array<{ seq: number }>; waiting: number; waiting_sales: number; waiting_since: string | null }>('mesh_pending', {}, null)
      this.waiting = { n: Number(p.waiting) || 0, sales: Number(p.waiting_sales) || 0, since: p.waiting_since }
      if (p.letters.length) {
        const body = await seal(await this.key(), { v: 1, version: '1', letters: p.letters }, this.self.id, 'up')
        const a = await this.call('mail/send', { to: 'main', body })
        if (a.status === 403 && a.json?.error?.code === 'srv_mesh_removed') { await this.markRemoved(); return }
        if (a.status !== 200) throw new HriError(codeOf(a))
        await shop.local('mesh_sent', { p_seqs: p.letters.map((l) => l.seq) }, null)
      }
      if (!(await this.tellLive())) return
      // The main till's copy: only the newest counts.
      const a = await this.call('mail/take', {})
      if (a.status === 403 && a.json?.error?.code === 'srv_mesh_removed') { await this.markRemoved(); return }
      if (a.status !== 200 || !Array.isArray(a.json?.letters)) throw new HriError(codeOf(a))
      const letters: Array<{ id: unknown; from: unknown; body: unknown }> = a.json.letters
      let newest: Record<string, any> | null = null
      let live: LiveLetter | null = null
      for (const l of letters) {
        if (l.from !== 'main') continue
        try {
          const v = await unseal<Record<string, any>>(await this.key(), String(l.body), this.self.id, 'down')
          if (isLiveLetter(v)) live = v; else newest = v
        } catch { /* not for this key: dropped */ }
      }
      if (newest) await this.apply(newest)
      if (live && this.role === 'phone' && shop.org) await this.keepLive(live)
      if (letters.length) await this.call('mail/ack', { ids: letters.map((l) => l.id) })
      const q = await shop.local<{ waiting: number; waiting_sales: number; waiting_since: string | null }>('mesh_pending', {}, null)
      this.waiting = { n: Number(q.waiting) || 0, sales: Number(q.waiting_sales) || 0, since: q.waiting_since }
      this.lastError = null
    } catch (e) {
      ok = false
      this.lastError = e instanceof HriError ? e.code : String((e as Error)?.message ?? e).slice(0, 200)
    }
    this.lastRound = { at: shop.now(), ok }
    shop.touch()
  }

  /** Takes the main till's copy, then its licence (checked against the main till's computer) and stop list. */
  async apply(snap: Record<string, any>): Promise<void> {
    const shop = this.shop
    if (snap?.device?.id !== this.self.id) return
    const first = !shop.org
    await shop.local('mesh_apply', { p_snap: snap }, null)
    if (first) await shop.adopt()
    if (typeof snap.licence_code === 'string') await shop.applyCodeFromServer(snap.licence_code).catch(() => { /* the code in use stays */ })
    if (typeof snap.stop_list === 'string') await shop.takeStopList(snap.stop_list).catch(() => { /* the list in use stays */ })
    if (snap.device?.name && snap.device.name !== this.self.name) {
      this.self = { ...this.self, name: String(snap.device.name).slice(0, 40) }
      await shop.vault.set(SELF_KEY, this.self)
    }
    await shop.refresh()
  }
}

// ───────────────────────── Joining a shop ─────────────────────────
export type JoinProblem = 'bad_code' | 'unknown_code' | 'wrong_code' | 'limit' | 'refused' | 'expired' | 'no_server' | 'unreachable'

/**
 * A new device joins the shop whose code it was given: the key exchange, then the main till's answer.
 * Waits up to `waitMs` for that answer (the main till looks every few seconds while its code is on screen).
 */
export async function joinShop(shop: LocalShop, text: string, kind: MeshKind, name: string,
  o: { waitMs?: number; everyMs?: number; sleep?: (ms: number) => Promise<void> } = {}): Promise<{ ok: true; self: MeshSelf } | { ok: false; problem: JoinProblem; max?: number }> {
  const server = shop.config.server
  if (!server) return { ok: false, problem: 'no_server' }
  const code = readCode(text)
  if (!code) return { ok: false, problem: 'bad_code' }
  const token = newToken()
  const half = await startExchange(code.secret, 'device')
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  try {
    const j = await post(shop, server, 'pair/join', { slot: code.slot, msg: half.msg }, token)
    if (j.status === 404) return { ok: false, problem: 'unknown_code' }
    if (j.status !== 200 || typeof j.json?.main_msg !== 'string') return { ok: false, problem: j.status === 429 ? 'refused' : 'unreachable' }
    let key: CryptoKey
    try { key = await finishExchange(half, j.json.main_msg, code.slot) } catch { return { ok: false, problem: 'wrong_code' } }
    const hello = await seal(key, { v: 1, kind, name: name.trim().slice(0, 40) }, code.slot, 'pair')
    const h = await post(shop, server, 'pair/hello', { slot: code.slot, hello }, token)
    if (h.status !== 200) return { ok: false, problem: h.status === 404 ? 'expired' : 'unreachable' }
    const until = Date.now() + (o.waitMs ?? 10 * 60_000)
    for (;;) {
      const r = await post(shop, server, 'pair/result', { slot: code.slot }, token)
      const st = r.json?.state
      if (r.status === 404 || st === 'expired') return { ok: false, problem: 'expired' }
      if (r.status === 200 && st === 'accepted') {
        let a: Record<string, any>
        try { a = await unseal(key, String(r.json.answer), code.slot, 'pair') } catch { return { ok: false, problem: 'wrong_code' } }
        if (a.ok !== true || a.id !== r.json.device_id) return { ok: false, problem: 'refused' }
        const self: MeshSelf = {
          role: a.kind === 'phone' ? 'phone' : 'annex', id: String(a.id), name: String(a.name ?? ''), number: Number(a.number) || 0,
          code: typeof a.code === 'string' ? a.code : null, register_id: typeof a.register_id === 'string' ? a.register_id : null,
          main_device: String(a.main_device ?? ''), shop: String(a.shop ?? ''), server, token, key: await exportKey(key),
          paired_at: new Date(shop.now()).toISOString(),
        }
        await shop.vault.set(SELF_KEY, self)
        shop.becomeDevice(self)
        return { ok: true, self }
      }
      if (r.status === 200 && st === 'refused') {
        // A refusal the device can read came from the main till (the licence's limit); one it cannot read means
        // the two keys differ: the code's secret part was mistyped.
        try {
          const a = await unseal<{ reason?: string; max?: number }>(key, String(r.json.answer ?? ''), code.slot, 'pair')
          return a.reason === 'limit' ? { ok: false, problem: 'limit', max: Number(a.max) || 0 } : { ok: false, problem: 'refused' }
        } catch { return { ok: false, problem: 'wrong_code' } }
      }
      if (r.status !== 200 && r.status !== 404) return { ok: false, problem: 'unreachable' }
      if (Date.now() > until) return { ok: false, problem: 'expired' }
      await sleep(o.everyMs ?? 2_000)
    }
  } catch (e) {
    if (e instanceof HriError && e.code === 'mesh_unreachable') return { ok: false, problem: 'unreachable' }
    throw e
  }
}

/** What this computer is: a paired device (with what it keeps), or the main till. */
export async function readSelf(shop: LocalShop): Promise<MeshSelf | null> {
  const s = await shop.vault.get<MeshSelf>(SELF_KEY)
  return s && typeof s.id === 'string' && typeof s.key === 'string' && typeof s.token === 'string' ? s : null
}

export async function forgetSelf(shop: LocalShop): Promise<void> {
  await shop.vault.del(SELF_KEY)
}

/** The functions an annex till may call on its own copy; everything else is done at the main till. */
export const ANNEX_WRITES = new Set([
  'create_sale', 'open_cash_session', 'close_cash_session', 'close_cash_session_counted', 'cash_in_out', 'hold_ticket', 'take_held_ticket', 'delete_held_ticket',
  'open_drawer', 'request_approval',
])

/** What the main till's status line says: the first thing to look at, or that all is up to date (null: no device). */
export type StatusLine =
  | { tone: 'ok'; key: 'tills.status_ok'; vars: { n: number } }
  | { tone: 'bad'; key: 'tills.status_failed'; vars: { name: string; n: number } }
  | { tone: 'warn'; key: 'tills.status_flag'; vars: Record<string, never> }
  | { tone: 'warn'; key: 'tills.status_waiting'; vars: { name: string; n: number; min: number } }
  | { tone: 'warn'; key: 'tills.status_silent'; vars: { name: string; date: string } }

/** A device unheard of for this long is named in the status line (a phone, rarely used, is not). */
export const SILENT_AFTER = 2 * 3_600_000

export function statusLine(st: MeshStatus | null, now: number): StatusLine | null {
  if (!st || !st.devices.length) return null
  const failed = st.devices.find((d) => d.failed > 0)
  if (failed) return { tone: 'bad', key: 'tills.status_failed', vars: { name: failed.name, n: failed.failed } }
  if (st.flags > 0) return { tone: 'warn', key: 'tills.status_flag', vars: {} }
  const late = st.devices.find((d) => d.waiting_sales > 0 && d.waiting_since && now - Date.parse(d.waiting_since) > 5 * 60_000)
  if (late) return { tone: 'warn', key: 'tills.status_waiting', vars: { name: late.name, n: late.waiting_sales, min: Math.floor((now - Date.parse(late.waiting_since!)) / 60_000) } }
  const silent = st.devices.find((d) => d.kind === 'annex' && d.last_contact && now - Date.parse(d.last_contact) > SILENT_AFTER)
  if (silent) return { tone: 'warn', key: 'tills.status_silent', vars: { name: silent.name, date: silent.last_contact! } }
  return { tone: 'ok', key: 'tills.status_ok', vars: { n: st.devices.length } }
}

/** Who opens Réglages › Caisses et téléphones: the owner, and a gérant on the shop's own computer (not on a paired device). */
export const mayPair = (s: { m: { role: string }; mode?: Session['mode'] | string }): boolean =>
  (s.m.role === 'owner' || s.m.role === 'gerant') && s.mode !== 'cloud' && !runtime.shop?.meshDevice

/**
 * What an annex till's people may do there: selling and their till day. Everything else (products, customers'
 * cards, purchases, the team, the settings) is done at the main till, so its menus and buttons are not shown here.
 */
export const ANNEX_RIGHTS = new Set(['sales.create', 'sales.credit', 'sales.credit_over_limit', 'sales.discount', 'sales.price_override', 'sales.price_level',
  'sales.misc_line', 'sales.view_all', 'customers.view', 'cash.session', 'cash.manage', 'catalog.view', 'stock.view', 'reports.view'])
