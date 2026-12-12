// Fast quantities on a long ticket, by keyboard:
//   12*  (or 12x, 12×) then a scan or a tap  → that article 12 times
//   a number then Enter                      → the quantity of the selected line
//   ArrowUp / ArrowDown                      → move the selection    · Delete → remove the selected line
// Keys typed into a field are never taken (the search box has its own way: see parseTimes), and a
// barcode scanner's burst is never read as a quantity: its digits are dropped as soon as the scan lands.
import { useEffect, useRef, useState } from 'react'

/** "12*", "12x", "12×", "2,5*" → 12, 12, 12, 2.5; anything else → null. */
export function parseTimes(text: string): number | null {
  const m = /^(\d{1,4}(?:[.,]\d{1,3})?)\s*[*xX×]$/.exec(text.trim())
  if (!m) return null
  const n = Number(m[1].replace(',', '.'))
  return n > 0 ? n : null
}

/** "5", "2,5" → 5, 2.5 (a quantity typed alone); anything else → null. */
export function parseQty(text: string): number | null {
  if (!/^\d{1,4}(?:[.,]\d{1,3})?$/.test(text.trim())) return null
  const n = Number(text.trim().replace(',', '.'))
  return n > 0 ? n : null
}

const typingIn = (el: EventTarget | null) => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement
/** The till's search box hands keys over while it is empty (data-keys="pass"). */
const passes = (el: EventTarget | null) => !typingIn(el) || ((el as HTMLInputElement).dataset?.keys === 'pass' && (el as HTMLInputElement).value === '')

export interface QtyKeys {
  /** Digits typed outside any field, waiting for Enter or for "*". */
  typed: string
  /** The quantity the next article will be added with ("12*"), or null. */
  times: number | null
  setTimes: (n: number | null) => void
  /** A scan landed: its digits were not a quantity. */
  scanned: () => void
}

export function useQtyKeys(o: { enabled: boolean; onSetQty: (n: number) => boolean; onMove: (step: 1 | -1) => void; onDelete: () => void }): QtyKeys {
  const [typed, setTyped] = useState('')
  const [times, setTimes] = useState<number | null>(null)
  const buf = useRef('')
  const timer = useRef<number | null>(null)
  const latest = useRef(o)
  latest.current = o
  // The buffer is shown a moment after the last key, so a scanner's burst does not redraw the till 13 times.
  const show = (now = false) => {
    if (timer.current !== null) clearTimeout(timer.current)
    if (now) { timer.current = null; setTyped(buf.current); return }
    timer.current = window.setTimeout(() => { timer.current = null; setTyped(buf.current) }, 70)
  }
  const reset = () => { buf.current = ''; show(true) }

  useEffect(() => {
    if (!o.enabled) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return
      if (document.querySelector('[role=dialog]')) return
      const k = e.key
      if (k === 'ArrowUp' || k === 'ArrowDown') {
        if (!passes(e.target)) return
        e.preventDefault()
        latest.current.onMove(k === 'ArrowUp' ? -1 : 1)
        return
      }
      if (k === 'Delete') {
        if (!passes(e.target)) return
        e.preventDefault()
        latest.current.onDelete()
        return
      }
      if (typingIn(e.target)) return
      if (/^[0-9]$/.test(k) || ((k === ',' || k === '.') && buf.current && !/[.,]/.test(buf.current))) {
        if (buf.current.length >= 8) return
        buf.current += k
        show()
        return
      }
      if (!buf.current) {
        if (k === 'Escape') setTimes(null)
        return
      }
      if (k === '*' || k === 'x' || k === 'X' || k === '×') {
        e.preventDefault()
        setTimes(parseTimes(buf.current + '*'))
        reset()
      } else if (k === 'Enter') {
        const n = parseQty(buf.current)
        e.preventDefault()                         // a button in hand is not clicked a second time
        reset()
        if (n !== null) latest.current.onSetQty(n)
      } else if (k === 'Backspace') {
        e.preventDefault()
        buf.current = buf.current.slice(0, -1)
        show(true)
      } else if (k === 'Escape') {
        reset()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [o.enabled])
  useEffect(() => () => { if (timer.current !== null) clearTimeout(timer.current) }, [])

  return { typed, times, setTimes, scanned: reset }
}
