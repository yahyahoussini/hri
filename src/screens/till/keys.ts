// The till's keyboard: function keys for the buttons, + and − for the selected line, Enter to
// confirm. One rule keeps this safe: a key acts on the top layer only — a dialog's keys work
// while that dialog is on top, the till's own keys only when no dialog is open — and a key press
// a barcode scan has already taken (its final Enter) is never read a second time.
import { useEffect, useRef, type RefObject } from 'react'

export type KeyMap = Record<string, (e: KeyboardEvent) => void>

const typingIn = (el: EventTarget | null) => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement

/**
 * Calls map[e.key] on a key press.
 *  · `inside`: the keys belong to the dialog that holds this element, and work only while it is the top dialog.
 *    Without it they belong to the page, and work only while no dialog is open.
 *  · A key that types (one character, or Enter) is left alone while the cursor is in a field, unless the
 *    field carries data-keys="pass" and is empty (the till's search box hands + and − to the ticket).
 *  · Enter on a button stays that button's own click.
 */
export function useKeys(map: KeyMap, opts: { enabled?: boolean; inside?: RefObject<HTMLElement | null> } = {}) {
  const { enabled = true, inside } = opts
  const latest = useRef(map)
  latest.current = map
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.repeat && e.key !== '+' && e.key !== '-') return          // a key held down confirms once, not ten times
      const run = latest.current[e.key]
      if (!run) return
      const dialogs = document.querySelectorAll('[role=dialog]')
      const top = dialogs[dialogs.length - 1] ?? null
      if (inside ? !(top && inside.current && top.contains(inside.current)) : top !== null) return
      const target = e.target
      if (e.key === 'Enter' && target instanceof HTMLButtonElement) return
      if (e.key.length === 1 && typingIn(target)) {
        const field = target as HTMLInputElement
        if (!(field.dataset?.keys === 'pass' && field.value === '')) return
      }
      if (e.key === 'Enter' && (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement)) return
      e.preventDefault()
      run(e)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled, inside])
}
