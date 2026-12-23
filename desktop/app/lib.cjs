// The desktop program's decisions, kept apart from Electron so that they can be tested without it:
// which file answers an address, what the page may ask of the computer, where a link may lead,
// and the small settings kept on this computer.
'use strict'
const { join, normalize, sep, extname } = require('node:path')

/** The program's own address inside the window. The shop's data belongs to it: it must never change. */
const ORIGIN = 'hri://app'

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm', '.data': 'application/octet-stream', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.mp4': 'video/mp4', '.webm': 'video/webm',
}
const typeOf = (file) => TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream'

/** The file of the program an address asks for, or null for anything outside the program's folder. */
function fileFor(address, root) {
  let u
  try { u = new URL(address) } catch { return null }
  if (u.protocol !== 'hri:' || u.host !== 'app') return null
  let path
  try { path = decodeURIComponent(u.pathname) } catch { return null }
  if (path.includes('\0') || path.includes('\\')) return null
  const file = normalize(join(root, path === '/' || path === '' ? 'index.html' : path))
  return file.startsWith(root.endsWith(sep) ? root : root + sep) ? file : null
}

/** "bytes=0-99" of a file of `size` bytes, for a help video; null when the whole file is wanted, false when it asks past the end. */
function rangeOf(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? '')
  if (!m || (!m[1] && !m[2])) return null
  const from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
  const to = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  return from <= to && from < size ? { from, to } : false
}

/** What the program's own page may use without a question: this is the shop's program on the shop's computer. */
const ALLOWED = new Set(['usb', 'serial', 'fileSystem', 'persistent-storage', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'screen-wake-lock', 'window-management'])
const isOurs = (address) => address === ORIGIN || String(address ?? '').startsWith(`${ORIGIN}/`)

function mayUse(permission, address, details = {}) {
  if (!isOurs(address)) return false
  // The camera scans barcodes and takes product pictures; the microphone is never needed.
  if (permission === 'media') {
    const kinds = details.mediaTypes ?? (details.mediaType ? [details.mediaType] : [])
    return !kinds.includes('audio')
  }
  return ALLOWED.has(permission)
}

/** Links the program opens outside itself: WhatsApp, a web page, an e-mail. Nothing else is handed to Windows. */
function outsideLink(address) {
  let u
  try { u = new URL(address) } catch { return null }
  if (u.protocol === 'mailto:') return u.href
  return u.protocol === 'https:' && !u.username && !u.password ? u.href : null
}

const DEFAULTS = { fullScreen: false }
/** The settings file of this computer, cleaned of anything unexpected. */
function readSettings(text) {
  let raw = null
  try { raw = JSON.parse(text) } catch { /* a missing or damaged file gives the defaults */ }
  return { fullScreen: raw?.fullScreen === true ? true : DEFAULTS.fullScreen }
}

/** Bytes and a printer's name from the page, or null when they are not what they should be. */
function rawJob(name, bytes) {
  if (typeof name !== 'string' || !name.trim() || name.length > 260 || /[\0\r\n\t]/.test(name)) return null
  const data = bytes instanceof Uint8Array ? bytes : bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : null
  if (!data || !data.length || data.length > 16 * 1024 * 1024) return null
  return { name, data: Buffer.from(data.buffer, data.byteOffset, data.byteLength) }
}

/** A Windows error number of the print service, as the program's screens name it (src/lib/devices/transport.ts). */
function faultOf(code) {
  if (code === 0) return null
  if (code === 1801 || code === 2 || code === 1722) return 'not_found'   // no such printer; the print service is stopped
  if (code === 5) return 'busy'                                        // Windows refuses this person
  return 'failed'
}

module.exports = { ORIGIN, typeOf, fileFor, rangeOf, mayUse, isOurs, outsideLink, readSettings, rawJob, faultOf }
