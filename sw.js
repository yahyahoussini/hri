// HRI's service worker: keeps the program's own files on the shop's computer so that it starts
// with no internet after the first visit, and hands over to a new version only when the person
// asks (the page shows "new version available, reload").
//
// Written by hand. At build time (vite.config.ts) two marks below are filled in: the build's id
// and the list of the program's files (scripts, styles, fonts, the database engine's .wasm and
// .data files). In development they stay empty and the page does not register this worker.
//
// Never kept: hri-config.json and hri-licences.txt. Both must come fresh from the seller when
// there is internet; with none the program uses what it remembered itself.
//
// The help videos (videos/, see docs/videos.md) are never part of the install: a video is kept, in
// a cache of its own that survives new versions, only once it was played, so that it plays again
// with no internet. Their list (videos/videos.json) comes fresh when there is internet, else from
// the copy kept the last time.
const BUILD = "44682f05c1f75c88"
const FILES = ["./assets/__vite-browser-external-BpfYt9yh.js","./assets/alexandria-arabic-wght-normal-BMWQQIfH.woff2","./assets/alexandria-latin-ext-wght-normal-CJ9LaFMc.woff2","./assets/alexandria-latin-wght-normal-9GNYQ01K.woff2","./assets/alexandria-vietnamese-wght-normal-DvU6pLYV.woff2","./assets/cloud-D6D3qMFB.js","./assets/demo-DE8tQEWv.js","./assets/dm-sans-latin-ext-wght-normal-BOFOeGcA.woff2","./assets/dm-sans-latin-wght-normal-Xz1IZZA0.woff2","./assets/guard-GEg85Nhg.js","./assets/index-BV5MXt1O.js","./assets/index-BWMhLzxU.css","./assets/initdb-D0Jz49v4.wasm","./assets/memfs2opfs-CCrPhbTn.js","./assets/nodefs-BAyX97hP.js","./assets/opfs-ahp-DfVOvd1B.js","./assets/pglite-BFNLEMlP.wasm","./assets/pglite-Nhgtrg8E.data"]
const CACHE = `hri-${BUILD}`
const SHELL = ['./', './index.html', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png']
const NEVER = /\/(hri-config\.json|hri-licences\.txt)$/
const scope = new URL(self.registration.scope)
const VIDEOS = 'hrivideos-1'                                     // not "hri-…": a new version does not empty it
const VIDEO_FILE = /\/videos\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.(mp4|webm)$/i
const VIDEO_LIST = /\/videos\/videos\.json$/
const VIDEO_MAX_BYTES = 40 * 1024 * 1024                          // a bigger file plays from the network only
const VIDEO_MAX_KEPT = 30                                         // the oldest kept video goes first

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE)
    // The page itself must be kept, or the program could not start offline: let the install fail without it.
    await cache.addAll(['./index.html'])
    await Promise.all([...SHELL, ...FILES].map((f) => cache.add(new Request(f, { cache: 'reload' })).catch(() => { /* fetched again when used */ })))
  })())
  // No skipWaiting here: the open pages keep the version they started with until the person reloads.
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('hri-') && name !== CACHE) await caches.delete(name)
    await self.clients.claim()
  })())
})

self.addEventListener('message', (event) => {
  if (event.data === 'hri:skip-waiting') self.skipWaiting()
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return
  if (NEVER.test(url.pathname)) return                       // straight to the network, never kept
  if (VIDEO_LIST.test(url.pathname)) { event.respondWith(videoList(req, url)); return }
  if (VIDEO_FILE.test(url.pathname)) { event.respondWith(videoFile(event, req, url)); return }
  event.respondWith((async () => {
    const cache = await caches.open(CACHE)
    // Opening the program: always the page of this version, so that it matches the files kept with it.
    if (req.mode === 'navigate') {
      const page = (await cache.match('./index.html')) ?? (await cache.match('./'))
      if (page) return page
      return fetch(req)
    }
    const kept = await cache.match(req, { ignoreSearch: true })
    if (kept) return kept
    const res = await fetch(req)
    // Files of this program not listed at build time (none expected) are kept the first time they are used.
    if (res.ok && res.type === 'basic') void cache.put(req, res.clone())
    return res
  })())
})

// ───────── Help videos ─────────
// The list: from the network when there is one (a copy is kept), else the copy.
async function videoList(req, url) {
  const key = url.origin + url.pathname
  const cache = await caches.open(VIDEOS)
  try {
    const res = await fetch(req)
    if (res.ok) await cache.put(key, res.clone())
    return res
  } catch {
    return (await cache.match(key)) ?? Response.error()
  }
}

// A video: from the copy when it was kept (the part the player asks for), else from the network.
// Played from its start, the whole file is fetched once: the player gets it as it arrives and a
// copy is kept. A later part of a file not kept yet (the person jumped ahead) is asked as it is.
async function videoFile(event, req, url) {
  const key = url.origin + url.pathname
  const range = req.headers.get('range')
  const cache = await caches.open(VIDEOS)
  const kept = await cache.match(key)
  if (kept) return range ? part(kept, range) : kept
  if (range && !/^bytes=0-\s*$/i.test(range)) return fetch(req)
  let res
  try { res = await fetch(key, { credentials: 'same-origin' }) } catch { return Response.error() }
  const size = Number(res.headers.get('content-length'))
  const type = res.headers.get('content-type') ?? ''
  const keepable = res.status === 200 && Number.isInteger(size) && size > 0 && size <= VIDEO_MAX_BYTES && /^(video\/|application\/octet-stream)/i.test(type)
  if (!keepable) {
    if (!range) return res
    void res.body?.cancel().catch(() => {})
    return fetch(req)
  }
  event.waitUntil(keepVideo(cache, key, res.clone(), size))
  if (!range) return res
  return new Response(res.body, {
    status: 206,
    headers: { 'Content-Type': type, 'Content-Length': String(size), 'Content-Range': `bytes 0-${size - 1}/${size}`, 'Accept-Ranges': 'bytes' },
  })
}

async function keepVideo(cache, key, res, size) {
  try {
    const blob = await res.blob()
    if (blob.size !== size) return                                // cut short: played from the network next time
    await cache.put(key, new Response(blob, { headers: { 'Content-Type': res.headers.get('content-type') ?? 'video/mp4', 'Content-Length': String(size) } }))
    const keys = await cache.keys()
    const files = keys.filter((k) => VIDEO_FILE.test(new URL(k.url).pathname))
    for (const old of files.slice(0, Math.max(0, files.length - VIDEO_MAX_KEPT))) await cache.delete(old)
  } catch { /* no room, or the network stopped: nothing kept */ }
}

// The part of a kept video the player asks for ("bytes=a-b", "bytes=a-" or "bytes=-n").
async function part(kept, range) {
  const blob = await kept.blob()
  const size = blob.size
  const m = /^bytes=(\d*)-(\d*)\s*$/i.exec(range)
  let start = NaN, end = NaN
  if (m && m[1] !== '') { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1) }
  else if (m && m[2] !== '') { start = Math.max(0, size - Number(m[2])); end = size - 1 }
  if (!(start >= 0) || !(end >= start) || start >= size) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
  }
  return new Response(blob.slice(start, end + 1), {
    status: 206,
    headers: {
      'Content-Type': kept.headers.get('content-type') ?? 'video/mp4', 'Content-Length': String(end - start + 1),
      'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes',
    },
  })
}
