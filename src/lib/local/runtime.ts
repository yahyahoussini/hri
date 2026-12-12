// What the frame and the settings screens need to know about how the program runs:
// the settings file, the shop kept on this computer (local mode), the demo when it was
// opened, and what the browser offers (network, install, a new version waiting).
// One small store, followed by the screens with useRuntime().
import { useSyncExternalStore } from 'react'
import type { Config } from '../config'
import type { Demo } from '../demo'
import type { LocalShop } from './shop'

/** The browser's "install this program" offer (Chrome, Edge). */
export interface InstallPrompt { prompt: () => Promise<void>; userChoice?: Promise<{ outcome: string }> }

export interface Runtime {
  config: Config | null
  /** The shop kept on this computer (local mode), whether or not the demo is open on top of it. */
  shop: LocalShop | null
  /** The demo shop, when the program runs as the demo or when it was opened from the welcome screen. */
  demo: Demo | null
  online: boolean
  install: InstallPrompt | null
  /** Set when a new version of the program is ready: calling it switches to it and reloads. */
  update: (() => void) | null
  /** Set while the demonstration is open as practice over a real shop: calling it goes back to the shop's sign-in. */
  practice: (() => void) | null
}

export const runtime: Runtime = {
  config: null, shop: null, demo: null,
  online: typeof navigator === 'undefined' || navigator.onLine !== false,
  install: null, update: null, practice: null,
}

let version = 0
const listeners = new Set<() => void>()
let unfollow: (() => void) | null = null

/** Tells every screen that follows the runtime that something changed. */
export function touch(): void {
  version += 1
  for (const fn of listeners) fn()
}

/** Changes the runtime and tells the screens. Following the local shop's own changes too. */
export function setRuntime(patch: Partial<Runtime>): void {
  Object.assign(runtime, patch)
  if ('shop' in patch) {
    unfollow?.()
    unfollow = patch.shop ? patch.shop.subscribe(touch) : null
  }
  touch()
}

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
const snapshot = () => version

/** Re-renders the calling screen whenever the runtime (or the local shop) changes. */
export function useRuntime(): Runtime {
  useSyncExternalStore(subscribe, snapshot, snapshot)
  return runtime
}

// The network and the install offer are known from the first moment, before any screen exists.
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => setRuntime({ online: true }))
  window.addEventListener('offline', () => setRuntime({ online: false }))
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    setRuntime({ install: e as unknown as InstallPrompt })
  })
  window.addEventListener('appinstalled', () => setRuntime({ install: null }))
}

/** The day this installation got its shop: until a first backup exists, the "no recent backup" bar counts from it. */
export const SINCE_KEY = 'hri.since'
