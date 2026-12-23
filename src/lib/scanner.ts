// A barcode scanner plugged in by USB (or paired by Bluetooth) behaves like a very fast
// keyboard: it types the digits of the code printed on the product, then presses Enter.
// This hook tells that burst from a person typing, wherever the cursor is, so a screen
// can react to a scan without the cashier clicking into a field first.
import { useEffect, useRef, useSyncExternalStore } from 'react'

export interface ScannerOptions {
  /** Switch the listening off (a dialog is open, another screen owns the scanner…). Default: on. */
  enabled?: boolean
  /** Shortest code taken for a scan. Default 4. */
  minLength?: number
  /** Longest gap between two keys of one scan, in ms. A person types slower than this. Default 45. */
  maxGap?: number
  /** A gap longer than this always ends a burst (a few late keys below it are forgiven). Default 250. */
  hardGap?: number
}

/** Keeps only what a product code can hold, so a stray space or line feed never breaks a match. */
export function cleanCode(text: string): string {
  return text.replace(/[^0-9A-Za-z\-_.]/g, '').slice(0, 64)
}

/** The checksum digit of an EAN-13 / EAN-8 / UPC-A code is right. Other lengths are not judged. */
export function validEan(code: string): boolean {
  if (!/^(\d{8}|\d{12}|\d{13})$/.test(code)) return false
  const digits = [...code].map(Number)
  const check = digits.pop()!
  const sum = digits.reverse().reduce((s, d, i) => s + d * (i % 2 === 0 ? 3 : 1), 0)
  return (10 - (sum % 10)) % 10 === check
}

/**
 * Feeds key presses to a small state machine; returns the scanned code when a burst ends with Enter.
 * Kept apart from the hook so it can be tested without a browser.
 *
 * A scanner sends its keys a few milliseconds apart. On a slow, busy shop computer one or two keys of a
 * scan may still arrive late (the system was busy for a moment), so a burst may hold a few "hiccups":
 * gaps longer than `maxGap` but shorter than `hardGap`, about one for every six keys. A person never
 * types most of a code faster than `maxGap` between keys, so the rule still tells them apart. A gap
 * longer than `hardGap` always starts afresh, and a slow key before the burst is dropped.
 */
/** Which keyboard mix-up a scan showed, if any. */
export type ScanLayout = 'us_shift' | 'azerty' | 'arabic' | null

// A scanner types keys, not characters: the computer's keyboard layout decides what they become.
// Scanner set to French (AZERTY), computer in English: the digits come with Shift, "!@#$%^&*()".
const US_SHIFTED = '!@#$%^&*()'
// Scanner in English (the factory setting), computer in French AZERTY: the digit row without Shift, "&é"'(-è_çà".
const AZERTY_ROW = '&é"\'(-è_çà'
const DIGITS = '1234567890'
const ARABIC_DIGITS = /[٠-٩۰-۹]/g

/**
 * Reads the digits a scanner meant, whatever the keyboard layouts did to them: Arabic-Indic digits
 * (a computer in Arabic), the shifted row of an English keyboard, or the AZERTY digit row.
 * A code that is already plain is returned as it is.
 */
export function readLayout(raw: string): { code: string; layout: ScanLayout } {
  let text = raw
  let layout: ScanLayout = null
  if (text.search(ARABIC_DIGITS) >= 0) {
    text = text.replace(ARABIC_DIGITS, (d) => String((d.charCodeAt(0) - (d.charCodeAt(0) >= 0x06f0 ? 0x06f0 : 0x0660))))
    layout = 'arabic'
  }
  const map = (from: string) => [...text].map((c) => (from.includes(c) ? DIGITS[from.indexOf(c)] : c)).join('')
  const fits = (from: string, marks: RegExp) => marks.test(text) && [...text].every((c) => /\d/.test(c) || from.includes(c))
  const us = fits(US_SHIFTED, /[!@#$%^&*()]/)
  const fr = fits(AZERTY_ROW, /[&é"'(èçà]/)
  if (us && fr) {
    // Only "&", "(" and digits: both readings are possible; the one with a right check digit wins.
    const a = map(AZERTY_ROW), b = map(US_SHIFTED)
    return validEan(b) && !validEan(a) ? { code: b, layout: 'us_shift' } : { code: a, layout: 'azerty' }
  }
  if (us) return { code: map(US_SHIFTED), layout: 'us_shift' }
  if (fr) return { code: map(AZERTY_ROW), layout: 'azerty' }
  return { code: text, layout }
}

/** The keys that end a scan: Enter (a carriage return), or Tab for scanners set to send one. */
const END = new Set(['Enter', 'Tab'])
/** A second end key this soon after a scan (the line feed after a carriage return) belongs to the scan. */
const TRAILER_MS = 80

export function scanReader(opts: { minLength?: number; maxGap?: number; hardGap?: number } = {}) {
  const minLength = opts.minLength ?? 4
  const maxGap = opts.maxGap ?? 45
  const hardGap = Math.max(opts.hardGap ?? 250, maxGap * 2)
  let keys: string[] = []
  let times: number[] = []
  let lastScan = -Infinity
  const reset = () => { keys = []; times = [] }
  const reader = {
    /** The characters the last scan typed, before they were read (to take them back out of a field). */
    lastRaw: '',
    /** The keyboard mix-up the last scan showed. */
    lastLayout: null as ScanLayout,
    /** Give it every key with its time in ms. It answers with a code when a scan just ended, else null. */
    key(key: string, at: number): string | null {
      if (END.has(key)) {
        if (key === 'Tab' && !keys.length) return null
        const k = keys, ts = times
        reset()
        const raw = burstRaw(k, ts, at, { minLength, maxGap, hardGap })
        if (raw === null) return null
        const read = readLayout(raw)
        const code = cleanCode(read.code)
        if (code.length < minLength) return null
        reader.lastRaw = raw
        reader.lastLayout = read.layout
        lastScan = at
        return code
      }
      if (key.length !== 1) return null
      // A long silence starts afresh; so does a clock that went backwards (keys never come from the past).
      if (times.length && (at - times[times.length - 1] > hardGap || at < times[times.length - 1])) reset()
      keys.push(key)
      times.push(at)
      return null
    },
    /**
     * A key that only finishes the scan just read: the line feed after a carriage return (a second Enter,
     * or Ctrl+J), or a Tab after Enter. It must do nothing (no form sent, no browser shortcut).
     */
    trailer(key: string, at: number, ctrl = false): boolean {
      if (at - lastScan > TRAILER_MS || keys.length) return false
      return END.has(key) || (ctrl && (key === 'j' || key === 'J' || key === 'm' || key === 'M'))
    },
    /** The keys waiting for an end, and when the last came (for the set-up's test of a scanner that sends no Enter). */
    pending: () => ({ keys: [...keys], times: [...times] }),
    reset,
  }
  return reader
}

/**
 * Judges a burst of keys that just ended at `at`: the characters a scanner typed, else null.
 * Keys typed by hand just before the burst are dropped from the front; a few late keys are forgiven.
 */
export function burstRaw(k: string[], ts: number[], at: number, o: { minLength: number; maxGap: number; hardGap: number }): string | null {
  if (!k.length || at - ts[ts.length - 1] > o.hardGap) return null
  let from = 0
  while (k.length - from >= 2 && ts[from + 1] - ts[from] > o.maxGap) from++
  const code = k.slice(from).join('')
  if (code.length < o.minLength) return null
  let slow = 0
  for (let i = from + 1; i < ts.length; i++) if (ts[i] - ts[i - 1] > o.maxGap) slow++
  const allowed = Math.max(1, Math.floor((code.length - 1) / 6))
  return slow <= allowed ? code : null
}

/** What the set-up learns from one scan: the code, the key that ended it, and any keyboard mix-up. */
export interface ProbeResult { code: string; end: 'enter' | 'tab' | 'none'; layout: ScanLayout }

/**
 * The set-up's listener: like the till's, but it also notices a scanner that sends no end key
 * (the code arrives, then nothing). Call idle() a little after the last key to learn that.
 */
export function scanProbe(opts: { minLength?: number; maxGap?: number; hardGap?: number; quiet?: number } = {}) {
  const o = { minLength: opts.minLength ?? 4, maxGap: opts.maxGap ?? 45, hardGap: Math.max(opts.hardGap ?? 250, (opts.maxGap ?? 45) * 2) }
  const quiet = opts.quiet ?? 300
  const reader = scanReader(o)
  return {
    key(key: string, at: number): ProbeResult | null {
      const code = reader.key(key, at)
      return code ? { code, end: key === 'Tab' ? 'tab' : 'enter', layout: reader.lastLayout } : null
    },
    trailer: (key: string, at: number, ctrl = false) => reader.trailer(key, at, ctrl),
    /** After `quiet` ms with no key: a burst a scanner typed, with no end key. */
    idle(at: number): ProbeResult | null {
      const { keys, times } = reader.pending()
      if (!keys.length || at - times[times.length - 1] < quiet) return null
      reader.reset()
      // Judged as if the end had come right after the last key.
      const raw = burstRaw(keys, times, times[times.length - 1], o)
      if (raw === null) return null
      const read = readLayout(raw)
      const code = cleanCode(read.code)
      return code.length >= o.minLength ? { code, end: 'none', layout: read.layout } : null
    },
  }
}

// ───────── Who takes a scan now ─────────
// Every useScanner on the page is listed here, so that a code read another way (the camera, ui/CameraScan.tsx) goes
// to the very screen a hand scanner would reach: those switched on, in the order they were opened.
interface Listener { on: boolean; take: (code: string) => void }
const listeners = new Set<Listener>()
const watchers = new Set<() => void>()
let snapshot = { mounted: false, enabled: false }
function changed() {
  const next = { mounted: listeners.size > 0, enabled: [...listeners].some((l) => l.on) }
  if (next.mounted === snapshot.mounted && next.enabled === snapshot.enabled) return
  snapshot = next
  for (const w of [...watchers]) w()
}
/** Whether a screen that takes scans is open, and whether it takes them at this moment. */
export const scanListeners = () => snapshot
const watch = (w: () => void) => { watchers.add(w); return () => { watchers.delete(w) } }
export const useScanListeners = () => useSyncExternalStore(watch, scanListeners, scanListeners)

/** Hands a code to whoever takes scans now. False when nobody does, or when it is no code. */
export function sendScan(raw: string): boolean {
  const code = cleanCode(raw)
  const now = [...listeners].filter((l) => l.on)
  if (code.length < 4 || !now.length) return false
  for (const l of now) l.take(code)
  return true
}

/**
 * Calls onScan(code) when a scanner types a code and Enter (or Tab) anywhere on the page.
 * When the burst landed in a text field, the field's own Enter handling still runs first;
 * give the field data-scan="own" to keep the scan for that field alone.
 */
export function useScanner(onScan: (code: string) => void, options: ScannerOptions = {}) {
  const { enabled = true, minLength, maxGap, hardGap } = options
  const handler = useRef(onScan)
  handler.current = onScan
  useEffect(() => {
    const me: Listener = { on: enabled, take: (code) => handler.current(code) }
    listeners.add(me)
    changed()
    return () => { listeners.delete(me); queueMicrotask(changed) }
  }, [enabled])
  useEffect(() => {
    if (!enabled) return
    const reader = scanReader({ minLength, maxGap, hardGap })
    const onKey = (e: KeyboardEvent) => {
      const at = e.timeStamp || Date.now()
      if (reader.trailer(e.key, at, e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); return }
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (target?.closest?.('[data-scan="own"]')) return
      const code = reader.key(e.key, at)
      if (code) {
        // The burst may have been typed into a field: take the scanned characters back out of it.
        const raw = reader.lastRaw
        if (target instanceof HTMLInputElement && target.type !== 'password' && raw && target.value.endsWith(raw) && target.dataset.scan !== 'keep') {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
          setter?.call(target, target.value.slice(0, -raw.length))
          target.dispatchEvent(new Event('input', { bubbles: true }))
        }
        e.preventDefault()
        handler.current(code)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [enabled, minLength, maxGap, hardGap])
}
