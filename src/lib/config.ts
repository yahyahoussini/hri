// The program's settings file: hri-config.json, next to index.html.
// The seller writes it once per installation (the back office can make it): which way the
// program runs, which keys it trusts for licence codes, how long a trial lasts, how to reach
// the seller. A missing or broken file gives the defaults, so the program always starts.
import { DEMO_PUBLIC_KEY } from './licenceDemoKey'

export type Mode = 'local' | 'demo' | 'cloud'

export interface Seller { name: string; phone: string; whatsapp: string; email: string }

export interface Config {
  /** local: on this computer, works with no internet. demo: a made-up shop in memory. cloud: Supabase. */
  mode: Mode
  /** The seller's public keys. Licence codes and the list of stopped licences are checked against them. */
  licencePublicKeys: string[]
  /** True when the file names no key: codes are then checked against the public demonstration key. */
  demoKey: boolean
  trialDays: number
  seller: Seller
  supabaseUrl: string | null
  supabaseAnonKey: string | null
  /** Where sealed automatic backups are also sent, when the shop has the outside-backup part. */
  backupUrl: string | null
  /** device: kept in the browser's own storage. memory: gone when the page closes (tests). */
  storage: 'device' | 'memory'
}

export const CONFIG_FILE = 'hri-config.json'
const REMEMBERED = 'hri.config'

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const orNull = (v: unknown): string | null => text(v) || null

/** Turns whatever the file held into settings the program can trust. Never throws. */
export function readConfig(raw: unknown, env: { url?: string; key?: string } = {}): Config {
  const f = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const supabaseUrl = orNull(f.supabaseUrl) ?? orNull(env.url)
  const supabaseAnonKey = orNull(f.supabaseAnonKey) ?? orNull(env.key)
  const cloudReady = !!supabaseUrl && !!supabaseAnonKey
  let mode: Mode = f.mode === 'local' || f.mode === 'demo' || f.mode === 'cloud' ? f.mode : (cloudReady && orNull(env.url) ? 'cloud' : 'local')
  if (mode === 'cloud' && !cloudReady) mode = 'local'
  const keys = Array.isArray(f.licencePublicKeys) ? [...new Set(f.licencePublicKeys.map(text).filter(Boolean))] : []
  const days = Number(f.trialDays)
  const s = (f.seller && typeof f.seller === 'object' ? f.seller : {}) as Record<string, unknown>
  return {
    mode,
    licencePublicKeys: keys.length ? keys : [DEMO_PUBLIC_KEY],
    demoKey: keys.length === 0,
    trialDays: Number.isInteger(days) && days >= 1 && days <= 90 ? days : 14,
    seller: { name: text(s.name), phone: text(s.phone), whatsapp: text(s.whatsapp), email: text(s.email) },
    supabaseUrl, supabaseAnonKey,
    backupUrl: /^https?:\/\//i.test(text(f.backupUrl)) ? text(f.backupUrl) : null,
    storage: f.storage === 'memory' ? 'memory' : 'device',
  }
}

function remember(raw: unknown): void {
  try { localStorage.setItem(REMEMBERED, JSON.stringify(raw)) } catch { /* storage may be unavailable */ }
}
function remembered(): unknown {
  try { return JSON.parse(localStorage.getItem(REMEMBERED) ?? 'null') } catch { return null }
}

/**
 * Reads the settings. A test (or a page that embeds the program) may set globalThis.__HRI_CONFIG__ first.
 * With no internet the file cannot be fetched: the settings of the last start are used, so a shop
 * that works offline keeps its seller's keys.
 */
export async function loadConfig(fetcher: typeof fetch | undefined = globalThis.fetch): Promise<Config> {
  const env = { url: import.meta.env?.VITE_SUPABASE_URL as string | undefined, key: import.meta.env?.VITE_SUPABASE_ANON_KEY as string | undefined }
  const given = (globalThis as { __HRI_CONFIG__?: unknown }).__HRI_CONFIG__
  if (given) return readConfig(given, env)
  let res: Response
  try {
    if (!fetcher) throw new Error('no fetch')
    res = await fetcher(CONFIG_FILE, { cache: 'no-store' })
  } catch {
    return readConfig(remembered(), env)            // offline
  }
  if (!res.ok) return readConfig(null, env)         // no file: defaults
  try {
    const raw = await res.json()
    remember(raw)
    return readConfig(raw, env)
  } catch {
    return readConfig(null, env)                    // broken file: defaults
  }
}
