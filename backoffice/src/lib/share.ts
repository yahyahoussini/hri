// Getting things out of the back office: a file, a WhatsApp or e-mail message, a CSV, the clipboard.

/** Tests look here to see what was handed to the seller as a file. */
export const downloads: Array<{ name: string; text: string }> = []

export function download(name: string, text: string, mime = 'text/plain;charset=utf-8'): void {
  downloads.push({ name, text })
  if (downloads.length > 20) downloads.shift()
  if (typeof URL.createObjectURL !== 'function') return      // no real browser (tests)
  const url = URL.createObjectURL(new Blob([text], { type: mime }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** A Moroccan number as WhatsApp wants it: 0612 34 56 78 → 212612345678. */
export function waNumber(raw: string | null | undefined): string {
  let d = (raw ?? '').replace(/\D/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  if (d.length === 10 && d.startsWith('0')) d = `212${d.slice(1)}`
  return d
}
export const waLink = (number: string | null | undefined, text: string): string =>
  `https://wa.me/${waNumber(number)}?text=${encodeURIComponent(text)}`
export const mailLink = (to: string | null | undefined, subject: string, body: string): string =>
  `mailto:${encodeURIComponent(to ?? '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** A table as CSV that Excel opens with the right columns and accents (semicolons, BOM). */
export function csvText(rows: Array<Array<string | number | null | undefined>>): string {
  const cell = (v: string | number | null | undefined): string => {
    if (v === null || v === undefined) return ''
    let s = typeof v === 'number' ? String(v).replace('.', ',') : String(v)
    // A text that a spreadsheet would run as a formula (=, +, -, @ first) is kept as text by a leading apostrophe.
    if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s) && !/^[-+]?\d[\d\s.,]*%?$/.test(s)) s = `'${s}`
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return `﻿${rows.map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`
}

export function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text()
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result ?? ''))
    r.onerror = () => reject(r.error)
    r.readAsText(file)
  })
}
