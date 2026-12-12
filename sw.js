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
const BUILD = "0b97b0715e0112df"
const FILES = ["./assets/__vite-browser-external-ikbtDE2Z.js","./assets/alexandria-arabic-wght-normal-BMWQQIfH.woff2","./assets/alexandria-latin-ext-wght-normal-CJ9LaFMc.woff2","./assets/alexandria-latin-wght-normal-9GNYQ01K.woff2","./assets/alexandria-vietnamese-wght-normal-DvU6pLYV.woff2","./assets/cloud-DEebrf1S.js","./assets/demo-6FvFiS_E.js","./assets/dm-sans-latin-ext-wght-normal-BOFOeGcA.woff2","./assets/dm-sans-latin-wght-normal-Xz1IZZA0.woff2","./assets/guard-BFda2XnX.js","./assets/index-BivYu-7i.js","./assets/index-DZaf8ISo.css","./assets/initdb-D0Jz49v4.wasm","./assets/memfs2opfs-DMrfqMWW.js","./assets/nodefs-4K9VucxP.js","./assets/opfs-ahp-BlNWr9jq.js","./assets/pglite-BFNLEMlP.wasm","./assets/pglite-Nhgtrg8E.data"]
const CACHE = `hri-${BUILD}`
const SHELL = ['./', './index.html', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png']
const NEVER = /\/(hri-config\.json|hri-licences\.txt)$/
const scope = new URL(self.registration.scope)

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
