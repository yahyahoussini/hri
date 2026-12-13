// The program installed on the shop's own computer.
//
// It answers the screens' calls from a database kept on this device, so everything works
// with no internet. Around that it looks after what a hosted service would otherwise do:
// who is at the keyboard (a PIN each), the licence (a signed code, checked here), the
// clock (so that a licence is not stretched by setting the date back), the seller's list
// of stopped licences (read when there is internet), and backups.
//
// Two doors to the database:
//   rpc(…)    the shared API, as the signed-in person, exactly as on Supabase;
//   local(…)  the installed program's own functions (schema hri_local), which no screen
//             role can reach and which run as the database's owner.
import type { PGlite } from '@electric-sql/pglite'
import { HriError, type Driver } from '../api'
import { backupFileName, packBackup, readBackupLabel, unpackBackup, type BackupLabel } from '../backupFile'
import { cleanKeys, type Config, type Seller } from '../config'
import {
  newDeviceCode, normalizeCode, readLicence, readStatusList, STATUS_FILE, stoppedBy, wrongDevice,
  type Licence, type LicenceState, type StatusList,
} from '../licence'
import { checkCode, type CodeResult } from './licenceCode'
import { callFn, isReadOnlyRefusal } from '../pgrpc'
import { memoryPictureStore, openPictureStore, packPictures, PictureBook, unpackPictures, type Pictures, type PictureStore } from '../pictures'
import type { Role } from '../types'
import { closeDb, EngineError, flushDb, openEngine, wipeStorage, type SqlFile } from './engine'
import { blobBytes, folderPermission, pruneFolder, writeToFolder, type FolderHandle } from './files'
import { onPageLeaving } from './pageLeave'
import { ServerLink } from './serverLink'
import { ANNEX_WRITES, forgetSelf, MeshDevice, MeshMain, readSelf, type MeshSelf } from './tills'
import { cleanSeller, hasContact, pickCode, type Invite } from './setup'
import { memoryVault, openVault, recall, remember, type Vault } from './vault'

export const APP_VERSION = '1.0.0'
export const DB_NAME = 'hri-shop-v1'
export const KEEP_BACKUPS = 14
const DAY = 86_400_000

/** Why the shop may look but not write, apart from the licence's own dates. */
export type Hold = 'clock' | 'device'
const HOLD_CODE: Record<Hold, string> = { clock: 'clock_back', device: 'wrong_device' }

export interface Person { user_id: string; full_name: string; role: Role; has_pin: boolean; locked_until: string | null }

export type SignInResult =
  | { ok: true; role: Role }
  | { ok: false; reason: 'wrong_pin'; attempts_left: number }
  | { ok: false; reason: 'locked'; until: string }
  | { ok: false; reason: 'no_pin' | 'paused' }

export type { CodeProblem, CodeResult } from './licenceCode'

export interface AutoStatus {
  at: string
  reason: 'day_closed' | 'daily' | 'asked'
  name: string
  folder: 'saved' | 'none' | 'permission' | 'failed'
  server: 'sent' | 'off' | 'needs_passphrase' | 'failed'
}

export interface Summary {
  shop: { id: string; name: string; city: string | null; status: string; licence_id: string | null; licence_kind: string; state: LicenceState; backup_part: boolean } | null
  licence: { code: string; licence: Licence; applied_at: string } | null
  stopped: { serial: number; reason: string | null; licence_id: string | null; at: string } | null
  stop_list: { serial: number; text: string; checked_at: string } | null
  clock: { at: string } | null
  last_backup: { at: string; kind: 'manual' | 'auto' | 'restored' } | null
  auto_backup: AutoStatus | null
  idle_minutes: number
  counts: Record<string, number>
  migrations: string[]
}

export interface NewShop {
  name: string; city: string; phone: string; owner: string; pin: string
  /** From the seller's invitation, when there was one. */
  ice?: string; lang?: string | null; ref?: string | null; seller?: Seller | null
}

export interface OpenOptions {
  /** Where the database is kept. Left out: the browser's storage, or memory when the settings say so. */
  dataDir?: string
  files?: SqlFile[]
  vault?: Vault
  /** Where the products' pictures are kept. Left out: the browser's storage, or memory with a database in memory. */
  pictures?: PictureStore
  onStep?: (step: 'engine' | 'schema') => void
}

/** What the last restore did with the products' pictures. */
export type RestoredPictures = { state: 'back'; n: number } | { state: 'kept' } | { state: 'unreadable' }

const dump = async (db: PGlite) => blobBytes(await db.dumpDataDir('gzip'))

export class LocalShop implements Driver {
  readonly kind = 'local' as const
  db: PGlite
  /** The shop kept on this computer; null until one is created or restored. */
  org: string | null = null
  userId: string | null = null
  /** This computer's code, which a licence can be made for. */
  device = ''
  summary: Summary | null = null
  /** The clock the program trusts; a test may replace it. */
  now: () => number = () => Date.now()
  /** Grows with every change, for screens that follow this object. */
  version = 0

  /** The seller's keys pinned in this shop's database (see lib/config.ts, order (b)). */
  pinned: string[] = []

  private clockBack = false
  private licenceProblem: 'device' | null = null
  /**
   * True when the saved code is not signed by a trusted key, or the shop had licence values with no code:
   * the shop then has what a shop without a code has (its trial), and the licence tab says so.
   */
  unverified = false
  private listeners = new Set<() => void>()
  private timer: ReturnType<typeof setInterval> | null = null

  /** The link with the seller's server, when the settings file names one (see serverLink.ts). */
  readonly link: ServerLink | null

  /** The products' pictures, kept beside the database (lib/pictures.ts). */
  readonly pictures: PictureBook
  /** The shop's other tills and phones, when this computer is the main till (tills.ts). */
  readonly mesh: MeshMain
  /** Set when this computer is an annex till or a phone paired with a main till (tills.ts). */
  device_: MeshDevice | null = null
  get meshDevice(): MeshDevice | null { return this.device_ }
  /** The computer a licence code must be made for: this one, or the main till's for a paired device. */
  get licenceDevice(): string { return this.device_?.self.main_device || this.device }
  /** Set by restore(): whether the file brought its pictures back. */
  restoredPictures: RestoredPictures | null = null

  constructor(db: PGlite, readonly config: Config, readonly vault: Vault, private readonly where: { dataDir?: string; files?: SqlFile[]; pictures?: PictureStore }) {
    this.db = db
    this.pictures = new PictureBook(where.pictures ?? memoryPictureStore())
    this.link = config.server ? new ServerLink(this, config.server, APP_VERSION) : null
    this.mesh = new MeshMain(this)
  }

  /** This computer is now an annex till or a phone of another shop's main till (after joinShop, or at start). */
  becomeDevice(self: MeshSelf): void {
    this.device_?.stop()
    this.device_ = new MeshDevice(this, self)
    if (this.timer) this.device_.start()
    this.emit()
  }

  /**
   * A device the main till removed (or one given back) starts over: its copy of the shop is erased from this
   * computer, with what it kept for the pairing. What it had not sent is lost: the screen says how much first.
   */
  async forgetDevice(): Promise<void> {
    if (!this.device_) return
    this.device_.stop()
    await this.reopen(null)
    await forgetSelf(this)
    this.device_ = null
    this.userId = null
    await this.adopt()
  }

  // ───────── Following changes ─────────
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  getVersion = (): number => this.version
  private emit(): void { this.version += 1; for (const fn of this.listeners) fn() }
  /** Tells the screens that something they show changed outside the database's own facts (the server link). */
  touch(): void { this.emit() }

  /** The keys a licence code, or the list of stopped licences, must be signed with on this shop. */
  get keys(): string[] {
    if (this.config.keySource === 'build' || !this.pinned.length) return this.config.licencePublicKeys
    return this.pinned
  }
  get keySource(): 'build' | 'pinned' | 'file' | 'demo' | 'none' {
    return this.config.keySource !== 'build' && this.pinned.length ? 'pinned' : this.config.keySource
  }

  /** Reads the pinned keys; the first time a shop meets a settings file that names keys, those keys are pinned for good. */
  private async loadKeys(): Promise<void> {
    if (!this.org) { this.pinned = []; return }
    const v = (await this.db.query<{ v: unknown }>(`select hri_local.get('licence_keys') as v`)).rows[0]?.v
    this.pinned = cleanKeys(v)
    if (!this.pinned.length && this.config.keySource === 'file') {
      await this.put('licence_keys', this.config.licencePublicKeys)
      this.pinned = [...this.config.licencePublicKeys]
    }
  }

  get hold(): Hold | null { return this.clockBack ? 'clock' : this.licenceProblem }
  get hasData(): boolean { const c = this.summary?.counts; return !!c && (c.sales ?? 0) + (c.products ?? 0) + (c.customers ?? 0) > 0 }

  // ───────── The two doors ─────────
  async rpc<T = any>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    const hold = this.hold
    const writes = await this.changes('public', fn)
    // A paired device works on a copy: an annex sells and keeps its till's day, a phone only reads. Anything else
    // is done at the main till, whose database is the shop's.
    const dev = this.device_
    if (dev && writes && (dev.role === 'phone' || dev.removed || !ANNEX_WRITES.has(fn))) throw new HriError('mesh_main_only')
    try {
      const r = await callFn<T>(this.db, this.userId, fn, args, { readOnly: hold !== null })
      // A sale whose ticket is printed must still be there after a power cut: the answer waits for the storage.
      if (hold === null && writes) {
        await this.flush()
        if (dev) dev.changed(); else this.mesh.changed()
      }
      if (fn === 'close_cash_session' || fn === 'close_cash_session_counted') void this.autoBackup('day_closed').catch(() => { /* reported in the backup's status line */ })
      return r
    } catch (e) {
      if (hold && isReadOnlyRefusal(e)) throw new HriError(HOLD_CODE[hold])
      throw e
    }
  }

  async local<T = any>(fn: string, args: Record<string, unknown> = {}, asUser: string | null = this.userId): Promise<T> {
    const r = await callFn<T>(this.db, asUser, fn, args, { schema: 'hri_local', role: null })
    if (await this.changes('hri_local', fn)) {
      await this.flush()
      if (fn === 'mesh_phone_count') this.device_?.changed()
    }
    return r
  }

  private async put(key: string, value: unknown): Promise<void> {
    await this.db.query('select hri_local.put($1, $2)', [key, JSON.stringify(value)])
    await this.flush()
  }

  /** Waits until everything written so far is in the browser's storage (see engine.ts). */
  flush(): Promise<void> { return this.db.closed ? Promise.resolve() : flushDb(this.db) }

  /** Functions that only read (stable) answer at once; the others wait for the storage. Asked of Postgres once each. */
  private volatility = new Map<string, boolean>()
  private async changes(schema: string, fn: string): Promise<boolean> {
    const key = `${schema}.${fn}`
    let v = this.volatility.get(key)
    if (v === undefined) {
      const rows = (await this.db.query<{ v: string }>(
        'select p.provolatile as v from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace where n.nspname = $1 and p.proname = $2',
        [schema, fn])).rows
      v = rows.length === 0 || rows.some((r) => r.v === 'v')
      this.volatility.set(key, v)
    }
    return v
  }

  /** What the seller's invitation left with the shop: the client's reference and the seller's contact. */
  setup: { client_ref: string | null; seller: Seller | null } = { client_ref: null, seller: null }

  /** Reads again what this installation knows about itself. */
  async refresh(): Promise<void> {
    this.summary = this.org ? await this.local<Summary>('summary', { p_org: this.org }) : null
    const f = this.org ? await this.local<{ client_ref: string | null; seller: unknown }>('setup_facts') : null
    this.setup = { client_ref: f?.client_ref ?? null, seller: f?.seller ? cleanSeller(f.seller) : null }
    this.emit()
  }

  /** How to reach the seller: the settings file's contact when it has one, else the one the invitation left. */
  get seller(): Seller | null {
    return hasContact(this.config.seller) ? this.config.seller : hasContact(this.setup.seller) ? this.setup.seller : null
  }

  /** An invitation opened where the shop already exists: keeps only the reference and the seller's contact the shop does not have. */
  async keepInvite(inv: Invite): Promise<string[]> {
    if (!this.org) throw new HriError('no_shop')
    const r = await this.local<{ kept: string[] }>('keep_invite', { p_org: this.org, p_ref: inv.ref, p_seller: hasContact(inv.seller) ? inv.seller : null }, null)
    await this.refresh()
    return r.kept
  }
  /** Would an invitation add anything to this shop? */
  inviteAdds(inv: Invite): boolean {
    return (!!inv.ref && !this.setup.client_ref) || (hasContact(inv.seller) && !this.setup.seller)
  }

  /** Finds the shop in the database and checks its licence and the clock. Called at start and after a restore. */
  async adopt(): Promise<void> {
    const shop = (await this.db.query<{ r: { id: string } | null }>('select hri_local.shop() as r')).rows[0]?.r
    this.org = shop?.id ?? null
    await this.loadKeys()
    await this.refresh()
    await this.verifyLicence()
    await this.checkClock()
    await this.link?.load()
  }

  /** The licence in use, once its code was checked: null with no code or an unverified one. */
  get licenceInUse(): Licence | null {
    return this.unverified ? null : this.summary?.licence?.licence ?? null
  }

  // ───────── First start ─────────
  async createShop(input: NewShop): Promise<{ org_id: string; user_id: string }> {
    const r = await this.local<{ org_id: string; user_id: string }>('create_shop', {
      p_name: input.name, p_city: input.city, p_phone: input.phone, p_owner: input.owner, p_pin: input.pin, p_trial_days: this.config.trialDays,
    }, null)
    this.org = r.org_id
    this.userId = r.user_id
    if (input.ice || input.lang || input.ref || hasContact(input.seller)) {
      await this.local('keep_invite', {
        p_org: r.org_id, p_ref: input.ref ?? null, p_seller: hasContact(input.seller) ? input.seller : null,
        p_ice: input.ice ?? null, p_lang: input.lang ?? null, p_only_missing: false,
      }, null)
    }
    await this.loadKeys()
    await this.setClockMark(this.now())
    await this.refresh()
    return r
  }

  // ───────── Who is at the keyboard ─────────
  people(): Promise<Person[]> {
    return this.org ? this.local<Person[]>('people', { p_org: this.org }, null) : Promise.resolve([])
  }

  async signIn(user: string, pin: string): Promise<SignInResult> {
    const r = await this.local<SignInResult>('sign_in', { p_org: this.org, p_user: user, p_pin: pin }, null)
    if (r.ok) { this.userId = user; this.emit() }
    return r
  }

  setUser(id: string | null): void { this.userId = id; this.emit() }

  async setIdle(minutes: number): Promise<void> {
    await this.local('set_idle', { p_org: this.org, p_minutes: minutes })
    await this.refresh()
  }

  // ───────── Licence ─────────
  /** Reads a code and says whether this shop, on this computer, today, may use it. Changes nothing. */
  readCode(text: string): Promise<CodeResult> {
    const code = pickCode(text)
    return checkCode(code, { keys: this.keys, device: this.licenceDevice, inUse: this.licenceInUse, now: new Date(this.now()) })
  }

  /**
   * Saves a good code: the shop's dates, parts and number of tills follow at once.
   * With `ownerPin` and nobody signed in, it also gives the owner that new PIN (the way back in for an owner who forgot theirs).
   */
  async applyCode(text: string, ownerPin?: string): Promise<CodeResult> {
    const code = pickCode(text)
    if (!this.org) throw new HriError('no_shop')
    const r = await this.readCode(code)
    if (!r.ok) return r
    // A new PIN for the owner needs a code from the seller, not the one already saved on this computer.
    if (ownerPin && this.summary?.licence?.code === normalizeCode(code)) return { ok: false, problem: 'in_use', licence: r.licence }
    let res: { state: LicenceState }
    try {
      res = await this.local<{ state: LicenceState }>('apply_licence', {
        p_org: this.org, p_code: normalizeCode(code), p_licence: r.licence, ...(ownerPin ? { p_owner_pin: ownerPin } : {}),
      }, ownerPin ? null : this.userId)
    } catch (e) {
      // The database itself refuses a code it already had (or an older one) for a new owner's PIN.
      if (e instanceof HriError && e.code === 'code_not_new') return { ok: false, problem: 'in_use', licence: r.licence }
      throw e
    }
    // A fresh code from the seller is also their word that today's date is right.
    await this.setClockMark(this.now())
    this.clockBack = false
    await this.refresh()
    await this.verifyLicence()
    await this.evaluateStopList()
    return { ok: true, licence: r.licence, state: this.summary?.shop?.state ?? res.state }
  }

  /**
   * A code the seller's server handed over (a renewal after a payment, a first code after the link). It passes
   * the same checks as a typed one: the seller's signature, this computer, not older than the code in use, its dates.
   * Then it is saved with nobody at the keyboard, which a typed code never is.
   */
  async applyCodeFromServer(text: string): Promise<CodeResult> {
    const code = pickCode(text)
    if (!this.org) throw new HriError('no_shop')
    const r = await this.readCode(code)
    if (!r.ok) return r
    if (!this.unverified && this.summary?.licence?.code === normalizeCode(code)) return { ok: true, licence: r.licence, state: this.summary?.shop?.state }
    try {
      await this.local('apply_licence_from_server', { p_org: this.org, p_code: normalizeCode(code), p_licence: r.licence }, null)
    } catch (e) {
      if (e instanceof HriError && e.code === 'code_not_new') return { ok: false, problem: 'older', licence: r.licence }
      throw e
    }
    await this.refresh()
    await this.verifyLicence()
    await this.evaluateStopList()
    return { ok: true, licence: r.licence, state: this.summary?.shop?.state }
  }

  /**
   * The code in use must still be the seller's and must be for this computer (a restored backup may come from another one).
   * The shop's dates, parts and number of tills are then set again from the licence that code carries, so values
   * changed by hand in the database do not hold; with no good code, the shop has its trial and nothing more.
   */
  async verifyLicence(): Promise<void> {
    const saved = this.summary?.licence
    let licence: Licence | null = null
    this.licenceProblem = null
    if (saved) {
      const r = await readLicence(saved.code, this.keys)
      if (r.ok) {
        licence = r.licence
        if (wrongDevice(r.licence, this.licenceDevice)) this.licenceProblem = 'device'
      }
    }
    if (this.org) {
      const res = await this.local<{ changed: boolean; unverified: boolean }>('settle_licence', { p_org: this.org, p_licence: licence }, null)
      this.unverified = res.unverified
      if (res.changed || saved) await this.refresh()
    } else this.unverified = false
    this.emit()
  }

  // ───────── The clock ─────────
  private clockMark(): number {
    return Math.max(Number(recall('hri.clock')) || 0, Date.parse(this.summary?.clock?.at ?? '') || 0)
  }

  /** The latest instant this program has seen (for the screen shown while the computer's clock is behind). */
  get clockSeen(): number { return this.clockMark() }

  private async setClockMark(at: number): Promise<void> {
    remember('hri.clock', String(at))
    if (this.org) {
      await this.put('clock', { at: new Date(at).toISOString() })
      if (this.summary) this.summary.clock = { at: new Date(at).toISOString() }
    }
  }

  /** The latest instant ever seen is remembered; a clock more than a day behind it stops all writing until it is right again. */
  async checkClock(): Promise<boolean> {
    const now = this.now(), mark = this.clockMark()
    const back = now < mark - DAY
    if (!back && (mark === 0 || now > mark + 5 * 60_000)) await this.setClockMark(now)
    if (back !== this.clockBack) { this.clockBack = back; this.emit() }
    return !back
  }

  // ───────── The seller's list of stopped licences ─────────
  /** Fetches the list (it sits next to the program's own page) and follows it. No internet or no file changes nothing. */
  async checkStopList(fetcher: typeof fetch | undefined = globalThis.fetch): Promise<'unreachable' | 'invalid' | 'stale' | 'checked'> {
    if (!this.org || !fetcher) return 'unreachable'
    let text: string
    try {
      const res = await fetcher(STATUS_FILE, { cache: 'no-store' })
      if (!res.ok) return 'unreachable'
      text = await res.text()
    } catch { return 'unreachable' }
    return this.takeStopList(text)
  }

  /** Follows a list of stopped licences, wherever it came from: the file next to the program, or the seller's server. */
  async takeStopList(text: string): Promise<'invalid' | 'stale' | 'checked'> {
    if (!this.org) return 'invalid'
    const r = await readStatusList(text, this.keys)
    if (!r.ok) return 'invalid'
    // A list older than the last one seen is a replay: it cannot bring a stopped licence back.
    if (r.list.serial < (this.summary?.stop_list?.serial ?? -1)) return 'stale'
    await this.put('stop_list', { serial: r.list.serial, text: text.trim(), checked_at: new Date(this.now()).toISOString() })
    await this.refresh()
    await this.evaluateStopList(r.list)
    return 'checked'
  }

  private async evaluateStopList(list?: StatusList): Promise<void> {
    if (!this.org) return
    if (!list) {
      const saved = this.summary?.stop_list
      if (!saved) return
      const r = await readStatusList(saved.text, this.keys)
      if (!r.ok) return
      list = r.list
    }
    const hit = stoppedBy(list, this.summary?.shop?.licence_id ?? null)
    const res = await this.local<{ changed: boolean }>('set_stopped', { p_org: this.org, p_stopped: !!hit, p_serial: list.serial, p_reason: hit?.reason ?? null })
    if (res.changed) await this.refresh()
  }

  // ───────── Backups ─────────
  /** The pictures of the products this shop still has, as one pack; null when there are none. */
  private async picturePack(): Promise<{ n: number; pack: Uint8Array<ArrayBuffer> } | null> {
    await this.pictures.ready()
    if (!this.org || !this.pictures.count) return null
    const have = new Set((await this.db.query<{ id: string }>('select id::text as id from hri.products where org_id = $1', [this.org])).rows.map((r) => r.id))
    const all = await this.pictures.all((id) => have.has(id))
    return all.length ? { n: all.length, pack: packPictures(all) } : null
  }

  /**
   * The whole shop as one file's text. With a passphrase the data is sealed and only the label stays readable.
   * The file carries the products' pictures too, unless `pictures: false` (the light copy sent to the seller's server).
   * `at` and `archive` let two files be made from one reading of the database.
   */
  async makeBackup(passphrase?: string, o: { pictures?: boolean; at?: Date; archive?: Uint8Array<ArrayBuffer> } = {}): Promise<{ name: string; text: string; label: BackupLabel }> {
    if (!this.org) throw new HriError('no_shop')
    await this.refresh()
    const s = this.summary!, shop = s.shop!
    const at = o.at ?? new Date()
    const pics = o.pictures === false ? null : await this.picturePack()
    const text = await packBackup({
      made_at: at.toISOString(), app_version: APP_VERSION,
      shop: { org_id: shop.id, name: shop.name, city: shop.city },
      device: this.device, licence_id: shop.licence_id, migrations: s.migrations,
      counts: pics ? { ...s.counts, pictures: pics.n } : s.counts,
    }, o.archive ?? await dump(this.db), passphrase || undefined, pics?.pack)
    return { name: backupFileName(shop.name, at), text, label: readBackupLabel(text) }
  }

  /** Writes down that a backup file was handed over, so the "no recent backup" bar goes away. */
  async backupDone(at: string, kind: 'manual' | 'auto' | 'restored' = 'manual'): Promise<void> {
    await this.put('last_backup', { at, kind })
    await this.refresh()
  }

  /** May the signed-in person make or restore backups? (The owner; a refusal otherwise.) */
  async mayManage(): Promise<void> {
    if (this.org && this.userId) await this.local('guard', { p_org: this.org, p_permission: 'org.manage' })
  }

  private async reopen(archive: Uint8Array<ArrayBuffer> | null): Promise<void> {
    await wipeStorage(this.where.dataDir)
    const engine = await openEngine({ dataDir: this.where.dataDir, files: this.where.files, ...(archive ? { loadDataDir: new Blob([archive]) } : {}) })
    this.db = engine.db
  }

  /**
   * Replaces everything on this computer by the content of a backup file.
   * The data in place is kept aside first and put back if the file turns out unusable.
   * A file from another shop is refused while this shop has data, unless `replaceOtherShop` says the person confirmed it.
   */
  async restore(text: string, o: { passphrase?: string; replaceOtherShop?: boolean } = {}): Promise<BackupLabel> {
    const { label, archive, pictures, picturesLost } = await unpackBackup(text, o.passphrase)
    await this.mayManage()
    this.restoredPictures = null                                    // what an earlier restore said no longer holds
    if (this.org && label.shop.org_id !== this.org && this.hasData && !o.replaceOtherShop) {
      throw new HriError('other_shop', { name: label.shop.name })
    }
    // The pictures the file brings, checked before anything is touched. Pictures that cannot be read never stop
    // the data from coming back: the restore goes on without them and says so.
    let incoming: Pictures | null = null, unreadable = picturesLost
    if (pictures) { try { incoming = unpackPictures(pictures) } catch { unreadable = true } }
    const otherShop = !!this.org && label.shop.org_id !== this.org
    const before = await dump(this.db)
    // The pictures in place are kept aside with the data whenever the restore is about to replace them.
    const oldPictures = incoming || otherShop ? await this.picturePack().catch(() => null) : null
    // The keys this installation trusts stay its own: a backup file never brings keys in.
    const keep = [...this.pinned]
    await this.vault.set('safety:restore', { at: new Date().toISOString(), shop: this.summary?.shop?.name ?? null, archive: before, ...(oldPictures ? { pictures: oldPictures } : {}) })
    await closeDb(this.db)
    let problem: string | null = null
    try {
      await this.reopen(archive)
      const shop = (await this.db.query<{ r: { id: string } | null }>('select hri_local.shop() as r')).rows[0]?.r
      if (!shop) problem = 'backup_unusable'
      else if (keep.length) await this.put('licence_keys', keep)
      else await this.db.query(`select hri_local.forget('licence_keys')`)
    } catch (e) {
      problem = e instanceof EngineError && e.problem === 'newer_data' ? 'backup_newer' : 'backup_unusable'
      if (e instanceof EngineError) await closeDb(e.db).catch(() => { /* already gone */ })
    }
    if (problem) {
      await closeDb(this.db).catch(() => { /* already gone */ })
      await this.reopen(before)
      await this.adopt()
      throw new HriError(problem)
    }
    this.userId = null
    await this.adopt()
    // The file's pictures take the place of those here; a file without pictures leaves them alone, unless it is
    // another shop's, whose products these pictures do not belong to.
    try {
      if (incoming) await this.pictures.replaceAll(incoming)
      else if (otherShop) await this.pictures.replaceAll([])
      this.restoredPictures = incoming ? { state: 'back', n: incoming.length } : unreadable ? { state: 'unreadable' } : { state: 'kept' }
    } catch { this.restoredPictures = { state: 'unreadable' } }
    await this.db.query(`select hri.audit($1, 'backup.restored', 'organization', $1, $2)`, [this.org, JSON.stringify({ made_at: label.made_at, device: label.device })])
    await this.flush()
    await this.backupDone(label.made_at, 'restored')
    return label
  }

  /** The copy kept aside before the last upgrade or restore, as a backup file's text (for the "get my data out" button). */
  async safetyCopy(kind: 'upgrade' | 'restore'): Promise<{ name: string; text: string } | null> {
    const kept = await this.vault.get<{ at: string; shop: string | null; archive: Uint8Array<ArrayBuffer>; pictures?: { n: number; pack: Uint8Array<ArrayBuffer> } }>(`safety:${kind}`)
    if (!kept) return null
    const text = await packBackup({
      made_at: kept.at, app_version: APP_VERSION, shop: { org_id: this.org ?? '', name: kept.shop ?? 'magasin', city: null },
      device: this.device, licence_id: null, migrations: [], counts: kept.pictures ? { pictures: kept.pictures.n } : {},
    }, kept.archive, undefined, kept.pictures?.pack)
    return { name: backupFileName(`${kept.shop ?? 'magasin'}-avant`, new Date(kept.at)), text }
  }

  // The automatic copies: into the folder the owner chose, and to the seller's server when the settings name one.
  async backupFolder(): Promise<FolderHandle | null> { return (await this.vault.get<FolderHandle>('backup:folder')) ?? null }
  async setBackupFolder(folder: FolderHandle | null): Promise<void> {
    if (folder) await this.vault.set('backup:folder', folder); else await this.vault.del('backup:folder')
    this.emit()
  }
  async backupPassphrase(): Promise<string | null> { return (await this.vault.get<string>('backup:passphrase')) ?? null }
  async setBackupPassphrase(passphrase: string | null): Promise<void> {
    if (passphrase) await this.vault.set('backup:passphrase', passphrase); else await this.vault.del('backup:passphrase')
    this.emit()
  }

  /** Is an automatic copy owed? (The part is on, somewhere to put it is set, and the last one is more than a day old.) */
  async autoBackupDue(): Promise<boolean> {
    if (!this.org || !this.summary?.shop?.backup_part) return false
    if (!(await this.backupFolder()) && !this.config.backupUrl && !(await this.link?.backupDoor())) return false
    const last = Date.parse(this.summary.auto_backup?.at ?? '') || 0
    return this.now() - last > DAY
  }

  async autoBackup(reason: AutoStatus['reason'], fetcher: typeof fetch | undefined = globalThis.fetch): Promise<AutoStatus | null> {
    if (!this.org) return null
    await this.refresh()
    if (!this.summary?.shop?.backup_part) return null
    const folder = await this.backupFolder()
    // The seller's server when this computer is linked to it and the contract includes his keeping; else the address the settings give.
    const door = (await this.link?.backupDoor()) ?? (this.config.backupUrl ? { url: this.config.backupUrl, headers: {} as Record<string, string> } : null)
    const url = door?.url
    if (!folder && !url) return null
    const passphrase = await this.backupPassphrase()
    // One reading of the database for both copies: the folder's file carries the products' pictures; the file
    // sent to the server is the data alone, so that it stays light on the line and on the seller's disk.
    const at = new Date(), archive = await dump(this.db)
    const b = await this.makeBackup(passphrase ?? undefined, { at, archive, pictures: !!folder })
    const status: AutoStatus = { at: b.label.made_at, reason, name: b.name, folder: 'none', server: 'off' }

    if (folder) {
      try {
        if ((await folderPermission(folder)) !== 'granted') status.folder = 'permission'
        else {
          await writeToFolder(folder, b.name, b.text)
          await pruneFolder(folder, KEEP_BACKUPS)
          status.folder = 'saved'
        }
      } catch { status.folder = 'failed' }
    }
    if (url) {
      // Only a sealed file ever leaves the shop.
      if (!passphrase) status.server = 'needs_passphrase'
      else {
        try {
          const id = this.summary.shop.licence_id ?? this.org
          const to = new URL(url)
          to.pathname = `${to.pathname.replace(/\/+$/, '')}/${encodeURIComponent(id)}/${encodeURIComponent(b.name)}`
          const lean = b.label.counts.pictures ? await this.makeBackup(passphrase, { at, archive, pictures: false }) : b
          const res = await fetcher!(to.toString(), { method: 'PUT', body: lean.text, headers: { 'content-type': 'application/octet-stream', 'x-hri-licence': id, 'x-hri-device': this.device, ...door!.headers } })
          status.server = res.ok ? 'sent' : 'failed'
        } catch { status.server = 'failed' }
      }
    }
    await this.put('auto_backup', status)
    if (status.folder === 'saved' || status.server === 'sent') await this.backupDone(status.at, 'auto')
    else await this.refresh()
    return status
  }

  // ───────── Looking after itself while the page stays open ─────────
  /**
   * Every few minutes: the clock; once a day, when there is internet, the list of stopped licences; a visit to the
   * seller's server when the settings name one; an automatic backup when one is owed.
   */
  startTimers(everyMs = 5 * 60_000): void {
    if (this.timer) return
    const tick = async () => {
      if (this.db.closed) return
      await this.checkClock()
      const checked = Date.parse(this.summary?.stop_list?.checked_at ?? '') || 0
      const online = (globalThis.navigator as { onLine?: boolean } | undefined)?.onLine !== false
      if (online && this.now() - Math.max(checked, this.lastListTry) > DAY) { this.lastListTry = this.now(); await this.checkStopList() }
      // A paired device has no link of its own and keeps no backups: the main till's computer does both.
      if (this.device_) return
      if (online && this.link) await this.link.visit()
      if (await this.autoBackupDue()) await this.autoBackup('daily')
    }
    this.device_?.start()
    this.mesh.start()
    this.timer = setInterval(() => { void tick().catch(() => { /* tried again at the next turn */ }) }, everyMs)
    void tick().catch(() => { /* tried again at the next turn */ })
    // The page hidden (another window, the screen locked) or closed: whatever is still in memory goes to storage now.
    this.unlisten = onPageLeaving(() => { void this.flush().catch(() => { /* nothing more can be done while the page goes */ }) })
  }
  private unlisten: (() => void) | null = null
  private lastListTry = 0

  async close(): Promise<void> {
    this.mesh.stop()
    this.device_?.stop()
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.unlisten?.()
    this.unlisten = null
    await closeDb(this.db)
  }
}

async function deviceCode(vault: Vault): Promise<string> {
  const code = recall('hri.device') ?? (await vault.get<string>('device')) ?? newDeviceCode()
  remember('hri.device', code)
  await vault.set('device', code)
  return code
}

/** Opens (or creates) the database of this computer and brings it to this program's version. */
export async function openLocalShop(config: Config, o: OpenOptions = {}): Promise<LocalShop> {
  const dataDir = 'dataDir' in o ? o.dataDir : config.storage === 'memory' ? undefined : `idb://${DB_NAME}`
  const vault = o.vault ?? (dataDir?.startsWith('idb://') ? openVault() : memoryVault())
  const engine = await openEngine({
    dataDir, files: o.files, onStep: o.onStep,
    beforeUpgrade: async (db) => {
      const shop = (await db.query<{ name: string }>('select name from hri.organizations order by created_at limit 1').catch(() => ({ rows: [] as Array<{ name: string }> }))).rows[0]
      await vault.set('safety:upgrade', { at: new Date().toISOString(), shop: shop?.name ?? null, archive: await dump(db) })
    },
  })
  const pictures = o.pictures ?? (dataDir?.startsWith('idb://') ? openPictureStore() : memoryPictureStore())
  const shop = new LocalShop(engine.db, config, vault, { dataDir, files: o.files, pictures })
  shop.device = await deviceCode(vault)
  const self = await readSelf(shop)
  if (self) shop.becomeDevice(self)
  await shop.adopt()
  return shop
}

/** When the database could not be upgraded: its content, untouched, as a backup file the person can keep. */
export async function rescueBackup(db: PGlite): Promise<{ name: string; text: string }> {
  const shop = (await db.query<{ id: string; name: string; city: string | null }>('select id, name, city from hri.organizations order by created_at limit 1').catch(() => ({ rows: [] as Array<{ id: string; name: string; city: string | null }> }))).rows[0]
  const had = (await db.query<{ name: string }>('select name from hri_local.migrations where not repeatable order by name').catch(() => ({ rows: [] as Array<{ name: string }> }))).rows.map((r) => r.name)
  const at = new Date()
  const text = await packBackup({
    made_at: at.toISOString(), app_version: APP_VERSION, shop: { org_id: shop?.id ?? '', name: shop?.name ?? 'magasin', city: shop?.city ?? null },
    device: recall('hri.device'), licence_id: null, migrations: had, counts: {},
  }, await dump(db))
  return { name: backupFileName(shop?.name ?? 'magasin', at), text }
}
