// The shop's link with the seller's server, when the settings file names one ("server").
//
// The shop works without it: every sale, every screen and the licence itself live on this computer. The link
// only saves the owner and the seller some errands, each visit a few hundred bytes:
//   - a renewed licence code arrives by itself after a payment, and is checked here like a typed one;
//   - the list of stopped licences arrives without waiting for the daily look;
//   - a payment the seller asks for (or the owner starts) can be made online, when the seller offers that;
//   - when the seller's contract says so and the settings screen shows it: the day's totals for the seller's
//     follow-up (totals only, never a customer's, a product's or a person's name), the reports for the owner's
//     own e-mail address or WhatsApp number, and the sealed backups.
//
// This computer proves who it is with a secret it made itself: 64 random characters kept in the program's own
// store on this computer, outside the database, so no backup file carries it. The seller's server only ever
// holds its fingerprint. A computer the seller registered is linked at its first visit; any other waits for
// his word. Nothing the server answers is trusted on its word: a licence code and a list of stopped licences
// must carry the seller's signature, exactly as when they come from a file.
import { HriError } from '../api'
import type { Lang } from '../types'
import { periodTitle, reportBrief, reportText, type Figures } from '../../screens/reports/text'
import type { LocalShop } from './shop'

export type LinkState = 'new' | 'no_ref' | 'waiting' | 'linked' | 'refused'
export type LinkProblem = 'unreachable' | 'answer' | null

export interface PayAsk {
  id: string; amount: number; currency: string; periods: number
  from: string | null; until: string | null
  /** The payment page, when the seller takes payments online; null means "pay the seller as usual". */
  url: string | null
}

export interface Contract { kind: string; paid_until: string | null; state: string; price: number; currency: string; can_pay: boolean }

export interface LinkFacts {
  server: string
  state: LinkState
  /** The shop's name in the seller's books. */
  shop_name: string | null
  /** What the seller's contract includes for this shop, as the last visit told. */
  watch: boolean; reports: boolean; backup: boolean
  /** The seller's server sends this shop's reports by WhatsApp itself: the ones waiting for WhatsApp are handed to it too. */
  reports_wa: boolean
  contract: Contract | null
  pay: PayAsk | null
  last_ok: string | null
  last_try: string | null
  problem: LinkProblem
}

const blank = (server: string): LinkFacts => ({
  server, state: 'new', shop_name: null, watch: false, reports: false, reports_wa: false, backup: false, contract: null, pay: null,
  last_ok: null, last_try: null, problem: null,
})

const SECRET_KEY = 'server:link'
const HEX64 = /^[0-9a-f]{64}$/
const HOUR = 3_600_000
const str = (v: unknown, max = 200): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const day = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null)
const amountOf = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : 0 }

function newSecret(): string {
  const b = globalThis.crypto.getRandomValues(new Uint8Array(32))
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
}

interface ReportLine {
  /** The line waiting in the shop, or null for a report the owner has no line for (channel "server"). */
  outbox_id: string | null; report_id?: string; channel?: 'email' | 'whatsapp' | 'server'
  to: string | null; tries: number; kind: 'day' | 'week' | 'month' | 'year'
  period_start: string; period_end: string; figures: Figures
}

export class ServerLink {
  facts: LinkFacts
  /** A test may replace it. */
  fetcher: typeof fetch | undefined = globalThis.fetch?.bind(globalThis)
  private running: Promise<LinkFacts> | null = null
  /** When each waiting report was last handed to the server, so one the server cannot mail is not sent at every visit. */
  private handed = new Map<string, number>()

  constructor(private readonly shop: LocalShop, readonly server: string, private readonly appVersion: string) {
    this.facts = blank(server)
  }

  /** Reads what the last visits told (after a start, and after a restore). Facts about another server are dropped. */
  async load(): Promise<void> {
    const saved = this.shop.org ? await this.shop.local<Partial<LinkFacts> | null>('link', {}, null).catch(() => null) : null
    this.facts = saved && saved.server === this.server ? { ...blank(this.server), ...saved, server: this.server } : blank(this.server)
    // A link is only as good as the secret behind it: a database restored on another computer starts over.
    if (this.facts.state === 'linked' && !(await this.kept())) this.facts = { ...this.facts, state: 'new', pay: null }
  }

  get linked(): boolean { return this.facts.state === 'linked' }

  private async kept(): Promise<string | null> {
    const k = await this.shop.vault.get<{ server?: string; secret?: string }>(SECRET_KEY)
    return k && k.server === this.server && typeof k.secret === 'string' && HEX64.test(k.secret) ? k.secret : null
  }

  /** The secret for this server; a new one when there is none (or when the settings name another server). */
  private async secret(fresh = false): Promise<string> {
    const k = fresh ? null : await this.kept()
    if (k) return k
    const secret = newSecret()
    await this.shop.vault.set(SECRET_KEY, { server: this.server, secret })
    return secret
  }

  private async keep(f: LinkFacts): Promise<LinkFacts> {
    this.facts = f
    if (this.shop.org && !this.shop.db.closed) await this.shop.local('link_keep', { p_link: f }, null).catch(() => { /* kept in memory for this session */ })
    this.shop.touch()
    return f
  }

  private async send(path: string, init: { method: 'POST' | 'PUT'; body: string; headers: Record<string, string> }): Promise<{ status: number; json: any }> {
    if (!this.fetcher) throw new Error('no network')
    const stop = typeof AbortController !== 'undefined' ? new AbortController() : null
    const timer = stop ? setTimeout(() => stop.abort(), 20_000) : null
    try {
      const res = await this.fetcher(`${this.server}/shop/v1/${path}`, { ...init, cache: 'no-store', credentials: 'omit', redirect: 'error', ...(stop ? { signal: stop.signal } : {}) })
      let json: any = null
      try { json = await res.json() } catch { /* an answer that is not JSON counts as a bad answer below */ }
      return { status: res.status, json }
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  private post(path: string, body: unknown, secret: string): Promise<{ status: number; json: any }> {
    return this.send(path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` } })
  }

  /** One visit: links this computer when it is not linked yet, then exchanges what there is to exchange. Never throws. */
  visit(): Promise<LinkFacts> {
    this.running ??= this.round().catch(() => this.facts).finally(() => { this.running = null })
    return this.running
  }

  private async round(): Promise<LinkFacts> {
    const shop = this.shop
    if (!shop.org || !this.fetcher || shop.db.closed) return this.facts
    let f: LinkFacts = { ...this.facts, last_try: new Date(shop.now()).toISOString() }
    try {
      const secret = await this.secret()
      if (f.state !== 'linked') {
        // A computer the seller turned away asks again only when the owner says so (askAgain).
        if (f.state === 'refused') return await this.keep(f)
        f = await this.hello(f, secret)
        if (f.state !== 'linked') return await this.keep(f)
      }
      f = await this.checkin(f, secret, f.watch)
      // The seller follows this shop and this visit carried no totals yet: they go now, not in five minutes.
      if (f.state === 'linked' && f.watch && !this.sentFigures) f = await this.checkin(f, secret, true)
      if (f.state === 'linked' && f.problem === null && f.reports) await this.sendReports(secret, f.reports_wa).catch(() => { /* tried again at the next visit */ })
    } catch {
      f = { ...f, problem: 'unreachable' }
    }
    return await this.keep(f)
  }

  private async hello(f: LinkFacts, secret: string): Promise<LinkFacts> {
    const ref = this.shop.setup.client_ref
    if (!ref) return { ...f, state: 'no_ref', problem: null }
    const r = await this.post('hello', { ref, device: this.shop.device, app_version: this.appVersion }, secret)
    const state = r.json?.state
    if (r.status !== 200 || (state !== 'linked' && state !== 'waiting' && state !== 'refused')) return { ...f, state: f.state === 'no_ref' ? 'new' : f.state, problem: 'answer' }
    return { ...f, state, problem: null, shop_name: str(r.json.shop_name) ?? f.shop_name }
  }

  private sentFigures = false

  private async checkin(f: LinkFacts, secret: string, withFigures: boolean): Promise<LinkFacts> {
    const shop = this.shop
    const fig = withFigures ? await shop.local<{ day: string; figures: Record<string, unknown> } | null>('figures', { p_org: shop.org }, null).catch(() => null) : null
    const r = await this.post('checkin', {
      device: shop.device, app_version: this.appVersion, org_id: shop.org,
      licence: shop.licenceInUse ? { id: shop.licenceInUse.id } : null,
      list_serial: shop.summary?.stop_list?.serial ?? 0,
      day: fig?.day ?? null, figures: fig?.figures ?? null,
    }, secret)
    if (r.status === 401) {
      // The seller no longer knows this secret: the link is gone. One greeting tells whether he cut it or only lost it.
      this.sentFigures = false
      return await this.hello({ ...f, state: 'new', pay: null, watch: false, reports: false, reports_wa: false, backup: false }, secret)
    }
    const a = r.json
    if (r.status !== 200 || !a || typeof a !== 'object') return { ...f, problem: 'answer' }
    this.sentFigures = !!fig
    const c = a.contract && typeof a.contract === 'object' ? a.contract : null
    const p = a.pay && typeof a.pay === 'object' && str(a.pay.id, 60) ? a.pay : null
    const next: LinkFacts = {
      ...f, state: 'linked', problem: null, last_ok: f.last_try,
      shop_name: str(a.shop_name) ?? f.shop_name,
      watch: a.watch === true, reports: a.reports === true, reports_wa: a.reports_wa === true, backup: a.backup === true,
      contract: c ? { kind: str(c.kind, 20) ?? '', paid_until: day(c.paid_until), state: str(c.state, 20) ?? '', price: amountOf(c.price), currency: str(c.currency, 8) ?? 'MAD', can_pay: c.can_pay === true } : null,
      pay: p ? { id: str(p.id, 60)!, amount: amountOf(p.amount), currency: str(p.currency, 8) ?? 'MAD', periods: Math.max(1, Math.trunc(amountOf(p.periods)) || 1), from: day(p.from), until: day(p.until), url: this.payUrl(p.url) } : null,
    }
    if (!next.watch) this.sentFigures = false
    // Both carry the seller's signature or they change nothing here.
    if (typeof a.licence?.code === 'string') await shop.applyCodeFromServer(a.licence.code).catch(() => { /* the code in use stays */ })
    if (typeof a.stop_list === 'string') await shop.takeStopList(a.stop_list).catch(() => { /* the list in use stays */ })
    return next
  }

  /** A payment page is opened only on https, or on the seller's server itself. */
  private payUrl(v: unknown): string | null {
    try {
      const u = new URL(String(v ?? ''))
      return u.protocol === 'https:' || u.origin === new URL(this.server).origin ? u.toString() : null
    } catch { return null }
  }

  /**
   * Hands the waiting reports to the seller's server: the ones for the owner's e-mail address, which it mails, and,
   * when it sends WhatsApp messages itself (`wa`), the ones for WhatsApp. The server says what became of each.
   */
  private async sendReports(secret: string, wa: boolean): Promise<void> {
    const shop = this.shop
    if (shop.hold) return
    const r = await shop.local<{ shop?: string; lang?: Lang; lines: ReportLine[] }>('reports_to_mail', { p_org: shop.org, p_wa: wa }, null)
    const lang: Lang = r.lang === 'ar' || r.lang === 'en' ? r.lang : 'fr'
    for (const line of r.lines ?? []) {
      const channel = line.channel ?? 'email'
      const key = line.outbox_id ?? `report:${line.report_id}`
      if (shop.now() - (this.handed.get(key) ?? 0) < 6 * HOUR) continue
      const a = await this.post('report', {
        device: shop.device, kind: line.kind, period: line.period_start,
        title: periodTitle(lang, line.kind, line.period_start, line.period_end),
        body: reportText(line.figures, { lang, shop: r.shop ?? '', kind: line.kind }).slice(0, 20_000),
        brief: reportBrief(line.figures, lang),
        channel, to: line.to ?? '',
      }, secret)
      if (a.status !== 200 || !a.json) return
      this.handed.set(key, shop.now())
      const mark = (ok: boolean) => shop.local('report_mailed', { p_org: shop.org, p_outbox: line.outbox_id, p_ok: ok, ...(ok ? {} : { p_error: 'server' }) }, null)
      if (channel === 'email') {
        if (a.json.mailed === true || a.json.already === true) await mark(true)
        else if (a.json.mail === true) await mark(false)
        // Otherwise the server keeps the report but does not mail for this shop: the line stays for the screen's own button.
      } else if (channel === 'whatsapp') {
        if (a.json.wa_sent === true || a.json.wa_already === true) await mark(true)
        else if (a.json.wa === true) await mark(false)
        // Otherwise the seller does not send WhatsApp for this shop (or not yet): the owner still sends it in one tap.
      } else if (line.report_id && (a.json.wa_sent === true || a.json.wa_already === true)) {
        await shop.local('report_handed', { p_org: shop.org, p_report: line.report_id }, null)
      }
    }
  }

  /** The secret this computer proves itself with, once linked (for the mailbox of the shop's other tills, tills.ts). */
  async bearer(): Promise<string | null> {
    return this.linked ? await this.kept() : null
  }

  /** Where a sealed backup goes, when this computer is linked and the contract includes the seller's keeping. */
  async backupDoor(): Promise<{ url: string; headers: Record<string, string> } | null> {
    if (!this.linked || !this.facts.backup) return null
    return { url: `${this.server}/shop/v1/backups`, headers: { authorization: `Bearer ${await this.secret()}` } }
  }

  /** The owner starts a payment for the next period(s): the request, with its payment page when the seller has one. */
  async askToPay(periods = 1): Promise<PayAsk> {
    await this.shop.mayManage()
    if (!this.linked) throw new HriError('link_not_ready')
    let r: { status: number; json: any }
    try {
      r = await this.post('pay', { device: this.shop.device, periods }, await this.secret())
    } catch { throw new HriError('link_unreachable') }
    if (r.status !== 200 || !r.json?.id) throw new HriError(r.status === 401 ? 'link_not_ready' : 'link_pay_refused')
    const p = r.json
    const pay: PayAsk = { id: String(p.id), amount: amountOf(p.amount), currency: str(p.currency, 8) ?? 'MAD', periods: Math.max(1, Math.trunc(amountOf(p.periods)) || 1), from: day(p.from), until: day(p.until), url: this.payUrl(p.url) }
    await this.keep({ ...this.facts, pay })
    return pay
  }

  /** The owner asks the seller again after the link was cut: a new secret, and a request that waits for the seller's word. */
  async askAgain(): Promise<LinkFacts> {
    await this.shop.mayManage()
    await this.running?.catch(() => null)
    await this.secret(true)
    this.sentFigures = false
    await this.keep({ ...blank(this.server), shop_name: this.facts.shop_name })
    return this.visit()
  }

  /** The owner types the reference the seller gave; the next visit uses it. */
  async setRef(ref: string): Promise<LinkFacts> {
    await this.shop.local('set_client_ref', { p_org: this.shop.org, p_ref: ref })
    await this.shop.refresh()
    await this.running?.catch(() => null)
    if (this.facts.state === 'no_ref') await this.keep({ ...this.facts, state: 'new' })
    return this.visit()
  }
}
