// The help videos, without a browser: the manifest the seller writes (read strictly), the order of the
// languages, the texts of every help topic in the three languages, every topic shown by a screen,
// and what the service worker keeps for working offline.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DICT } from '../src/lib/dict'
import { HELP } from '../src/lib/dict/help'
import { HELP_IDS, HELP_TOPICS, helpKeys, isHelpId } from '../src/lib/help/topics'
import {
  EMPTY_MANIFEST, clock, forgetManifest, langOrder, loadManifest, pickVideo, readManifest, videosFor, youtubeEmbed, youtubeId, youtubeWatch,
} from '../src/lib/help/videos'
import viteConfig from '../vite.config'

const root = fileURLToPath(new URL('..', import.meta.url))
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f)
  return statSync(p).isDirectory() ? walk(p) : [p]
})

describe('the manifest of help videos', () => {
  it('keeps the good entries: a local file or a YouTube link, with its length and title', () => {
    const m = readManifest({
      youtubeEmbed: false,
      videos: [
        { id: 'till.pay', lang: 'darija', file: 'till.pay.darija.mp4', seconds: 62.4, title: 'خلّص الزبون' },
        { id: 'till.close', lang: 'FR', file: 'close-fr.webm' },
        { id: 'stock.count', lang: 'ar', url: 'https://youtu.be/AbCdEfGhIjK' },
      ],
    })
    expect(m.youtubeEmbed).toBe(false)
    expect(m.videos).toEqual([
      { id: 'till.pay', lang: 'darija', kind: 'file', src: 'videos/till.pay.darija.mp4', type: 'video/mp4', seconds: 62, title: 'خلّص الزبون' },
      { id: 'till.close', lang: 'fr', kind: 'file', src: 'videos/close-fr.webm', type: 'video/webm' },
      { id: 'stock.count', lang: 'ar', kind: 'youtube', youtube: 'AbCdEfGhIjK' },
    ])
    expect(readManifest({ videos: [], youtubeEmbed: true }).youtubeEmbed).toBe(true)
    expect(readManifest({ videos: [], youtubeEmbed: 'yes' }).youtubeEmbed).toBe(false)
  })

  it('leaves out unknown screens and languages, and anything that could reach another place', () => {
    const bad = [
      { id: 'nowhere', lang: 'fr', file: 'a.mp4' },                         // unknown screen id
      { id: 'till', lang: 'es', file: 'a.mp4' },                            // unknown language
      { id: 'till', lang: 'fr' },                                           // neither file nor link
      { id: 'till', lang: 'fr', file: 'a.mp4', url: 'https://youtu.be/AbCdEfGhIjK' },   // both
      { id: 'till', lang: 'fr', file: '../hri-config.json' },
      { id: 'till', lang: 'fr', file: 'sub/a.mp4' },
      { id: 'till', lang: 'fr', file: '/etc/a.mp4' },
      { id: 'till', lang: 'fr', file: 'a b.mp4' },
      { id: 'till', lang: 'fr', file: 'a.mov' },
      { id: 'till', lang: 'fr', file: 'a..mp4' },
      { id: 'till', lang: 'fr', file: 'https://evil.example/a.mp4' },
      { id: 'till', lang: 'fr', url: 'http://youtu.be/AbCdEfGhIjK' },     // not https
      { id: 'till', lang: 'fr', url: 'https://evil.example/watch?v=AbCdEfGhIjK' },
      { id: 'till', lang: 'fr', url: 'https://youtube.com.evil.example/watch?v=AbCdEfGhIjK' },
      { id: 'till', lang: 'fr', url: 'https://user:pw@www.youtube.com/watch?v=AbCdEfGhIjK' },
      { id: 'till', lang: 'fr', url: 'https://www.youtube.com:8443/watch?v=AbCdEfGhIjK' },
      { id: 'till', lang: 'fr', url: 'https://www.youtube.com/watch?v=short' },
      { id: 'till', lang: 'fr', url: 'javascript:alert(1)' },
      { id: 'till', lang: 'fr', url: 'https://cdn.example/video.mp4' },   // another server: the site's rules would block it
      { id: 'till', lang: 'fr', url: 42 },
      { id: ['till'], lang: 'fr', file: 'a.mp4' },
      'till.mp4', null, 7, [],
    ]
    expect(readManifest({ videos: bad }).videos).toEqual([])
    // A wrong length or title is dropped, the video is kept.
    const [v] = readManifest({ videos: [{ id: 'till', lang: 'fr', file: 'a.mp4', seconds: -3, title: 'x'.repeat(200) }] }).videos
    expect(v).toEqual({ id: 'till', lang: 'fr', kind: 'file', src: 'videos/a.mp4', type: 'video/mp4' })
    // Control characters and direction marks never reach the screen.
    expect(readManifest({ videos: [{ id: 'till', lang: 'fr', file: 'a.mp4', title: 'Vendre‮\n vite' }] }).videos[0].title).toBe('Vendre vite')
  })

  it('never throws on a broken file, and keeps the first video of a screen and language', () => {
    for (const raw of [null, undefined, 'text', 12, [], { videos: 'all' }, { videos: null }]) expect(readManifest(raw)).toEqual(EMPTY_MANIFEST)
    const m = readManifest({ videos: [
      { id: 'till', lang: 'fr', file: 'first.mp4' }, { id: 'till', lang: 'fr', file: 'second.mp4' }, { id: 'unknown', lang: 'fr', file: 'x.mp4' },
      { id: 'till', lang: 'ar', file: 'ar.mp4' },
    ] })
    expect(m.videos.map((v) => v.kind === 'file' && v.src)).toEqual(['videos/first.mp4', 'videos/ar.mp4'])
    expect(readManifest({ videos: Array.from({ length: 5000 }, () => ({ id: 'till', lang: 'fr', file: 'a.mp4' })) }).videos).toHaveLength(1)
  })

  it('reads the YouTube link forms the seller may copy, and plays them only from youtube-nocookie.com', () => {
    for (const link of ['https://youtu.be/AbCdEfGhIjK', 'https://www.youtube.com/watch?v=AbCdEfGhIjK&t=3', 'https://m.youtube.com/watch?v=AbCdEfGhIjK',
      'https://youtube.com/shorts/AbCdEfGhIjK', 'https://www.youtube.com/embed/AbCdEfGhIjK', 'https://www.youtube-nocookie.com/embed/AbCdEfGhIjK']) {
      expect(youtubeId(link), link).toBe('AbCdEfGhIjK')
    }
    expect(youtubeId('https://www.youtube.com/playlist?list=PL123')).toBeNull()
    expect(youtubeId('not a link')).toBeNull()
    expect(youtubeWatch('AbCdEfGhIjK')).toBe('https://www.youtube.com/watch?v=AbCdEfGhIjK')
    expect(new URL(youtubeEmbed('AbCdEfGhIjK')).host).toBe('www.youtube-nocookie.com')
  })

  it('tries Darija first, then the person’s language, then French', () => {
    expect(langOrder('fr')).toEqual(['darija', 'fr', 'ar', 'en'])
    expect(langOrder('ar')).toEqual(['darija', 'ar', 'fr', 'en'])
    expect(langOrder('en')).toEqual(['darija', 'en', 'fr', 'ar'])
    const all = readManifest({ videos: ['en', 'ar', 'fr', 'darija'].map((lang) => ({ id: 'till', lang, file: `till.${lang}.mp4` })) })
    expect(pickVideo(all, 'till', 'en')?.lang).toBe('darija')
    const noDarija = readManifest({ videos: ['en', 'ar', 'fr'].map((lang) => ({ id: 'till', lang, file: `till.${lang}.mp4` })) })
    expect(pickVideo(noDarija, 'till', 'en')?.lang).toBe('en')
    expect(pickVideo(noDarija, 'till', 'ar')?.lang).toBe('ar')
    expect(videosFor(noDarija, 'till', 'ar').map((v) => v.lang)).toEqual(['ar', 'fr', 'en'])
    const frOnly = readManifest({ videos: [{ id: 'till', lang: 'fr', file: 'f.mp4' }, { id: 'till', lang: 'en', file: 'e.mp4' }] })
    expect(pickVideo(frOnly, 'till', 'ar')?.lang).toBe('fr')
    expect(pickVideo(frOnly, 'till.pay', 'fr')).toBeNull()                 // another screen: steps only
    expect(pickVideo(EMPTY_MANIFEST, 'till', 'fr')).toBeNull()
  })

  it('ships no video file: the demo and a new shop show the steps alone', () => {
    const files = readdirSync(join(root, 'public', 'videos'))
    expect(files).toEqual(['videos.json'])
    const demo = readFileSync(join(root, 'src', 'lib', 'demo.ts'), 'utf8')
    expect(demo).not.toMatch(/\.(mp4|webm)\b/)
  })

  it('ships an empty list for the shops, which the reader accepts', () => {
    const shipped = JSON.parse(readFileSync(join(root, 'public', 'videos', 'videos.json'), 'utf8'))
    expect(readManifest(shipped)).toEqual(EMPTY_MANIFEST)
    expect(shipped.videos).toEqual([])
  })

  it('shows lengths as minutes and seconds', () => {
    expect(clock(8)).toBe('0:08')
    expect(clock(62)).toBe('1:02')
    expect(clock(90)).toBe('1:30')
  })
})

describe('reading the manifest from the shop’s site', () => {
  afterEach(() => { vi.unstubAllGlobals(); forgetManifest() })
  const answer = (body: string, status = 200) => vi.fn(async () => new Response(body, { status }))

  it('reads it once for a few minutes, fresh from the network', async () => {
    const fetch = answer(JSON.stringify({ videos: [{ id: 'till', lang: 'fr', file: 'a.mp4' }] }))
    vi.stubGlobal('fetch', fetch)
    vi.stubGlobal('location', { href: 'https://shop.example/hri/' })
    const t0 = Date.now()
    expect((await loadManifest(t0)).videos).toHaveLength(1)
    expect((await loadManifest(t0 + 60_000)).videos).toHaveLength(1)
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0] as unknown as [URL, RequestInit]
    expect(String(url)).toBe('https://shop.example/hri/videos/videos.json')
    expect(init.cache).toBe('no-cache')
    await loadManifest(t0 + 11 * 60_000)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('gives no videos, without breaking, for a missing, broken or huge file, and asks again after a network failure', async () => {
    vi.stubGlobal('location', { href: 'https://shop.example/' })
    for (const f of [answer('', 404), answer('{ not json'), answer(JSON.stringify({ videos: [], pad: 'x'.repeat(600_000) }))]) {
      forgetManifest()
      vi.stubGlobal('fetch', f)
      expect(await loadManifest()).toEqual(EMPTY_MANIFEST)
    }
    forgetManifest()
    const down = vi.fn(async () => { throw new TypeError('offline') })
    vi.stubGlobal('fetch', down)
    expect(await loadManifest()).toEqual(EMPTY_MANIFEST)
    expect(await loadManifest()).toEqual(EMPTY_MANIFEST)
    expect(down).toHaveBeenCalledTimes(2)
  })
})

describe('the help topics', () => {
  it('have stable, unique ids, and 3 to 6 steps each', () => {
    expect(new Set(HELP_IDS).size).toBe(HELP_IDS.length)
    for (const h of HELP_TOPICS) {
      expect(h.id, h.id).toMatch(/^[a-z]+(\.[a-z]+)?$/)
      expect(h.steps, h.id).toBeGreaterThanOrEqual(3)
      expect(h.steps, h.id).toBeLessThanOrEqual(6)
      expect(h.where.length, h.id).toBeGreaterThan(3)
    }
    expect(isHelpId('till.pay')).toBe(true)
    expect(isHelpId('till.nothing')).toBe(false)
    expect(isHelpId(3)).toBe(false)
  })

  it('each have a title and their steps in French, Arabic and English, and no step more', () => {
    const bad: string[] = []
    for (const id of HELP_IDS) {
      const k = helpKeys(id)
      for (const key of [k.title, ...k.steps]) {
        const row = DICT[key]
        if (!row) { bad.push(`${key}: missing`); continue }
        if (row.some((s) => s.trim().length < 2)) bad.push(`${key}: a language is empty`)
        if (!/[؀-ۿ]/.test(row[1])) bad.push(`${key}: no Arabic`)
        if (/\{[a-z_]+\}/.test(row.join(' '))) bad.push(`${key}: a blank to fill`)
        if (row.some((s) => s.length > 140)) bad.push(`${key}: too long to read at a glance`)
      }
      if (DICT[`help.${id}.s${k.steps.length + 1}`]) bad.push(`${id}: more steps written than counted`)
    }
    expect(bad).toEqual([])
    // Every help.<topic>.* text belongs to a topic.
    const owned = new Set(HELP_IDS.flatMap((id) => { const k = helpKeys(id); return [k.title, ...k.steps] }))
    const loose = Object.keys(HELP).filter((key) => /^help\.[a-z]+(\.[a-z]+)?\.(title|s\d)$/.test(key) && !owned.has(key))
    expect(loose).toEqual([])
  })

  it('are each shown by a screen, and every button names a real topic', () => {
    const sources = [...walk(join(root, 'src', 'screens')), join(root, 'src', 'App.tsx')].filter((f) => /\.tsx?$/.test(f))
    const code = sources.map((f) => readFileSync(f, 'utf8')).join('\n')
    expect(code).toContain('<HelpButton')
    // A literal id in a button, or in a screen's table of tab → topic.
    const named = new Set([
      ...[...code.matchAll(/<HelpButton id="([a-z.]+)"/g)].map((m) => m[1]),
      ...[...code.matchAll(/<HelpButton id=\{[^}]*\}/g)].flatMap((m) => [...m[0].matchAll(/[?:]\s*'([a-z.]+)'/g)].map((x) => x[1])),
      ...[...code.matchAll(/HELP_OF: Record<[^>]+> = \{([^}]+)\}/g)].flatMap((m) => [...m[1].matchAll(/: '([a-z.]+)'/g)].map((x) => x[1])),
    ])
    expect([...named].filter((id) => !isHelpId(id))).toEqual([])
    expect(HELP_IDS.filter((id) => !named.has(id))).toEqual([])
  })
})

// ───────── The service worker (public/sw.js), run in a small fake of the browser ─────────
type Kept = Map<string, Response>
function fakeWorker(opts: { files?: Record<string, number>; online?: boolean; type?: string } = {}) {
  const stores = new Map<string, Kept>()
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map())
    const box = stores.get(name)!
    const key = (r: Request | string) => { const u = new URL(typeof r === 'string' ? r : r.url); return u.origin + u.pathname }
    return {
      match: async (r: Request | string) => box.get(key(r))?.clone(),
      put: async (r: Request | string, res: Response) => { const k = key(r); const body = await res.arrayBuffer(); box.delete(k); box.set(k, new Response(body, { status: res.status, headers: res.headers })) },
      keys: async () => [...box.keys()].map((u) => new Request(u)),
      delete: async (r: Request | string) => box.delete(key(r)),
      add: async () => {}, addAll: async () => {},
    }
  }
  const caches = { open, keys: async () => [...stores.keys()], delete: async (n: string) => stores.delete(n) }
  const files = opts.files ?? { '/videos/till.mp4': 1000 }
  const calls: Array<{ url: string; range: string | null }> = []
  let online = opts.online ?? true
  let manifest = '{"videos":[]}'
  const fetch = vi.fn(async (input: Request | string) => {
    const req = typeof input === 'string' ? new Request(input) : input
    const path = new URL(req.url).pathname
    calls.push({ url: path, range: req.headers.get('range') })
    if (!online) throw new TypeError('offline')
    if (path === '/videos/videos.json') return new Response(manifest, { headers: { 'Content-Type': 'application/json' } })
    const size = files[path]
    if (size === undefined) return new Response('no', { status: 404 })
    const bytes = new Uint8Array(size).map((_, i) => i % 251)
    const range = req.headers.get('range')
    if (range) return new Response(bytes.slice(0, 10), { status: 206, headers: { 'Content-Type': opts.type ?? 'video/mp4', 'Content-Range': `bytes 0-9/${size}` } })
    return new Response(bytes, { headers: { 'Content-Type': opts.type ?? 'video/mp4', 'Content-Length': String(size) } })
  })
  const listeners: Record<string, (e: any) => void> = {}
  const self = {
    registration: { scope: 'https://shop.example/' },
    addEventListener: (name: string, fn: (e: any) => void) => { listeners[name] = fn },
    skipWaiting: () => {}, clients: { claim: async () => {} },
  }
  const code = readFileSync(join(root, 'public', 'sw.js'), 'utf8')
  runInNewContext(code, { self, caches, fetch, Request, Response, Headers, URL, Blob, Promise, Number, String, Math, console })
  /** Sends one request through the worker, as the page's player would, and waits for what it keeps. */
  const get = async (path: string, range?: string) => {
    let answer: Promise<Response> | null = null
    const later: Array<Promise<unknown>> = []
    const request = new Request(`https://shop.example${path}`, range ? { headers: { Range: range } } : {})
    listeners.fetch({ request, respondWith: (p: Promise<Response>) => { answer = p }, waitUntil: (p: Promise<unknown>) => { later.push(p) } })
    if (!answer) return null
    const res: Response = await answer
    const body = res.type === 'error' ? null : new Uint8Array(await res.arrayBuffer())
    await Promise.all(later)
    return { res, body }
  }
  const kept = () => [...(stores.get('hrivideos-1')?.keys() ?? [])].map((u) => new URL(u).pathname)
  return { get, kept, calls, stores, listeners, setOnline: (v: boolean) => { online = v }, setManifest: (m: string) => { manifest = m }, caches }
}

describe('the service worker and the help videos', () => {
  it('keeps a video once it was played from its start, then serves any part of it with no internet', async () => {
    const w = fakeWorker({ files: { '/videos/till.mp4': 1000 } })
    expect(w.kept()).toEqual([])                                        // nothing kept at install
    const first = (await w.get('/videos/till.mp4', 'bytes=0-'))!
    expect(first.res.status).toBe(206)
    expect(first.res.headers.get('content-range')).toBe('bytes 0-999/1000')
    expect(first.body!.length).toBe(1000)
    expect(w.calls).toEqual([{ url: '/videos/till.mp4', range: null }])   // one download only, the whole file
    expect(w.kept()).toEqual(['/videos/till.mp4'])
    w.setOnline(false)
    const mid = (await w.get('/videos/till.mp4', 'bytes=100-109'))!
    expect(mid.res.status).toBe(206)
    expect(mid.res.headers.get('content-range')).toBe('bytes 100-109/1000')
    expect([...mid.body!]).toEqual(Array.from({ length: 10 }, (_, i) => (100 + i) % 251))
    const tail = (await w.get('/videos/till.mp4', 'bytes=-5'))!
    expect(tail.res.headers.get('content-range')).toBe('bytes 995-999/1000')
    const open = (await w.get('/videos/till.mp4', 'bytes=990-'))!
    expect(open.body!.length).toBe(10)
    expect((await w.get('/videos/till.mp4', 'bytes=5000-'))!.res.status).toBe(416)
    expect((await w.get('/videos/till.mp4'))!.res.status).toBe(200)
    expect(w.calls).toHaveLength(1)
  })

  it('plays a later part of a video not kept from the network as it is, and keeps nothing', async () => {
    const w = fakeWorker()
    const r = (await w.get('/videos/till.mp4', 'bytes=500-'))!
    expect(r.res.status).toBe(206)
    expect(w.calls).toEqual([{ url: '/videos/till.mp4', range: 'bytes=500-' }])
    expect(w.kept()).toEqual([])
  })

  it('never keeps a file too big or that is not a video, and still plays it', async () => {
    const big = fakeWorker({ files: { '/videos/big.mp4': 41 * 1024 * 1024 } })
    const r = (await big.get('/videos/big.mp4', 'bytes=0-'))!
    expect(r.res.status).toBe(206)
    expect(big.calls.map((c) => c.range)).toEqual([null, 'bytes=0-'])
    expect(big.kept()).toEqual([])
    const html = fakeWorker({ type: 'text/html' })
    expect((await html.get('/videos/till.mp4'))!.res.status).toBe(200)
    expect(html.kept()).toEqual([])
  })

  it('fails cleanly offline for a video never played (the panel then says so)', async () => {
    const w = fakeWorker({ online: false })
    const r = (await w.get('/videos/till.mp4', 'bytes=0-'))!
    expect(r.res.type).toBe('error')
  })

  it('keeps at most 30 videos, dropping the oldest', async () => {
    const files = Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`/videos/v${i}.mp4`, 20]))
    const w = fakeWorker({ files })
    for (let i = 0; i < 31; i++) await w.get(`/videos/v${i}.mp4`)
    expect(w.kept()).toHaveLength(30)
    expect(w.kept()).not.toContain('/videos/v0.mp4')
    expect(w.kept()).toContain('/videos/v30.mp4')
  })

  it('takes the list fresh when online, the last copy when offline', async () => {
    const w = fakeWorker()
    w.setManifest('{"videos":[{"id":"till","lang":"fr","file":"till.mp4"}]}')
    const online = (await w.get('/videos/videos.json'))!
    expect(new TextDecoder().decode(online.body!)).toContain('till.mp4')
    w.setOnline(false)
    const offline = (await w.get('/videos/videos.json'))!
    expect(offline.res.status).toBe(200)
    expect(new TextDecoder().decode(offline.body!)).toContain('till.mp4')
  })

  it('keeps the videos when a new version empties the old caches', async () => {
    const w = fakeWorker()
    await w.get('/videos/till.mp4')
    await w.caches.open('hri-oldbuild')
    const later: Array<Promise<unknown>> = []
    w.listeners.activate({ waitUntil: (p: Promise<unknown>) => { later.push(p) } })
    await Promise.all(later)
    expect([...w.stores.keys()]).toContain('hrivideos-1')
    expect([...w.stores.keys()]).not.toContain('hri-oldbuild')
  })

  it('never lists the videos among the files kept at install', () => {
    const plugin = (viteConfig as { plugins: unknown[] }).plugins.flat().find((p: any) => p?.name === 'hri-service-worker-files') as any
    const dir = mkdtempSync(join(tmpdir(), 'hri-sw-videos-'))
    mkdirSync(join(dir, 'dist'))
    writeFileSync(join(dir, 'dist', 'sw.js'), readFileSync(join(root, 'public', 'sw.js'), 'utf8'))
    plugin.configResolved({ root: dir, build: { outDir: 'dist' } })
    plugin.generateBundle({}, { 'assets/index-a.js': {}, 'videos/videos.json': {}, 'videos/till.pay.darija.mp4': {} })
    plugin.closeBundle()
    const out = readFileSync(join(dir, 'dist', 'sw.js'), 'utf8')
    expect(JSON.parse(/const FILES = (\[.*\])/.exec(out)![1])).toEqual(['./assets/index-a.js'])
    expect(out).not.toMatch(/const SHELL = \[[^\]]*videos/)
  })
})
