// The program's settings file: hri-config.json, next to index.html.
// The seller writes it once per installation (the back office can make it): which way the
// program runs, which keys it trusts for licence codes, how long a trial lasts, how to reach
// the seller. A missing or broken file gives the defaults, so the program always starts.
//
// Which keys a licence code may be signed with, strongest first:
//   (a) keys built into the page: <meta name="hri-licence-keys" content="key1,key2"> in index.html,
//       filled at build time from HRI_LICENCE_KEYS (or by hand before upload). When it holds a key,
//       nothing else is trusted.
//   (b) keys pinned in the shop's own database the first time a shop met a settings file with keys
//       (see src/lib/local/shop.ts); from then on no settings file changes them.
//   (c) keys of the settings file fetched at this start.
//   (d) the public demonstration key: only in demo mode, or when (a), (b) and (c) give nothing and the
//       fetched settings file says "demoKey": true. Never because the file is missing or blocked.
// A copy of the settings kept in the browser's storage (for starts with no internet) never gives keys.
import { DEMO_PUBLIC_KEY } from './licenceDemoKey'

export type Mode = 'local' | 'demo' | 'cloud'

export interface Seller { name: string; phone: string; whatsapp: string; email: string }

/** Where the trusted keys of this start come from (before the shop's own pinned keys are looked at). */
export type KeySource = 'build' | 'file' | 'demo' | 'none'

export interface Config {
  /** local: on this computer, works with no internet. demo: a made-up shop in memory. cloud: Supabase. */
  mode: Mode
  /** The seller's public keys. Licence codes and the list of stopped licences are checked against them. */
  licencePublicKeys: string[]
  /** Where licencePublicKeys come from. */
  keySource: KeySource
  /** True when the public demonstration key is among the trusted keys. */
  demoKey: boolean
  trialDays: number
  seller: Seller
  supabaseUrl: string | null
  supabaseAnonKey: string | null
  /** Where sealed automatic backups are also sent, when the shop has the outside-backup part. */
  backupUrl: string | null
  /**
   * The seller's server, when there is one: the shop visits it every few minutes for its licence code, the list of
   * stopped licences and a payment waiting, and hands over what the seller's contract includes (see local/serverLink.ts).
   */
  server: string | null
  /** device: kept in the browser's own storage. memory: gone when the page closes (tests). */
  storage: 'device' | 'memory'
}

export const CONFIG_FILE = 'hri-config.json'
export const KEYS_META = 'hri-licence-keys'
const REMEMBERED = 'hri.config'

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const orNull = (v: unknown): string | null => text(v) || null
const KEY = /^[A-Za-z0-9_-]{40,200}$/

/** Keeps the entries that look like public keys (base64url), without repeats. */
export function cleanKeys(list: unknown): string[] {
  const items: unknown[] = typeof list === 'string' ? list.split(/[\s,]+/) : Array.isArray(list) ? list : []
  return [...new Set(items.map(text).filter((k) => KEY.test(k)))]
}

/** The keys built into the page (index.html's meta tag). Empty outside a browser. */
export function builtInKeys(): string[] {
  try {
    const doc = (globalThis as { document?: Document }).document
    return cleanKeys(doc?.querySelector(`meta[name="${KEYS_META}"]`)?.getAttribute('content') ?? '')
  } catch { return [] }
}

/** An http(s) address with no query, no fragment and no name or password in it; trailing slashes go. Anything else is no server. */
export function serverAddress(v: unknown): string | null {
  try {
    const u = new URL(text(v))
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password || u.search || u.hash) return null
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`
  } catch { return null }
}

export interface ReadOptions {
  /** Keys built into the page: when given, the only trusted keys. */
  builtIn?: string[]
  /** False for a copy kept in the browser's storage: its keys and its demoKey are ignored. */
  trusted?: boolean
}

/** Turns whatever the file held into settings the program can trust. Never throws. */
export function readConfig(raw: unknown, env: { url?: string; key?: string } = {}, o: ReadOptions = {}): Config {
  const f = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const supabaseUrl = orNull(f.supabaseUrl) ?? orNull(env.url)
  const supabaseAnonKey = orNull(f.supabaseAnonKey) ?? orNull(env.key)
  const cloudReady = !!supabaseUrl && !!supabaseAnonKey
  let mode: Mode = f.mode === 'local' || f.mode === 'demo' || f.mode === 'cloud' ? f.mode : (cloudReady && orNull(env.url) ? 'cloud' : 'local')
  if (mode === 'cloud' && !cloudReady) mode = 'local'
  const trusted = o.trusted !== false
  const built = cleanKeys(o.builtIn ?? [])
  const fileKeys = trusted ? cleanKeys(f.licencePublicKeys) : []
  let keys: string[]
  let keySource: KeySource
  if (built.length) { keys = built; keySource = 'build' }
  else if (mode === 'demo') { keys = [...new Set([...fileKeys, DEMO_PUBLIC_KEY])]; keySource = fileKeys.length ? 'file' : 'demo' }
  else if (fileKeys.length) { keys = fileKeys; keySource = 'file' }
  else if (trusted && f.demoKey === true) { keys = [DEMO_PUBLIC_KEY]; keySource = 'demo' }
  else { keys = []; keySource = 'none' }
  const days = Number(f.trialDays)
  const s = (f.seller && typeof f.seller === 'object' ? f.seller : {}) as Record<string, unknown>
  return {
    mode,
    licencePublicKeys: keys,
    keySource,
    demoKey: keys.includes(DEMO_PUBLIC_KEY),
    trialDays: Number.isInteger(days) && days >= 1 && days <= 90 ? days : 14,
    seller: { name: text(s.name), phone: text(s.phone), whatsapp: text(s.whatsapp), email: text(s.email) },
    supabaseUrl, supabaseAnonKey,
    backupUrl: /^https?:\/\//i.test(text(f.backupUrl)) ? text(f.backupUrl) : null,
    server: serverAddress(f.server),
    storage: f.storage === 'memory' ? 'memory' : 'device',
  }
}

function remember(raw: unknown): void {
  try { localStorage.setItem(REMEMBERED, JSON.stringify(raw)) } catch { /* storage may be unavailable */ }
}
function remembered(): unknown {
  try { return JSON.parse(localStorage.getItem(REMEMBERED) ?? 'null') } catch { return null }
}

/** Tests and development may hand the settings in directly (globalThis.__HRI_CONFIG__); a build for shops never does. */
function devOrTest(): boolean {
  const env = import.meta.env as { MODE?: string; DEV?: boolean } | undefined
  return env?.MODE === 'test' || env?.DEV === true
}

/**
 * Reads the settings. With no internet the file cannot be fetched: the settings of the last start
 * are used for the seller's contact and the like, never for keys (the shop's pinned keys serve then).
 */
export async function loadConfig(fetcher: typeof fetch | undefined = globalThis.fetch): Promise<Config> {
  const env = { url: import.meta.env?.VITE_SUPABASE_URL as string | undefined, key: import.meta.env?.VITE_SUPABASE_ANON_KEY as string | undefined }
  const builtIn = builtInKeys()
  const given = devOrTest() ? (globalThis as { __HRI_CONFIG__?: unknown }).__HRI_CONFIG__ : undefined
  if (given) return readConfig(given, env, { builtIn })
  let res: Response
  try {
    if (!fetcher) throw new Error('no fetch')
    res = await fetcher(CONFIG_FILE, { cache: 'no-store' })
  } catch {
    return readConfig(remembered(), env, { builtIn, trusted: false })            // offline
  }
  if (!res.ok) return readConfig(null, env, { builtIn })                          // no file: defaults
  try {
    const raw = await res.json()
    remember(raw)
    return readConfig(raw, env, { builtIn })
  } catch {
    return readConfig(null, env, { builtIn })                                     // broken file: defaults
  }
}
