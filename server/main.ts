// The program that starts the online server on the seller's own machine (Node 22 or newer):
//
//   node server.mjs
//
// It keeps one database on disk (HRI_DATA_DIR), serves the back office to the seller's addresses only,
// answers the shop programs and the payment company, and once a minute does its own work: payments due,
// codes to sign, the list of stopped licences. Its settings are environment variables, read once at start
// (see docs/server.md). It prints what it does, never a secret and never what a request carried.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { openBytes, type Sealed } from '../src/lib/strongbox'
import { migrate } from '../backoffice/src/lib/store'
import { createApp, type ServerSettings, type StaticFile } from './app'
import { smtpMailer, type Mailer } from './mail'
import { PAY_WAITING, sandboxPay, type PayProvider } from './pay'
import { metaWhatsApp, readLangs, type WaSender } from './whatsapp'

const env = (name: string): string => (process.env[name] ?? '').trim()
const say = (line: string) => console.log(`${new Date().toISOString()} ${line}`)
function stop(line: string): never { console.error(`HRI server: ${line}`); process.exit(1) }

const HERE = dirname(fileURLToPath(import.meta.url))
const PORT = Number(env('HRI_PORT') || '8787')
const HOST = env('HRI_HOST') || '127.0.0.1'
const DATA = resolve(env('HRI_DATA_DIR') || join(HERE, 'data'))
const PUBLIC = resolve(env('HRI_PUBLIC_DIR') || join(HERE, 'public'))
const KEEP_COPIES = Math.max(1, Number(env('HRI_KEEP_COPIES') || '14'))

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8',
}

/** The settings, checked before anything listens. A setting that would leave the back office open stops the start. */
function settings(): { s: Partial<ServerSettings>; warnings: string[] } {
  const warnings: string[] = []
  if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) stop('HRI_PORT is not a port number.')
  const publicUrl = env('HRI_PUBLIC_URL') || `http://localhost:${PORT}`
  if (!/^https?:\/\/[^/\s]+\/?$/.test(publicUrl)) stop('HRI_PUBLIC_URL must look like https://office.example.ma (no path).')
  if (!/^https:/.test(publicUrl)) warnings.push('HRI_PUBLIC_URL is not https: use it for a trial on this machine only.')

  const ips = env('HRI_ADMIN_IPS')
  if (!ips) stop('HRI_ADMIN_IPS is empty. Write the addresses the back office may be opened from (203.0.113.10, or 203.0.113.0/24), or the word "any" to rely on the passphrase alone.')
  const adminIps = ips.toLowerCase() === 'any' ? [] : ips.split(',').map((x) => x.trim()).filter(Boolean)
  if (!adminIps.length) warnings.push('The back office answers to ANY address: only the passphrase protects it.')
  for (const rule of adminIps) if (!/^[0-9a-f:.]+(\/\d{1,2})?$/i.test(rule)) stop(`HRI_ADMIN_IPS: "${rule}" is not an address.`)

  const setupCode = env('HRI_SETUP_CODE') || null
  if (setupCode && setupCode.length < 12) stop('HRI_SETUP_CODE is too short: 12 characters or more.')
  const signingPassphrase = process.env.HRI_SIGNING_PASSPHRASE || null
  return { s: { publicUrl, adminIps, setupCode, signingPassphrase, trustProxy: env('HRI_TRUST_PROXY') === '1' }, warnings }
}

/** The payment company of the settings. `wanted` names one that is chosen but whose connection is not installed yet. */
function payProvider(publicUrl: string): { pay: PayProvider | null; wanted: string | null } {
  const name = env('HRI_PAY').toLowerCase()
  if (!name || name === 'none') return { pay: null, wanted: null }
  if (name === 'sandbox') {
    const secret = env('HRI_PAY_SECRET')
    if (secret.length < 16) stop('HRI_PAY=sandbox needs HRI_PAY_SECRET (16 characters or more).')
    return { pay: sandboxPay(secret, publicUrl), wanted: null }
  }
  // Chosen, and its merchant account is the seller's to open; its connection is written from the kit the company
  // hands over with that account (see server/pay.ts). Until then the server runs and payments stay by hand.
  if (PAY_WAITING.includes(name)) return { pay: null, wanted: name }
  return stop(`HRI_PAY: "${name}" is not a payment method this server knows (none, sandbox, ${PAY_WAITING.join(', ')}).`)
}

/** The seller's WhatsApp Business account at Meta, when its two values are in the settings. */
function whatsapp(): WaSender | null {
  const token = (process.env.HRI_WA_TOKEN ?? '').trim()
  const phoneId = env('HRI_WA_PHONE_ID')
  if (!token && !phoneId) return null
  if (token.length < 20 || !/^\d{5,25}$/.test(phoneId)) stop('WhatsApp: HRI_WA_TOKEN and HRI_WA_PHONE_ID go together. The second is the "phone number ID" Meta shows beside your sending number: digits only, not the number itself.')
  const template = env('HRI_WA_TEMPLATE') || 'hri_rapport'
  if (!/^[a-z0-9_]{1,512}$/.test(template)) stop('HRI_WA_TEMPLATE: a template name at Meta is lowercase letters, digits and underscores.')
  const langs = readLangs(env('HRI_WA_LANGS') || 'fr')
  if (!langs) stop('HRI_WA_LANGS: write the languages your template exists in, the first one for clients of another language: fr,ar or fr,ar,en:en_US.')
  const version = env('HRI_WA_API_VERSION') || 'v26.0'
  if (!/^v\d{1,3}\.\d{1,2}$/.test(version)) stop('HRI_WA_API_VERSION must look like v26.0.')
  return metaWhatsApp({ token, phoneId, template, langs: langs!.langs, first: langs!.first, version })
}

async function mailer(): Promise<Mailer | null> {
  const url = env('HRI_SMTP_URL')
  if (!url) return null
  const from = env('HRI_MAIL_FROM')
  if (!/.@./.test(from)) stop('HRI_SMTP_URL is set: HRI_MAIL_FROM must be the address the reports are sent from.')
  try {
    return await smtpMailer(url, from)
  } catch {
    return stop('HRI_SMTP_URL is set but the mail library is missing: run "npm install nodemailer" next to server.mjs.')
  }
}

// ── one server per data folder ──────────────────────────────────────────────────────────────

const LOCK = join(DATA, 'server.lock')
function takeLock() {
  if (existsSync(LOCK)) {
    const pid = Number(readFileSync(LOCK, 'utf8').trim())
    let alive = false
    try { if (pid > 0) { process.kill(pid, 0); alive = pid !== process.pid } } catch { alive = false }
    if (alive) stop(`another server (process ${pid}) already uses ${DATA}. Two would damage the database.`)
  }
  writeFileSync(LOCK, String(process.pid))
}
const dropLock = () => { try { unlinkSync(LOCK) } catch { /* already gone */ } }

// ── the database, and its copies ────────────────────────────────────────────────────────────

/** Opens the database. With HRI_RESTORE, it first puts a copy back: a nightly copy (.tar.gz) or the sealed safety copy the back office downloads. */
async function openDb(): Promise<PGlite> {
  const dir = join(DATA, 'db')
  const from = env('HRI_RESTORE')
  let load: Blob | undefined
  if (from) {
    if (existsSync(dir)) stop(`HRI_RESTORE is set but ${dir} exists. Move that folder away first: a copy is never put back over a database.`)
    const bytes = await readFile(from)
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      load = new Blob([new Uint8Array(bytes)])
    } else {
      let file: { format?: string; box?: Sealed }
      try { file = JSON.parse(bytes.toString('utf8')) } catch { return stop('HRI_RESTORE: this file is neither a nightly copy nor a safety copy of the back office.') }
      if (file.format !== 'hri-backoffice-1' || !file.box) stop('HRI_RESTORE: this file is not a safety copy of the back office.')
      const pass = process.env.HRI_RESTORE_PASSPHRASE || ''
      if (!pass) stop('HRI_RESTORE: a sealed safety copy needs HRI_RESTORE_PASSPHRASE, the passphrase it was sealed with.')
      try { load = new Blob([await openBytes(file.box!, pass)]) } catch { return stop('HRI_RESTORE: the passphrase does not open this safety copy.') }
    }
    say(`putting back the copy ${from}`)
  }
  const pg = new PGlite(dir, load ? { loadDataDir: load } : {})
  await pg.waitReady
  await migrate(pg)
  if (from) say('the copy is back. Remove HRI_RESTORE (and HRI_RESTORE_PASSPHRASE) before the next start.')
  return pg
}

/** One copy of the whole database a day, in HRI_DATA_DIR/copies, the last ones kept. */
async function dailyCopy(pg: PGlite) {
  const dir = join(DATA, 'copies')
  const d = new Date()
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const file = join(dir, `hri-server-${day}.tar.gz`)
  if (existsSync(file)) return
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const dump = await pg.dumpDataDir('gzip')
  await writeFile(`${file}.part`, new Uint8Array(await dump.arrayBuffer()), { mode: 0o600 })
  await rename(`${file}.part`, file)
  const all = (await readdir(dir)).filter((f) => /^hri-server-\d{4}-\d{2}-\d{2}\.tar\.gz$/.test(f)).sort()
  for (const old of all.slice(0, Math.max(0, all.length - KEEP_COPIES))) await rm(join(dir, old))
  say(`copy of the database kept: ${file}`)
}

// ── the back office's pages ─────────────────────────────────────────────────────────────────

async function publicFile(path: string): Promise<StaticFile | null> {
  const full = resolve(PUBLIC, `.${path}`)
  if (full !== PUBLIC && !full.startsWith(PUBLIC + sep)) return null
  const type = TYPES[extname(full).toLowerCase()]
  if (!type) return null
  try {
    if (!(await stat(full)).isFile()) return null
    return { body: new Uint8Array(await readFile(full)), type }
  } catch {
    return null
  }
}

// ── from Node's request to the server's, and back ───────────────────────────────────────────

const MB = 1024 * 1024
/** The most a request may carry: a backup from a shop, a backup the seller files by hand, or a small message. */
const limitFor = (path: string): number => path.startsWith('/shop/v1/backups/') ? 26 * MB : path === '/api/call' ? 52 * MB : MB

function readBody(req: IncomingMessage, limit: number): Promise<Uint8Array<ArrayBuffer> | null> {
  return new Promise((done, fail) => {
    const parts: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > limit) { done(null); req.destroy(); return }
      parts.push(c)
    })
    req.on('end', () => done(new Uint8Array(Buffer.concat(parts))))
    req.on('error', fail)
  })
}

async function main() {
  const { s, warnings } = settings()
  await mkdir(DATA, { recursive: true, mode: 0o700 })
  takeLock()
  const { pay, wanted: payWanted } = payProvider(s.publicUrl!)
  const mail = await mailer()
  const wa = whatsapp()
  const pg = await openDb()
  const app = createApp({ pg, settings: s, pay, payWanted, mailer: mail, whatsapp: wa, files: publicFile, log: say })

  const base = s.publicUrl!.replace(/\/+$/, '')
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const path = (req.url ?? '/').split('?')[0]
      const headers = new Headers()
      for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v)
      const method = (req.method ?? 'GET').toUpperCase()
      let body: Uint8Array<ArrayBuffer> | undefined
      if (method !== 'GET' && method !== 'HEAD') {
        const declared = Number(req.headers['content-length'] ?? '0')
        const read = declared > limitFor(path) ? null : await readBody(req, limitFor(path))
        if (!read) { res.writeHead(413, { 'content-type': 'application/json', connection: 'close' }).end('{"error":{"code":"bo_too_big"}}'); return }
        body = read
      }
      const answer = await app.handle(new Request(`${base}${req.url ?? '/'}`, { method, headers, body: body && body.length ? body : undefined }), req.socket.remoteAddress ?? '')
      const out: Record<string, string | string[]> = {}
      answer.headers.forEach((v, k) => { out[k] = v })
      const cookies = answer.headers.getSetCookie?.() ?? []
      if (cookies.length) out['set-cookie'] = cookies
      res.writeHead(answer.status, out)
      res.end(method === 'HEAD' ? undefined : Buffer.from(await answer.arrayBuffer()))
    } catch (e: any) {
      say(`a request failed: ${e?.message ?? e}`)
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain' })
      res.end('Server error')
    }
  })
  server.headersTimeout = 20_000
  server.requestTimeout = 120_000
  server.keepAliveTimeout = 10_000
  server.maxHeadersCount = 60

  // Its own work, once a minute, never two rounds at once.
  let busy = false
  const round = async () => {
    if (busy) return
    busy = true
    try {
      const t = await app.tick()
      if (t.asked || t.charged || t.signed || t.list) say(`by itself: ${t.asked} payment(s) prepared, ${t.charged} card(s) debited, ${t.signed} code(s) signed${t.list ? ', stop list published' : ''}`)
      await dailyCopy(pg)
    } catch (e: any) {
      say(`the minute's work failed: ${e?.message ?? e}`)
    } finally {
      busy = false
    }
  }
  const timer = setInterval(round, 60_000)

  let closing = false
  const close = async (why: string) => {
    if (closing) return
    closing = true
    say(`stopping (${why})`)
    clearInterval(timer)
    server.close()
    server.closeAllConnections?.()
    for (let i = 0; busy && i < 100; i++) await new Promise((r) => setTimeout(r, 100))
    try { await pg.close() } catch { /* closing anyway */ }
    dropLock()
    process.exit(0)
  }
  process.on('SIGTERM', () => void close('SIGTERM'))
  process.on('SIGINT', () => void close('SIGINT'))
  process.on('exit', dropLock)

  await new Promise<void>((ready, fail) => { server.once('error', fail); server.listen(PORT, HOST, ready) })
  const f = await app.facts() as { signs: boolean; key_problem: string | null }
  say(`HRI server listening on ${HOST}:${PORT}, reached as ${base}`)
  say(`data in ${DATA}; back office pages in ${PUBLIC}${existsSync(join(PUBLIC, 'index.html')) ? '' : ' (MISSING: no index.html there)'}`)
  say(`back office addresses: ${s.adminIps!.length ? s.adminIps!.join(', ') : 'ANY'}${s.trustProxy ? ' (read from X-Forwarded-For)' : ''}`)
  say(`signs codes by itself: ${f.signs ? 'yes' : `no (${f.key_problem ?? 'unknown'})`}; online payment: ${pay ? pay.name : payWanted ? `none (${payWanted} is chosen, its connection is not installed)` : 'none'}; mails reports: ${mail ? 'yes' : 'no'}; sends reports by WhatsApp: ${wa ? 'yes' : 'no'}`)
  if (!s.setupCode) say('no HRI_SETUP_CODE: the first account cannot be created until one is set.')
  for (const w of warnings) say(`WARNING: ${w}`)
  void round()
}

main().catch((e) => { dropLock(); stop(e?.message ?? String(e)) })
