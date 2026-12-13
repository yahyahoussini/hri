// Where the help videos come from: the manifest public/videos/videos.json, shipped with the shop's
// site and written by the seller (docs/videos.md). It is read strictly, so that a mistake in it can
// never break a screen: an unknown screen id, an unknown language, a file name with a path in it, a
// link that is not YouTube, a second video for the same screen and language — each is left out, the
// rest is kept. Nothing in it is ever run or put into the page as HTML.
//
// Two kinds of video:
//   file     a file in public/videos/ (mp4 or webm), played here; the service worker keeps a copy
//            once it was played, for the days without internet (public/sw.js);
//   youtube  an unlisted YouTube video, opened in a new page; played inside the panel only when the
//            manifest says "youtubeEmbed": true AFTER the site's Content-Security-Policy allows
//            https://www.youtube-nocookie.com in frame-src (see docs/videos.md).
import { useEffect, useState } from 'react'
import { isHelpId, type HelpId } from './topics'
import type { Lang } from '../types'

export type VideoLang = 'darija' | Lang
export const VIDEO_LANGS: readonly VideoLang[] = ['darija', 'fr', 'ar', 'en']

interface VideoBase {
  id: HelpId
  lang: VideoLang
  /** The seller's own title, when he wrote one (else the topic's title). */
  title?: string
  /** Its length in seconds, when he wrote it (the file is not read before the person taps play). */
  seconds?: number
}
export type Video =
  | (VideoBase & { kind: 'file'; src: string; type: 'video/mp4' | 'video/webm' })
  | (VideoBase & { kind: 'youtube'; youtube: string })

export interface VideoManifest {
  videos: Video[]
  /** YouTube videos play inside the panel (only once the site's security headers allow it). */
  youtubeEmbed: boolean
}

export const EMPTY_MANIFEST: VideoManifest = { videos: [], youtubeEmbed: false }

/** Where the manifest and the files are, next to the program's page. */
export const VIDEO_DIR = 'videos/'
export const MANIFEST_FILE = 'videos.json'
const MAX_ENTRIES = 1000
const MAX_MANIFEST_CHARS = 512_000

const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.(mp4|webm)$/i
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/

/** The YouTube video id of a link, for the link forms the seller may copy; null for anything else. */
export function youtubeId(link: string): string | null {
  let u: URL
  try { u = new URL(link) } catch { return null }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null
  const host = u.hostname.toLowerCase()
  const path = u.pathname.split('/').filter(Boolean)
  let id: string | null = null
  if (host === 'youtu.be') id = path.length === 1 ? path[0] : null
  else if (host === 'youtube.com' || host === 'www.youtube.com' || host === 'm.youtube.com') {
    if (path.length === 1 && path[0] === 'watch') id = u.searchParams.get('v')
    else if (path.length === 2 && (path[0] === 'embed' || path[0] === 'shorts' || path[0] === 'live')) id = path[1]
  } else if (host === 'www.youtube-nocookie.com' || host === 'youtube-nocookie.com') {
    if (path.length === 2 && path[0] === 'embed') id = path[1]
  }
  return id && YOUTUBE_ID.test(id) ? id : null
}

/** The page that plays a YouTube video, opened in a new tab. */
export const youtubeWatch = (id: string) => `https://www.youtube.com/watch?v=${id}`
/** The player inside the panel: only from youtube-nocookie.com. */
export const youtubeEmbed = (id: string) => `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1`

const cleanTitle = (v: unknown): string | undefined => {
  if (typeof v !== 'string') return undefined
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim()
  return s.length >= 1 && s.length <= 80 ? s : undefined
}
const cleanSeconds = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 900 ? Math.round(v) : undefined

/** One entry of the manifest, or null when anything in it is wrong. */
function readEntry(raw: unknown): Video | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (!isHelpId(r.id)) return null
  const lang = typeof r.lang === 'string' ? r.lang.toLowerCase() : ''
  if (!(VIDEO_LANGS as readonly string[]).includes(lang)) return null
  const hasFile = r.file !== undefined, hasUrl = r.url !== undefined
  if (hasFile === hasUrl) return null                                    // exactly one of the two
  const base: VideoBase = { id: r.id, lang: lang as VideoLang }
  const title = cleanTitle(r.title)
  const seconds = cleanSeconds(r.seconds)
  if (title) base.title = title
  if (seconds) base.seconds = seconds
  if (hasFile) {
    if (typeof r.file !== 'string' || !FILE_NAME.test(r.file) || r.file.includes('..')) return null
    return { ...base, kind: 'file', src: VIDEO_DIR + r.file, type: /\.webm$/i.test(r.file) ? 'video/webm' : 'video/mp4' }
  }
  const yt = typeof r.url === 'string' && r.url.length <= 300 ? youtubeId(r.url) : null
  return yt ? { ...base, kind: 'youtube', youtube: yt } : null
}

/** Reads a manifest (already parsed from JSON). Anything that is not right is left out; never throws. */
export function readManifest(raw: unknown): VideoManifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return EMPTY_MANIFEST
  const r = raw as Record<string, unknown>
  const list = Array.isArray(r.videos) ? r.videos.slice(0, MAX_ENTRIES) : []
  const seen = new Set<string>()
  const videos: Video[] = []
  for (const item of list) {
    const v = readEntry(item)
    if (!v || seen.has(`${v.id}|${v.lang}`)) continue                  // the first one for a screen and a language wins
    seen.add(`${v.id}|${v.lang}`)
    videos.push(v)
  }
  return { videos, youtubeEmbed: r.youtubeEmbed === true }
}

/** The order in which the languages are tried: Darija, the person's language, French, then the others. */
export const langOrder = (lang: Lang): VideoLang[] => [...new Set<VideoLang>(['darija', lang, 'fr', 'ar', 'en'])]

/** The videos of one screen, best first for this person. */
export function videosFor(m: VideoManifest, id: HelpId, lang: Lang): Video[] {
  const order = langOrder(lang)
  return m.videos.filter((v) => v.id === id).sort((a, b) => order.indexOf(a.lang) - order.indexOf(b.lang))
}

/** The video to show first, or null: the panel then shows the steps alone. */
export const pickVideo = (m: VideoManifest, id: HelpId, lang: Lang): Video | null => videosFor(m, id, lang)[0] ?? null

/** 75 → "1:15". */
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`

// ───────── Reading the manifest from the shop's site ─────────
const FRESH_MS = 10 * 60_000
let memo: { at: number; p: Promise<VideoManifest> } | null = null

async function fetchManifest(): Promise<VideoManifest> {
  try {
    const base = typeof document !== 'undefined' ? document.baseURI : globalThis.location?.href
    const res = await fetch(new URL(VIDEO_DIR + MANIFEST_FILE, base), { cache: 'no-cache' })
    if (!res.ok) return EMPTY_MANIFEST
    const text = await res.text()
    if (text.length > MAX_MANIFEST_CHARS) return EMPTY_MANIFEST
    return readManifest(JSON.parse(text))
  } catch {
    memo = null                                                          // no network and nothing kept: asked again next time
    return EMPTY_MANIFEST
  }
}

/** The shop site's manifest, read when a help panel first opens and kept a few minutes. */
export function loadManifest(now = Date.now()): Promise<VideoManifest> {
  if (!memo || now - memo.at > FRESH_MS) memo = { at: now, p: fetchManifest() }
  return memo.p
}

/** Forgets the manifest read (for tests, and after the seller changed it). */
export function forgetManifest(): void { memo = null }

/** The manifest for a panel: null while it is read. The demo reads the same (empty) file as a shop: no video ships. */
export function useManifest(): VideoManifest | null {
  const [m, setM] = useState<VideoManifest | null>(null)
  useEffect(() => {
    let live = true
    void loadManifest().then((site) => { if (live) setM(site) })
    return () => { live = false }
  }, [])
  return m
}

// ───────── The first-start hint at the till ─────────
const HINT_KEY = 'hri.help.till_hint'
const HINT_EVENT = 'hri-help-opened'

export function hintSeen(): boolean {
  try { return globalThis.localStorage?.getItem(HINT_KEY) === '1' } catch { return true }   // no storage: never nag
}
export function markHintSeen(): void {
  try { globalThis.localStorage?.setItem(HINT_KEY, '1') } catch { /* storage closed */ }
}
// Once shown, the hint stays for the rest of this run of the program (from the closed till to the selling
// screen) until it is dismissed or a video is opened; it never comes back after the program is started again.
let hintLive = false
/** The hint is showing in this run: it stays on the next till screen. */
export function hintShowing(): boolean { return hintLive }
export function setHintShowing(on: boolean): void { hintLive = on }
/** A new start of the program, for the tests. */
export function forgetHintRun(): void { hintLive = false }

/** Tells the hint that a help panel was opened: it has done its job. */
export function helpOpened(): void {
  markHintSeen()
  hintLive = false
  globalThis.dispatchEvent?.(new Event(HINT_EVENT))
}
export function onHelpOpened(fn: () => void): () => void {
  globalThis.addEventListener?.(HINT_EVENT, fn)
  return () => globalThis.removeEventListener?.(HINT_EVENT, fn)
}
