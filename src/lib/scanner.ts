// A barcode scanner plugged in by USB (or paired by Bluetooth) behaves like a very fast
// keyboard: it types the digits of the code printed on the product, then presses Enter.
// This hook tells that burst from a person typing, wherever the cursor is, so a screen
// can react to a scan without the cashier clicking into a field first.
import { useEffect, useRef } from 'react'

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
export function scanReader(opts: { minLength?: number; maxGap?: number; hardGap?: number } = {}) {
  const minLength = opts.minLength ?? 4
  const maxGap = opts.maxGap ?? 45
  const hardGap = Math.max(opts.hardGap ?? 250, maxGap * 2)
  let keys: string[] = []
  let times: number[] = []
  const reset = () => { keys = []; times = [] }
  return {
    /** Give it every key with its time in ms. It answers with a code when a scan just ended, else null. */
    key(key: string, at: number): string | null {
      if (key === 'Enter') {
        const k = keys, ts = times
        reset()
        return burstCode(k, ts, at, { minLength, maxGap, hardGap })
      }
      if (key.length !== 1) return null
      if (times.length && at - times[times.length - 1] > hardGap) reset()
      keys.push(key)
      times.push(at)
      return null
    },
    /** The keys waiting for an end, and when the last came (for the set-up's test of a scanner that sends no Enter). */
    pending: () => ({ keys: [...keys], times: [...times] }),
    reset,
  }
}

/**
 * Judges a burst of keys that just ended at `at`: the code when a scanner typed it, else null.
 * Keys typed by hand just before the burst are dropped from the front; a few late keys are forgiven.
 */
export function burstCode(k: string[], ts: number[], at: number, o: { minLength: number; maxGap: number; hardGap: number }): string | null {
  if (!k.length || at - ts[ts.length - 1] > o.hardGap) return null
  let from = 0
  while (k.length - from >= 2 && ts[from + 1] - ts[from] > o.maxGap) from++
  const code = k.slice(from).join('')
  if (code.length < o.minLength) return null
  let slow = 0
  for (let i = from + 1; i < ts.length; i++) if (ts[i] - ts[i - 1] > o.maxGap) slow++
  const allowed = Math.max(1, Math.floor((code.length - 1) / 6))
  return slow <= allowed ? cleanCode(code) : null
}

/** What the set-up learns from one scan: the code, and whether the scanner ended it with Enter. */
export interface ProbeResult { code: string; end: 'enter' | 'none' }

/**
 * The set-up's listener: like the till's, but it also notices a scanner that sends no Enter at the end
 * (the code arrives, then nothing). Call idle() a little after the last key to learn that.
 */
export function scanProbe(opts: { minLength?: number; maxGap?: number; hardGap?: number; quiet?: number } = {}) {
  const o = { minLength: opts.minLength ?? 4, maxGap: opts.maxGap ?? 45, hardGap: Math.max(opts.hardGap ?? 250, (opts.maxGap ?? 45) * 2) }
  const quiet = opts.quiet ?? 300
  const reader = scanReader(o)
  return {
    key(key: string, at: number): ProbeResult | null {
      const code = reader.key(key, at)
      return code ? { code, end: 'enter' } : null
    },
    /** After `quiet` ms with no key: a burst a scanner typed, with no end key. */
    idle(at: number): ProbeResult | null {
      const { keys, times } = reader.pending()
      if (!keys.length || at - times[times.length - 1] < quiet) return null
      reader.reset()
      // Judged as if the end had come right after the last key.
      const code = burstCode(keys, times, times[times.length - 1], o)
      return code ? { code, end: 'none' } : null
    },
  }
}

/**
 * Calls onScan(code) when a scanner types a code and Enter anywhere on the page.
 * When the burst landed in a text field, the field's own Enter handling still runs first;
 * give the field data-scan="own" to keep the scan for that field alone.
 */
export function useScanner(onScan: (code: string) => void, options: ScannerOptions = {}) {
  const { enabled = true, minLength, maxGap, hardGap } = options
  const handler = useRef(onScan)
  handler.current = onScan
  useEffect(() => {
    if (!enabled) return
    const reader = scanReader({ minLength, maxGap, hardGap })
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (target?.closest?.('[data-scan="own"]')) return
      const code = reader.key(e.key, e.timeStamp || Date.now())
      if (code) {
        // The burst may have been typed into a field: take the scanned characters back out of it.
        if (target instanceof HTMLInputElement && target.type !== 'password' && target.value.endsWith(code) && target.dataset.scan !== 'keep') {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
          setter?.call(target, target.value.slice(0, -code.length))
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
