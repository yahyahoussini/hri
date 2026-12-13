// The online server, as one function from a request to an answer (so tests run it without a network).
//
//   everything but /shop and /pay   the back office: its pages and its API, for the seller's own addresses only
//   /shop/v1/*                      what the shop programs call, each with the secret of its linked computer
//   /pay/*                          the payment company's calls, the page a client lands on after paying
//
// The back office's screens name database functions (bo_*) exactly as they do in a browser; here the
// account comes from the session cookie, never from what the page sends.
import type { PGlite } from '@electric-sql/pglite'
import { HriError } from '../src/lib/api'
import { readBackupLabel } from '../src/lib/backupFile'
import { publicKeyOf, signLicence, signStatusList, type Licence } from '../src/lib/licence'
import { DEMO_PRIVATE_JWK } from '../src/lib/licenceDemoKey'
import { openText, type Sealed } from '../src/lib/strongbox'
import { callOn } from '../backoffice/src/lib/store'
import { randomHex, sameText, sha256Hex, srvCall } from './db'
import type { Mailer } from './mail'
import { SANDBOX, type PayEvent, type PayProvider, type PayStart } from './pay'
import { briefOf, type WaSender } from './whatsapp'

export interface ServerSettings {
  /** The address the world reaches this server at (https://office.example.ma): payment links are built on it. */
  publicUrl: string
  /** Typed once, when the owner's account is created: without it, the first visitor could take the back office. */
  setupCode: string | null
  /** The addresses the back office answers to. Empty: any address (the passphrase is then the only lock). */
  adminIps: string[]
  /** True behind a reverse proxy of the seller's own: the caller's address is then read from X-Forwarded-For. */
  trustProxy: boolean
  /** Lets the server sign codes by itself. Without it, each code waits for one click in the back office. */
  signingPassphrase: string | null
  maxBackupBytes: number
  sessionIdleMinutes: number
  /** The largest sealed letter between a shop's devices (a copy of the shop's data for a big shop). */
  maxLetterBytes: number
  /** What may wait in one device's mailbox at most. */
  maxBoxBytes: number
}

export interface StaticFile { body: Uint8Array<ArrayBuffer>; type: string }

export interface Deps {
  pg: PGlite
  settings?: Partial<ServerSettings>
  pay?: PayProvider | null
  /** A payment company the settings name but whose connection is not installed yet (shown to the seller, nothing more). */
  payWanted?: string | null
  mailer?: Mailer | null
  /** Sends the reports by WhatsApp, on the seller's own account at Meta. */
  whatsapp?: WaSender | null
  now?: () => number
  /** The back office's built pages. */
  files?: (path: string) => Promise<StaticFile | null>
  log?: (line: string) => void
}

export interface TickResult { asked: number; charged: number; signed: number; list: boolean }

export interface App {
  handle(req: Request, peer?: string): Promise<Response>
  /** What the server does by itself: prepares the payments that are due, signs the codes that wait, publishes the stop list. */
  tick(): Promise<TickResult>
  facts(): Promise<Record<string, unknown>>
}

const COOKIE = 'hri_bo'
const SESSION_HOURS = 12
/** After these, a code may be waiting to be made: the server looks at once instead of at its next minute. */
const SIGN_AFTER = new Set(['bo_link_approve', 'bo_pay_paid', 'bo_renew'])

interface Session { account: string; made: number; seen: number }

const v4 = (ip: string): number | null => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip)
  if (!m) return null
  const p = m.slice(1).map(Number)
  if (p.some((x) => x > 255)) return null
  return ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0
}

/** True when the address is in the list: exact addresses, or IPv4 ranges written 203.0.113.0/24. An empty list lets all in. */
export function ipAllowed(ip: string, list: string[]): boolean {
  if (!list.length) return true
  const clean = ip.replace(/^::ffff:/i, '')
  return list.some((rule) => {
    if (!rule.includes('/')) return rule.replace(/^::ffff:/i, '').toLowerCase() === clean.toLowerCase()
    const [base, bits] = rule.split('/')
    const a = v4(clean), b = v4(base), n = Number(bits)
    if (a === null || b === null || !Number.isInteger(n) || n < 0 || n > 32) return false
    if (n === 0) return true
    const mask = (~0 << (32 - n)) >>> 0
    return ((a & mask) >>> 0) === ((b & mask) >>> 0)
  })
}

const SECURITY: Record<string, string> = {
  'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
}
const CORS: Record<string, string> = {
  'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, PUT, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, x-hri-device, x-hri-licence', 'access-control-max-age': '86400',
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

function page(title: string, body: string, status = 200): Response {
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">`
    + `<meta name="robots" content="noindex"><title>${esc(title)}</title>`
    + `<style>body{font-family:system-ui,sans-serif;background:#f6f7fb;color:#0f172a;margin:0;padding:24px}main{max-width:460px;margin:40px auto;background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:24px}h1{font-size:20px;margin:0 0 12px}p{line-height:1.5;margin:8px 0}.amount{font-size:28px;font-weight:800}button{font:inherit;font-weight:700;background:#1d3fbf;color:#fff;border:0;border-radius:10px;padding:12px 18px;cursor:pointer}.note{color:#b45309;font-size:13px}[dir=rtl]{text-align:right}</style>`
    + `</head><body><main>${body}</main></body></html>`
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...SECURITY, 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'" } })
}

export function createApp(deps: Deps): App {
  const { pg } = deps
  const s: ServerSettings = {
    publicUrl: 'http://localhost:8787', setupCode: null, adminIps: [], trustProxy: false, signingPassphrase: null,
    maxBackupBytes: 25 * 1024 * 1024, sessionIdleMinutes: 30, maxLetterBytes: 8 * 1024 * 1024, maxBoxBytes: 64 * 1024 * 1024, ...deps.settings,
  }
  const now = deps.now ?? (() => Date.now())
  const log = deps.log ?? (() => undefined)
  const pay = deps.pay ?? null
  const mailer = deps.mailer ?? null
  const wa = deps.whatsapp ?? null
  const secure = /^https:/i.test(s.publicUrl)
  const base = s.publicUrl.replace(/\/+$/, '')

  // ── small things ────────────────────────────────────────────────────────────────────────

  const json = (status: number, body: unknown, more: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...SECURITY, ...more } })
  const refusal = (status: number, code: string, detail: unknown = {}, more: Record<string, string> = {}) => json(status, { error: { code, detail } }, more)

  const windows = new Map<string, { n: number; until: number }>()
  /** True while the caller stays under `max` calls in the window. */
  const under = (key: string, max: number, ms: number): boolean => {
    const t = now()
    if (windows.size > 5000) for (const [k, w] of windows) if (w.until <= t) windows.delete(k)
    const w = windows.get(key)
    if (!w || w.until <= t) { windows.set(key, { n: 1, until: t + ms }); return true }
    w.n += 1
    return w.n <= max
  }

  const ipOf = (req: Request, peer: string): string => {
    let ip = peer
    if (s.trustProxy) {
      const f = req.headers.get('x-forwarded-for')
      if (f) ip = f.split(',').pop()!.trim()
    }
    return ip.replace(/^::ffff:/i, '')
  }

  // ── the back office's sessions ──────────────────────────────────────────────────────────

  const sessions = new Map<string, Session>()
  const cookieOf = (req: Request): string | null => {
    const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]{64})(?:;|$)`).exec(req.headers.get('cookie') ?? '')
    return m ? m[1] : null
  }
  const sessionOf = (req: Request): Session | null => {
    const id = cookieOf(req)
    if (!id) return null
    const x = sessions.get(id)
    if (!x) return null
    const t = now()
    if (t - x.seen > s.sessionIdleMinutes * 60_000 || t - x.made > SESSION_HOURS * 3_600_000) { sessions.delete(id); return null }
    x.seen = t
    return x
  }
  const cookie = (value: string, maxAge?: number) =>
    `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}${maxAge === undefined ? '' : `; Max-Age=${maxAge}`}`
  const newSession = (account: string): string => {
    const t = now()
    for (const [k, x] of sessions) if (t - x.seen > s.sessionIdleMinutes * 60_000 || t - x.made > SESSION_HOURS * 3_600_000) sessions.delete(k)
    const id = randomHex(32)
    sessions.set(id, { account, made: t, seen: t })
    return cookie(id)
  }

  /** A page of another site cannot make the browser call the API: the call must carry our own header and come from our own address. */
  const ownPage = (req: Request): boolean => {
    if (req.headers.get('x-hri-bo') !== '1') return false
    const origin = req.headers.get('origin')
    if (!origin) return true
    try { return new URL(origin).host === (req.headers.get('host') ?? new URL(req.url).host) } catch { return false }
  }

  // ── signing by itself ───────────────────────────────────────────────────────────────────

  let opened: { publicKey: string; jwk: JsonWebKey } | null = null
  let keyProblem: string | null = null
  async function key(): Promise<{ publicKey: string; jwk: JsonWebKey } | null> {
    const k = await srvCall<{ public_key: string; sealed: Sealed | null; is_demo: boolean } | null>(pg, 'srv_key')
    if (!k) { keyProblem = 'no_key'; return null }
    if (opened?.publicKey === k.public_key) return opened
    opened = null
    if (k.is_demo) { opened = { publicKey: k.public_key, jwk: DEMO_PRIVATE_JWK }; keyProblem = null; return opened }
    if (!s.signingPassphrase || !k.sealed) { keyProblem = 'no_passphrase'; return null }
    try {
      const jwk = JSON.parse(await openText(k.sealed, s.signingPassphrase)) as JsonWebKey
      if (publicKeyOf(jwk) !== k.public_key) throw new Error('other key')
      opened = { publicKey: k.public_key, jwk }
      keyProblem = null
      return opened
    } catch {
      keyProblem = 'wrong_passphrase'
      return null
    }
  }

  async function signPending(): Promise<number> {
    const k = await key()
    if (!k) return 0
    let n = 0
    const list = await srvCall<Array<{ client_id: string; device: string; shop_name: string }>>(pg, 'srv_to_sign')
    for (const x of list) {
      try {
        const d = await srvCall<{ licence: Licence; public_key: string; reason: string }>(pg, 'srv_licence_draft', { p_client: x.client_id, p_device: x.device })
        if (d.public_key !== k.publicKey) continue
        const code = await signLicence(d.licence, k.jwk)
        await srvCall(pg, 'srv_licence_save', { p_client: x.client_id, p_licence: d.licence, p_code: code, p_public_key: d.public_key, p_reason: d.reason })
        n += 1
      } catch (e: any) {
        log(`code not made for ${x.shop_name}: ${e?.code ?? e?.message ?? e}`)
      }
    }
    return n
  }

  async function publishList(): Promise<boolean> {
    const k = await key()
    if (!k) return false
    const d = await srvCall<{ public_key: string; list: { serial: number; issued: string; stopped: Array<{ id: string; reason: string | null }> } } | null>(pg, 'srv_list_draft')
    if (!d || d.public_key !== k.publicKey) return false
    await srvCall(pg, 'srv_list_save', { p_list: d.list, p_body: await signStatusList(d.list, k.jwk) })
    return true
  }

  // ── payments ────────────────────────────────────────────────────────────────────────────

  const startOf = (line: any): PayStart => ({
    id: line.id, amount: Number(line.amount), currency: line.currency,
    label: `HRI · ${line.client?.shop_name ?? line.shop_name ?? ''} · ${line.until ?? ''}`.trim(),
    client: { ref: line.client?.ref ?? line.ref ?? '', shop_name: line.client?.shop_name ?? line.shop_name ?? '', owner_name: line.client?.owner_name ?? null,
      email: line.client?.email ?? null, phone: line.client?.phone ?? null, lang: line.client?.lang ?? 'fr' },
    returnUrl: `${base}/pay/done`, hookUrl: `${base}/pay/hook/${pay?.name ?? ''}`,
  })

  async function confirm(ev: PayEvent): Promise<{ ok: boolean; found: boolean }> {
    const id = ev.id ?? (ev.ref ? await srvCall<string | null>(pg, 'srv_pay_find', { p_provider: pay!.name, p_ref: ev.ref }) : null)
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, found: false }
    if (!ev.paid) return { ok: true, found: true }
    try {
      const r = await srvCall<{ ok: boolean }>(pg, 'srv_pay_confirm', { p_id: id, p_provider: pay!.name, p_ref: ev.ref ?? null, p_amount: ev.amount, p_token: ev.token ?? null })
      if (r.ok) await signPending().catch(() => 0)
      return { ok: r.ok, found: true }
    } catch (e) {
      if (e instanceof HriError && e.code === 'srv_unknown') return { ok: false, found: false }
      throw e
    }
  }

  let lastDaily = 0
  async function tick(): Promise<TickResult> {
    const out: TickResult = { asked: 0, charged: 0, signed: 0, list: false }
    if (now() - lastDaily >= 3_600_000 || lastDaily === 0) {
      lastDaily = now()
      const d = await srvCall<{ asked: number; charge: any[] }>(pg, 'srv_daily')
      out.asked = d.asked
      for (const c of d.charge ?? []) {
        if (!pay?.charge || c.token_provider !== pay.name) continue
        try {
          const r = await pay.charge(c.token, startOf(c))
          if (r.ok) {
            await srvCall(pg, 'srv_pay_confirm', { p_id: c.id, p_provider: pay.name, p_ref: r.ref, p_amount: Number(c.amount), p_token: null })
            out.charged += 1
          } else {
            // One try for each request: the shop's owner then pays from his screen.
            await srvCall(pg, 'srv_pay_started', { p_id: c.id, p_provider: pay.name, p_ref: r.ref || 'refused', p_url: null })
          }
        } catch (e: any) {
          log(`card not debited for ${c.shop_name}: ${e?.message ?? e}`)
        }
      }
    }
    out.signed = await signPending()
    out.list = await publishList()
    await srvCall(pg, 'srv_mesh_clean', { p_now: new Date(now()).toISOString() }).catch((e) => log(`mailbox not cleaned: ${e?.message ?? e}`))
    return out
  }

  async function facts(): Promise<Record<string, unknown>> {
    await key()
    return { server: true, signs: !!opened, key_problem: opened ? null : keyProblem, pay: pay?.name ?? null, pay_trial: pay?.name === SANDBOX,
      pay_wanted: pay ? null : deps.payWanted ?? null, mail: !!mailer, whatsapp: !!wa, admin_ips: s.adminIps.length, public_url: base }
  }

  // ── a report on its two roads ───────────────────────────────────────────────────────────

  interface ReportOut { id: string; to: string | null; wa_to?: string | null; shop_name: string; lang: string; title: string | null; body: string; brief: string | null }

  /** Mails a kept report and writes down what became of it. Answers the refusal, or null when it went. */
  async function mailReport(r: ReportOut, to: string): Promise<string | null> {
    let error: string | null = null
    try {
      await mailer!.send({ to, subject: `${r.shop_name} · ${r.title ?? 'Rapport'}`.slice(0, 200), text: `${r.body}\n\n—\nEnvoyé automatiquement par HRI.` })
    } catch (e: any) {
      error = String(e?.message ?? e).slice(0, 300)
    }
    await srvCall(pg, 'srv_report_mailed', { p_id: r.id, p_to: to, p_error: error })
    return error
  }

  /** The same by WhatsApp: the seller's template, its three blanks filled. */
  async function waReport(r: ReportOut, to: string): Promise<string | null> {
    let error: string | null = null
    try {
      await wa!.send({ to, lang: r.lang, shop: r.shop_name, title: r.title ?? 'Rapport', brief: r.brief || briefOf(r.body) })
    } catch (e: any) {
      error = String(e?.message ?? e).slice(0, 300)
    }
    await srvCall(pg, 'srv_report_whatsapped', { p_id: r.id, p_to: to, p_error: error })
    return error
  }

  // ── the back office ─────────────────────────────────────────────────────────────────────

  async function adminCall(req: Request, ip: string): Promise<Response> {
    if (!ownPage(req)) return refusal(403, 'bo_not_allowed')
    const raw = await req.text()
    if (raw.length > s.maxBackupBytes * 2 + 65_536) return refusal(413, 'bo_too_big')
    let body: any
    try { body = JSON.parse(raw) } catch { return refusal(400, 'bo_bad_request') }
    const fn = String(body?.fn ?? '')
    const args: Record<string, unknown> = body?.args && typeof body.args === 'object' && !Array.isArray(body.args) ? { ...body.args } : {}
    if (!/^bo_[a-z_]+$/.test(fn) || Object.keys(args).some((k) => !/^p_[a-z_]+$/.test(k))) return refusal(400, 'bo_bad_request')
    try {
      if (fn === 'bo_state') return json(200, { r: { ...(await callOn<Record<string, unknown>>(pg, fn)), server: true } })
      if (fn === 'bo_sign_in_start' || fn === 'bo_sign_in') {
        if (!under(`in:${ip}`, 30, 60_000)) return refusal(429, 'bo_too_many')
        delete args.p_actor
        const r = await callOn<any>(pg, fn, args)
        if (fn === 'bo_sign_in' && r?.ok) return json(200, { r }, { 'set-cookie': newSession(r.id) })
        return json(200, { r })
      }
      if (fn === 'bo_setup_owner') {
        if (!under(`setup:${ip}`, 10, 60_000)) return refusal(429, 'bo_too_many')
        const code = String(args.p_setup_code ?? '')
        delete args.p_setup_code
        delete args.p_actor
        if (!s.setupCode || !sameText(code, s.setupCode)) return refusal(403, 'bo_setup_code_wrong')
        const r = await callOn<any>(pg, fn, args)
        return json(200, { r }, { 'set-cookie': newSession(r.id) })
      }
      const sess = sessionOf(req)
      if (!sess) return refusal(401, 'bo_not_signed_in')
      args.p_actor = sess.account
      const r = await callOn(pg, fn, args)
      if (SIGN_AFTER.has(fn)) await signPending().catch(() => 0)
      return json(200, { r })
    } catch (e: any) {
      if (e instanceof HriError) return refusal(e.code === 'bo_not_signed_in' ? 401 : 400, e.code, e.detail)
      log(`back office call ${fn} failed: ${e?.message ?? e}`)
      return refusal(500, 'bo_server_error')
    }
  }

  async function admin(req: Request, path: string, ip: string): Promise<Response> {
    if (path === '/api/call' && req.method === 'POST') return adminCall(req, ip)
    if (path === '/api/out' && req.method === 'POST') {
      if (!ownPage(req)) return refusal(403, 'bo_not_allowed')
      const id = cookieOf(req)
      if (id) sessions.delete(id)
      return json(200, { r: { ok: true } }, { 'set-cookie': cookie('', 0) })
    }
    if (path === '/api/server' && req.method === 'GET') {
      if (!sessionOf(req)) return refusal(401, 'bo_not_signed_in')
      return json(200, { r: await facts() })
    }
    if (path === '/api/report-send' && req.method === 'POST') {
      // The seller sends a kept report again, on the road he picks. The account is the session's, never the page's.
      if (!ownPage(req)) return refusal(403, 'bo_not_allowed')
      const sess = sessionOf(req)
      if (!sess) return refusal(401, 'bo_not_signed_in')
      if (!under(`resend:${ip}`, 30, 60_000)) return refusal(429, 'bo_too_many')
      let body: any
      try { body = JSON.parse((await req.text()).slice(0, 2000)) } catch { return refusal(400, 'bo_bad_request') }
      const id = String(body?.id ?? ''), channel = String(body?.channel ?? '')
      if (!/^[0-9a-f-]{36}$/i.test(id) || (channel !== 'email' && channel !== 'whatsapp')) return refusal(400, 'bo_bad_request')
      if (channel === 'email' ? !mailer : !wa) return refusal(400, 'bo_not_connected', { channel })
      try {
        const r = await srvCall<ReportOut & { to: string }>(pg, 'srv_report_again', { p_actor: sess.account, p_id: id, p_channel: channel })
        const error = channel === 'email' ? await mailReport(r, r.to) : await waReport(r, r.to)
        return json(200, { r: { sent: !error, to: r.to, error } })
      } catch (e: any) {
        if (e instanceof HriError) return refusal(e.code === 'bo_not_signed_in' ? 401 : 400, e.code, e.detail)
        log(`sending a report again failed: ${e?.message ?? e}`)
        return refusal(500, 'bo_server_error')
      }
    }
    if (path === '/api/export' && req.method === 'GET') {
      // The whole database, for the owner's safety copy: his page seals it with a passphrase before it is saved.
      const sess = sessionOf(req)
      if (!sess || req.headers.get('x-hri-bo') !== '1') return refusal(401, 'bo_not_signed_in')
      try {
        const me = await callOn<{ rights: string[] }>(pg, 'bo_me', { p_actor: sess.account })
        if (!me.rights.includes('export')) return refusal(403, 'bo_not_allowed', { right: 'export' })
      } catch (e: any) {
        return refusal(401, e instanceof HriError ? e.code : 'bo_not_signed_in')
      }
      const dump = await pg.dumpDataDir('gzip')
      return new Response(await dump.arrayBuffer(), { headers: { 'content-type': 'application/gzip', 'cache-control': 'no-store', ...SECURITY } })
    }
    if (path.startsWith('/api/')) return refusal(404, 'bo_not_found')
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', { status: 405 })
    let wanted: string
    try { wanted = decodeURIComponent(path) } catch { return new Response('Not found', { status: 404 }) }
    if (wanted.includes('..') || wanted.includes('\0') || wanted.includes('\\')) return new Response('Not found', { status: 404 })
    if (wanted === '/' || wanted === '') wanted = '/index.html'
    const f = deps.files ? await deps.files(wanted) : null
    if (!f) return new Response('Not found', { status: 404, headers: SECURITY })
    const headers: Record<string, string> = { 'content-type': f.type, ...SECURITY,
      'cache-control': /^\/assets\//.test(wanted) ? 'public, max-age=31536000, immutable' : 'no-cache' }
    if (secure) headers['strict-transport-security'] = 'max-age=31536000'
    return new Response(req.method === 'HEAD' ? null : f.body, { headers })
  }

  // ── the shops ───────────────────────────────────────────────────────────────────────────

  const shopJson = (status: number, body: unknown) => json(status, body, CORS)
  const shopRefusal = (e: unknown): Response => {
    if (e instanceof HriError) {
      const status = e.code === 'srv_not_linked' ? 401 : e.code === 'srv_not_included' || e.code === 'srv_mesh_removed' ? 403
        : e.code === 'srv_pair_unknown' ? 404 : e.code === 'srv_box_full' ? 507 : e.code === 'srv_too_many' ? 429 : 400
      return shopJson(status, { error: { code: e.code, detail: e.detail } })
    }
    log(`shop call failed: ${(e as any)?.message ?? e}`)
    return shopJson(500, { error: { code: 'srv_error' } })
  }

  async function shop(req: Request, path: string, ip: string): Promise<Response> {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
    if (!under(`shop:${ip}`, 600, 60_000)) return shopJson(429, { error: { code: 'srv_too_many' } })
    const m = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.get('authorization') ?? '')
    if (!m) return shopJson(401, { error: { code: 'srv_not_linked' } })
    const hash = await sha256Hex(m[1])
    try {
      const put = /^\/shop\/v1\/backups\/[^/]+\/([^/]+)$/.exec(path)
      if (put && req.method === 'PUT') {
        const declared = Number(req.headers.get('content-length') ?? '0')
        if (declared > s.maxBackupBytes) return shopJson(413, { error: { code: 'srv_too_big' } })
        const text = await req.text()
        if (text.length > s.maxBackupBytes) return shopJson(413, { error: { code: 'srv_too_big' } })
        let label: unknown
        try { label = readBackupLabel(text) } catch { return shopJson(400, { error: { code: 'srv_bad_request' } }) }
        let name = 'backup.hribak'
        try { name = decodeURIComponent(put[1]).slice(0, 120) } catch { /* keep the plain name */ }
        const r = await srvCall<{ again: boolean }>(pg, 'srv_backup', { p_token_hash: hash, p_device: req.headers.get('x-hri-device') ?? '',
          p_backup: { id: globalThis.crypto.randomUUID(), file_name: name, label, size_bytes: text.length, content: text } })
        return shopJson(r.again ? 200 : 201, { ok: true, again: r.again })
      }
      if (req.method !== 'POST') return shopJson(405, { error: { code: 'srv_bad_request' } })
      // A letter between a shop's devices may carry a copy of the whole shop's data; everything else is small.
      const limit = path === '/shop/v1/mail/send' ? s.maxLetterBytes + 4096 : 64_000
      if (Number(req.headers.get('content-length') ?? '0') > limit) return shopJson(413, { error: { code: 'srv_too_big' } })
      const raw = await req.text()
      if (raw.length > limit) return shopJson(413, { error: { code: 'srv_too_big' } })
      let body: any
      try { body = JSON.parse(raw) } catch { return shopJson(400, { error: { code: 'srv_bad_request' } }) }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return shopJson(400, { error: { code: 'srv_bad_request' } })

      if (path === '/shop/v1/hello') {
        if (!under(`hello:${ip}`, 12, 60_000)) return shopJson(429, { error: { code: 'srv_too_many' } })
        return shopJson(200, await srvCall(pg, 'srv_hello', { p_ref: String(body.ref ?? ''), p_device: String(body.device ?? ''), p_token_hash: hash,
          p_info: { app_version: String(body.app_version ?? '') } }))
      }
      if (path.startsWith('/shop/v1/pair/') || path.startsWith('/shop/v1/mail/') || path.startsWith('/shop/v1/mesh/')) return await mesh(path, body, hash, ip)
      if (path === '/shop/v1/checkin') return shopJson(200, await srvCall(pg, 'srv_checkin', { p_token_hash: hash, p_info: body }))
      if (path === '/shop/v1/report') {
        const r = await srvCall<ReportOut & { channel: string; mail: boolean; already: boolean; wa: boolean; wa_already: boolean }>(pg, 'srv_report', { p_token_hash: hash, p_report: body })
        const mailed = r.mail && !!r.to && !!mailer ? (await mailReport(r, r.to)) === null : false
        const waSent = r.wa && !!r.wa_to && !!wa ? (await waReport(r, r.wa_to)) === null : false
        // The shop learns what became of its report, never where it went.
        return shopJson(200, { kept: true, channel: r.channel, mailed, mail: !!mailer && r.mail, already: r.already,
          wa_sent: waSent, wa: !!wa && r.wa, wa_already: r.wa_already })
      }
      if (path === '/shop/v1/pay') {
        let line = await srvCall<any>(pg, 'srv_pay_open', { p_token_hash: hash, p_device: String(body.device ?? ''), p_periods: Number(body.periods ?? 1) })
        // A client the seller collects by hand gets no payment page: the request waits, and he clicks "Paid".
        const online = !!pay && line.online !== false
        if (pay && online && !line.url) {
          const st = await pay.start(startOf(line))
          await srvCall(pg, 'srv_pay_started', { p_id: line.id, p_provider: pay.name, p_ref: st.ref, p_url: st.url })
          line = { ...line, url: st.url, provider: pay.name }
        }
        return shopJson(200, { id: line.id, amount: line.amount, currency: line.currency, periods: line.periods, from: line.from, until: line.until,
          url: online ? line.url ?? null : null, online })
      }
      return shopJson(404, { error: { code: 'srv_bad_request' } })
    } catch (e) {
      return shopRefusal(e)
    }
  }

  // ── the mailbox between a shop's devices (see platform/migrations/20261213000100_mailbox.sql) ──
  //
  // The server relays sealed letters and holds no key: it reads none of them. A main till calls with its link's
  // secret and its computer's code (body.device); a device with its own secret, made when it joined.

  async function mesh(path: string, body: any, hash: string, ip: string): Promise<Response> {
    const at = new Date(now()).toISOString()
    const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
    const device = text(body.device, 20)
    const slot = text(body.slot, 8)
    switch (path) {
      case '/shop/v1/pair/open':
        if (!under(`pair:${ip}`, 20, 60_000)) return shopJson(429, { error: { code: 'srv_too_many' } })
        return shopJson(200, await srvCall(pg, 'srv_pair_open', { p_token_hash: hash, p_device: device, p_msg: text(body.msg, 600), p_now: at }))
      case '/shop/v1/pair/join':
        // The one call a stranger can make with a made-up secret: few tries an address, and each code is used once.
        if (!under(`join:${ip}`, 10, 60_000)) return shopJson(429, { error: { code: 'srv_too_many' } })
        return shopJson(200, await srvCall(pg, 'srv_pair_join', { p_token_hash: hash, p_slot: slot, p_msg: text(body.msg, 600), p_now: at }))
      case '/shop/v1/pair/hello':
        return shopJson(200, await srvCall(pg, 'srv_pair_hello', { p_token_hash: hash, p_slot: slot, p_hello: text(body.hello, 5000), p_now: at }))
      case '/shop/v1/pair/state':
        return shopJson(200, await srvCall(pg, 'srv_pair_state', { p_token_hash: hash, p_device: device, p_slot: slot, p_now: at }))
      case '/shop/v1/pair/answer': {
        const id = text(body.device_id, 40)
        if (body.accept === true && !/^[0-9a-f-]{36}$/i.test(id)) return shopJson(400, { error: { code: 'srv_bad_request' } })
        return shopJson(200, await srvCall(pg, 'srv_pair_answer', { p_token_hash: hash, p_device: device, p_slot: slot, p_accept: body.accept === true,
          p_device_id: body.accept === true ? id : null, p_answer: text(body.answer, 9000), p_now: at }))
      }
      case '/shop/v1/pair/result':
        return shopJson(200, await srvCall(pg, 'srv_pair_result', { p_token_hash: hash, p_slot: slot, p_now: at }))
      case '/shop/v1/mesh/devices':
        return shopJson(200, { devices: await srvCall(pg, 'srv_mesh_list', { p_token_hash: hash, p_device: device, p_now: at }) })
      case '/shop/v1/mesh/remove': {
        const id = text(body.id, 40)
        if (!/^[0-9a-f-]{36}$/i.test(id)) return shopJson(400, { error: { code: 'srv_bad_request' } })
        return shopJson(200, await srvCall(pg, 'srv_mesh_remove', { p_token_hash: hash, p_device: device, p_id: id, p_now: at }))
      }
      case '/shop/v1/mail/send':
      case '/shop/v1/mail/take':
      case '/shop/v1/mail/ack':
        if (!under(`mail:${ip}`, 300, 60_000)) return shopJson(429, { error: { code: 'srv_too_many' } })
        if (path === '/shop/v1/mail/send') {
          const letter = text(body.body, s.maxLetterBytes + 1)
          if (letter.length > s.maxLetterBytes) return shopJson(413, { error: { code: 'srv_too_big' } })
          return shopJson(200, await srvCall(pg, 'srv_mail_send', { p_token_hash: hash, p_device: device, p_to: text(body.to, 40),
            p_body: letter, p_replace: typeof body.replace === 'string' ? text(body.replace, 30) : null, p_now: at, p_box_bytes: s.maxBoxBytes }))
        }
        if (path === '/shop/v1/mail/take') {
          return shopJson(200, await srvCall(pg, 'srv_mail_take', { p_token_hash: hash, p_device: device, p_now: at, p_max_bytes: s.maxLetterBytes }))
        }
        return shopJson(200, await srvCall(pg, 'srv_mail_ack', { p_token_hash: hash, p_device: device, p_ids: Array.isArray(body.ids) ? body.ids.slice(0, 500) : null, p_now: at }))
      default:
        return shopJson(404, { error: { code: 'srv_bad_request' } })
    }
  }

  // ── the payment company, and the pages a client sees ────────────────────────────────────

  async function payRoutes(req: Request, path: string, ip: string): Promise<Response> {
    if (path === '/pay/done') {
      return page('HRI', `<h1>Merci</h1><p>Votre paiement est enregistré dès que la banque le confirme. Revenez à la caisse : l'abonnement se met à jour tout seul en quelques minutes.</p>`
        + `<p dir="rtl" lang="ar">شكراً. يُسجَّل الأداء فور تأكيد البنك. عُد إلى الصندوق: يتجدد الاشتراك تلقائياً خلال دقائق.</p>`)
    }
    const hook = /^\/pay\/hook\/([a-z0-9_-]{2,30})$/.exec(path)
    if (hook && req.method === 'POST') {
      if (!pay || pay.name !== hook[1]) return new Response('Not found', { status: 404 })
      if (!under(`hook:${ip}`, 120, 60_000)) return new Response('Too many', { status: 429 })
      const raw = await req.text()
      if (raw.length > 64_000) return new Response('Too big', { status: 413 })
      const ev = await pay.readHook(req, raw)
      if (!ev) { log(`a payment call was refused (${pay.name})`); return pay.hookAnswer?.(false) ?? new Response('refused', { status: 400 }) }
      const r = await confirm(ev)
      return pay.hookAnswer?.(r.found) ?? new Response(r.found ? 'OK' : 'unknown', { status: r.found ? 200 : 404 })
    }
    // The trial company's own page: for the seller to try the chain, from his own addresses only.
    const trial = /^\/pay\/sandbox\/([0-9a-f-]{36})$/i.exec(path)
    if (trial && pay?.name === SANDBOX && ipAllowed(ip, s.adminIps)) {
      const id = trial[1]
      const rows = (await pg.query<{ amount: string; currency: string; status: string; shop_name: string }>(
        `select p.amount, p.currency, p.status, c.shop_name from platform.pay_requests p join platform.clients c on c.id = p.client_id where p.id = $1`, [id])).rows
      if (!rows.length) return page('HRI', '<h1>Demande introuvable</h1>', 404)
      const p = rows[0]
      if (req.method === 'POST') {
        const form = new URLSearchParams(await req.text())
        const amount = Number(p.amount)
        const sig = await (pay as any).sign(id, amount)
        const ev = await pay.readHook(req, JSON.stringify({ id, amount, sig, token: form.get('save') ? `sbx_ok_${id.slice(0, 8)}` : undefined }))
        const r = ev ? await confirm(ev) : { ok: false, found: false }
        return page('HRI · essai', r.ok ? `<h1>Paiement d'essai reçu</h1><p>${esc(p.shop_name)} : l'abonnement est renouvelé. Aucun argent n'a bougé.</p>`
          : `<h1>Paiement d'essai refusé</h1>`, r.ok ? 200 : 400)
      }
      if (p.status !== 'open') return page('HRI · essai', `<h1>Demande déjà ${p.status === 'paid' ? 'payée' : 'fermée'}</h1>`)
      return page('HRI · essai', `<h1>Paiement d'essai</h1><p>${esc(p.shop_name)}</p><p class="amount">${esc(Number(p.amount).toFixed(2))} ${esc(p.currency)}</p>`
        + `<form method="post"><p><label><input type="checkbox" name="save" value="1"> Garder la carte pour les prochains paiements</label></p><button type="submit">Payer (essai)</button></form>`
        + `<p class="note">Page d'essai : aucun argent ne bouge. Elle ne s'ouvre que depuis vos propres adresses.</p>`)
    }
    return new Response('Not found', { status: 404 })
  }

  async function handle(req: Request, peer = '127.0.0.1'): Promise<Response> {
    const ip = ipOf(req, peer)
    let path: string
    try { path = new URL(req.url).pathname } catch { return new Response('Bad request', { status: 400 }) }
    try {
      if (path.startsWith('/shop/v1/')) return await shop(req, path, ip)
      if (path.startsWith('/pay/')) return await payRoutes(req, path, ip)
      // Everything else is the back office: it does not exist for an address that is not the seller's.
      if (!ipAllowed(ip, s.adminIps)) return new Response('Not found', { status: 404 })
      return await admin(req, path, ip)
    } catch (e: any) {
      log(`request failed: ${e?.message ?? e}`)
      return new Response('Server error', { status: 500 })
    }
  }

  return { handle, tick, facts }
}
