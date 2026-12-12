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
 */
export function scanReader(opts: { minLength?: number; maxGap?: number } = {}) {
  const minLength = opts.minLength ?? 4
  const maxGap = opts.maxGap ?? 45
  let buffer = ''
  let last = 0
  return {
    /** Give it every key with its time in ms. It answers with a code when a scan just ended, else null. */
    key(key: string, at: number): string | null {
      if (key === 'Enter') {
        const code = buffer
        const fast = at - last <= maxGap * 2
        buffer = ''
        last = 0
        return fast && code.length >= minLength ? cleanCode(code) : null
      }
      if (key.length !== 1) return null
      if (buffer && at - last > maxGap) buffer = ''
      buffer += key
      last = at
      return null
    },
    reset() { buffer = ''; last = 0 },
  }
}

/**
 * Calls onScan(code) when a scanner types a code and Enter anywhere on the page.
 * When the burst landed in a text field, the field's own Enter handling still runs first;
 * give the field data-scan="own" to keep the scan for that field alone.
 */
export function useScanner(onScan: (code: string) => void, options: ScannerOptions = {}) {
  const { enabled = true, minLength, maxGap } = options
  const handler = useRef(onScan)
  handler.current = onScan
  useEffect(() => {
    if (!enabled) return
    const reader = scanReader({ minLength, maxGap })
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
  }, [enabled, minLength, maxGap])
}
