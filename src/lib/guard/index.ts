// The program's own safety checks while it runs on the shop's computer (see docs/hardening.md).
//
// Several locks, each independent of the others, so that getting round one is not enough:
//   1. the database refuses writes the licence does not allow (hri.require → hri.licence_state);
//   2. at every start the licence values are set again from the verified code (hri_local.settle_licence);
//   3. self-healing: the functions that hold 1 and 2 are compared with the shipped SQL at every start, and
//      every few minutes by fingerprint, and put back when they differ (a journal line says so);
//   4. a second reading of the licence code (./second.ts), with its own code and no WebCrypto, whose verdict
//      the selling path asks for: a sale is refused when the shop's licence values claim more than the code
//      gives, even if the first reader or the database was changed to accept it;
//   5. a periodic re-check: every few minutes and at each opening of a till day, the stored code is read
//      again, verified by both readers, and the shop's values set again.
// Honest shops see none of this: the checks run in the background and the sale only reads a cached answer.
import { HriError } from '../api'
import { asRefusal } from '../pgrpc'
import { builtInKeys, cleanKeys } from '../config'
import type { LocalShop } from '../local/shop'
import { fingerprints, heal, shippedDefinitions, type Shipped } from './heal'
import { overByDates, sameDevice, secondRead, type SecondLicence } from './second'

export type VerdictReason = 'pending' | 'ok' | 'trial' | 'forged' | 'mismatch' | 'device' | 'ended'

export interface Verdict {
  /** May the shop sell? */
  ok: boolean
  reason: VerdictReason
  /** When it was decided (ms). */
  at: number
  /** The licence the second reading found, or null. */
  licenceId: string | null
}

const PENDING: Verdict = { ok: true, reason: 'pending', at: 0, licenceId: null }
let current: Verdict = PENDING

/** The last verdict of the second reading. Costs nothing: the selling path may ask it at every sale. */
export function guardVerdict(): Verdict {
  return current
}

export interface GuardOptions {
  /** How often the checks run while the page stays open (default 5 minutes). */
  everyMs?: number
}

export interface Guards {
  stop(): void
  /** Runs every check now (the timer and the opening of a till day call it). */
  recheck(why?: 'start' | 'timer' | 'day' | 'code'): Promise<Verdict>
  /** The functions repaired at start. */
  repaired: string[]
}

/** The calls that sell, and the call that opens a till day. */
const SELLING = new Set(['create_sale'])
const DAY_OPEN = new Set(['open_cash_session'])

interface OrgValues { licence_kind: string; licence_id: string | null; max_registers: number; status: string }

/** The keys the second reading trusts: those built into the page, else those pinned in this shop, else the settings'. */
async function trustedKeys(shop: LocalShop): Promise<string[]> {
  const built = builtInKeys()
  if (built.length) return built
  const row = (await shop.db.query<{ value: unknown }>(`select value from hri_local.meta where key = 'licence_keys'`)).rows[0]
  const pinned = cleanKeys(row?.value)
  return pinned.length ? pinned : cleanKeys(shop.config.licencePublicKeys)
}

/** What the shop's own values must be, given what the second reading found. */
function judge(org: OrgValues | null, code: string | null, read: SecondLicence | null, device: string, now: number): VerdictReason {
  if (!org) return 'ok'
  if (!read) {
    if (org.licence_kind === 'trial' && org.licence_id === null) return 'trial'
    return code ? 'forged' : 'mismatch'
  }
  if (org.licence_kind !== read.kind || org.licence_id !== read.id || org.max_registers !== read.tills) return 'mismatch'
  if (read.device && !sameDevice(read.device, device)) return 'device'
  if (overByDates(read, now)) return 'ended'
  return 'ok'
}

/**
 * The second reading alone, on what the database holds now: reads the stored code with ./second.ts and
 * compares it with the shop's licence values. Settles nothing and repairs nothing.
 */
export async function secondVerdict(shop: LocalShop): Promise<Verdict & { code: string | null }> {
  if (shop.db.closed || !shop.org) return { ...PENDING, at: Date.now(), code: null }
  const saved = (await shop.db.query<{ value: { code?: string } | null }>(`select value from hri_local.meta where key = 'licence'`)).rows[0]?.value ?? null
  const code = typeof saved?.code === 'string' ? saved.code : null
  const read = code ? secondRead(code, await trustedKeys(shop)) : null
  const good = read && read.good ? read.licence : null
  const org = (await shop.db.query<OrgValues>(
    'select licence_kind, licence_id, max_registers, status from hri.organizations where id = $1', [shop.org])).rows[0] ?? null
  const reason = judge(org, code, good, shop.licenceDevice, shop.now())
  return { ok: reason === 'ok' || reason === 'trial', reason, at: Date.now(), licenceId: good?.id ?? null, code }
}

/**
 * Starts the checks on the installed program. Call once, right after the shop is opened (before the first sale).
 * Returns when the start checks are done; the periodic ones keep running until stop().
 */
export async function startGuards(shop: LocalShop, o: GuardOptions = {}): Promise<Guards> {
  const shipped: Map<string, Shipped> = shippedDefinitions()
  const names = [...shipped.keys()]
  let print = ''
  let lastCode: string | null | undefined
  let lastBad: VerdictReason | null = null
  let running: Promise<Verdict> | null = null
  let stopped = false

  const note = async (event: 'repaired' | 'mismatch' | 'refused', data: Record<string, unknown>) => {
    if (!shop.org) return
    await shop.db.query('select hri.guard_event($1, $2, $3)', [shop.org, event, JSON.stringify(data)]).catch(() => { /* the journal is best effort here */ })
  }

  const repairIfNeeded = async (): Promise<string[]> => {
    const r = await heal(shop.db, shipped)
    print = r.print
    if (r.repaired.length) await note('repaired', { functions: r.repaired })
    return r.repaired
  }

  const run = async (why: 'start' | 'timer' | 'day' | 'code'): Promise<Verdict> => {
    if (shop.db.closed || !shop.org) { current = { ...PENDING, at: Date.now() }; return current }
    // 3. The functions as shipped (a cheap fingerprint between starts).
    if (why !== 'start' && (await fingerprints(shop.db, names)) !== print) {
      const fixed = await repairIfNeeded()
      if (fixed.length) await shop.verifyLicence()
    }
    // 5 and 2. The stored code read again, checked by the first reader, the shop's values set again.
    await shop.refresh()
    await shop.verifyLicence()
    // 4. The second reading.
    const v = await secondVerdict(shop)
    if (!v.ok && v.reason !== lastBad) {
      const org = (await shop.db.query<OrgValues>('select licence_kind, licence_id from hri.organizations where id = $1', [shop.org])).rows[0]
      await note('mismatch', { reason: v.reason, licence: org?.licence_id ?? null, kind: org?.licence_kind ?? null })
    }
    lastBad = v.ok ? null : v.reason
    lastCode = v.code
    current = { ok: v.ok, reason: v.reason, at: v.at, licenceId: v.licenceId }
    return current
  }

  const recheck = (why: 'start' | 'timer' | 'day' | 'code' = 'timer'): Promise<Verdict> => {
    if (running) return running
    running = run(why).finally(() => { running = null })
    return running
  }

  // At start: put the functions back as shipped, then set the licence values again with the repaired functions.
  const repaired = await repairIfNeeded()
  if (repaired.length) await shop.verifyLicence()
  await recheck('start')

  // The selling path asks the cached verdict; the opening of a till day runs every check first.
  const original = shop.rpc
  const guarded = async function <T>(this: LocalShop, fn: string, args: Record<string, unknown> = {}): Promise<T> {
    if (DAY_OPEN.has(fn)) await recheck('day').catch(() => { /* the till still opens; the timer tries again */ })
    if (SELLING.has(fn) && !current.ok) {
      await note('refused', { reason: current.reason })
      // The refusal comes from the database, like every other refusal.
      try { await shop.db.query('select hri.guard_refusal($1)', [current.reason]) } catch (e) { throw asRefusal(e) ?? new HriError('guard_refused') }
      throw new HriError('guard_refused', { reason: current.reason })
    }
    return original.call(this, fn, args) as Promise<T>
  }
  shop.rpc = guarded as LocalShop['rpc']

  // A new code (applied from the settings) is read again at once.
  const unsubscribe = shop.subscribe(() => {
    const code = shop.summary?.licence?.code ?? null
    if (!stopped && lastCode !== undefined && code !== lastCode) void recheck('code').catch(() => { /* tried again by the timer */ })
  })
  const timer = setInterval(() => { void recheck('timer').catch(() => { /* tried again at the next turn */ }) }, o.everyMs ?? 5 * 60_000)

  return {
    repaired,
    recheck,
    stop() {
      stopped = true
      clearInterval(timer)
      unsubscribe()
      if (shop.rpc === (guarded as LocalShop['rpc'])) shop.rpc = original
      current = PENDING
    },
  }
}
