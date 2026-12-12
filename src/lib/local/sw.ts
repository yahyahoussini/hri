// Registers the service worker (public/sw.js) that keeps the program for working offline, and
// tells the frame when a new version is waiting, so the person can switch to it with one tap.
import { setRuntime } from './runtime'

export function registerServiceWorker(): void {
  const nav = typeof navigator === 'undefined' ? null : navigator
  if (!nav?.serviceWorker || !window.isSecureContext) return
  let reloading = false
  nav.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return
    reloading = true
    window.location.reload()
  })
  const offer = (waiting: ServiceWorker) => setRuntime({ update: () => waiting.postMessage('hri:skip-waiting') })
  window.addEventListener('load', () => {
    nav.serviceWorker.register('./sw.js', { scope: './' }).then((reg) => {
      // A version already waiting from an earlier visit.
      if (reg.waiting && nav.serviceWorker.controller) offer(reg.waiting)
      reg.addEventListener('updatefound', () => {
        const next = reg.installing
        next?.addEventListener('statechange', () => {
          // The first install has nothing to replace; later ones wait for the person's tap.
          if (next.state === 'installed' && nav.serviceWorker.controller) offer(next)
        })
      })
      // The shop's computer may stay open for days: look for a new version every few hours.
      setInterval(() => { void reg.update().catch(() => { /* offline */ }) }, 6 * 3_600_000)
    }).catch(() => { /* the program still works online without it */ })
  })
}
