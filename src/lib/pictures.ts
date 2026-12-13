// Pictures of products.
//
// A picture lives on the shop's own computer, in the browser's storage, BESIDE the database
// and not inside it. The database is held whole in memory and copied to disk after every
// change, so pictures kept in it would slow the till down and swell every daily backup.
// Here a picture is one small record under its product's id, read only when a screen shows it.
//
// Every picture is made small before it is kept (PICTURE_SIDE pixels, a few tens of KB):
// a phone's 4 MB photo becomes about 15 KB, so a thousand products fit in some 15 MB.
//
// Three parts:
//   the store   where the pictures are kept (IndexedDB; memory in tests and in the demo);
//   the book    what the screens follow: which products have a picture, and a link to show it;
//   the pack    all the pictures as one block of bytes, to travel inside a backup file.
import { useSyncExternalStore } from 'react'
import { getDriver, HriError } from './api'

/** The longest side of a kept picture, in pixels: enough for a till tile on a large screen. */
export const PICTURE_SIDE = 320
/** A kept picture never weighs more than this. */
export const PICTURE_MAX_BYTES = 60_000
/** A file larger than this is not even opened (a phone photo is 2 to 8 MB). */
export const PICTURE_MAX_SOURCE = 30 * 1024 * 1024
/** The kinds of picture a backup file may bring in. */
export const PICTURE_TYPES = ['image/webp', 'image/jpeg', 'image/png'] as const
/** A backup file with more pictures than this, or one picture heavier than PACK_MAX_ONE, is refused. */
export const PICTURES_MAX = 20_000
const PACK_MAX_ONE = 400_000

export interface Picture {
  type: string
  w: number
  h: number
  /** ISO instant the picture was put on the product. */
  at: string
  bytes: Uint8Array<ArrayBuffer>
}

export type Pictures = Array<[id: string, picture: Picture]>

// ───────── The store ─────────
export interface PictureStore {
  keys(): Promise<string[]>
  get(id: string): Promise<Picture | undefined>
  put(id: string, picture: Picture): Promise<void>
  del(id: string): Promise<void>
  /** Throws away what is there and keeps these instead, in one go. */
  replace(all: Pictures): Promise<void>
}

export function memoryPictureStore(): PictureStore {
  let m = new Map<string, Picture>()
  return {
    keys: async () => [...m.keys()],
    get: async (id) => m.get(id),
    put: async (id, p) => { m.set(id, p) },
    del: async (id) => { m.delete(id) },
    replace: async (all) => { m = new Map(all) },
  }
}

const STORE = 'p'
const whole = (v: any): Picture | undefined => {
  if (!v || typeof v.type !== 'string' || !v.bytes) return undefined
  const bytes = v.bytes instanceof Uint8Array ? v.bytes as Uint8Array<ArrayBuffer> : new Uint8Array(v.bytes as ArrayBuffer)
  return { type: v.type, w: Number(v.w) || 0, h: Number(v.h) || 0, at: String(v.at ?? ''), bytes }
}

function idbPictureStore(name: string): PictureStore {
  let opening: Promise<IDBDatabase> | null = null
  const open = () => opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name, 1)
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE) }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  const run = async <T,>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest | null): Promise<T> => {
    const db = await open()
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const req = work(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(req?.result as T)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  }
  return {
    keys: async () => (await run<IDBValidKey[]>('readonly', (s) => s.getAllKeys())).map(String),
    get: async (id) => whole(await run<unknown>('readonly', (s) => s.get(id))),
    put: async (id, p) => { await run('readwrite', (s) => s.put(p, id)) },
    del: async (id) => { await run('readwrite', (s) => s.delete(id)) },
    replace: async (all) => { await run('readwrite', (s) => { s.clear(); for (const [id, p] of all) s.put(p, id); return null }) },
  }
}

/** The pictures of this installation. Where the browser has no storage (tests), they live in memory. */
export function openPictureStore(name = 'hri-pictures'): PictureStore {
  if (typeof indexedDB === 'undefined') return memoryPictureStore()
  return idbPictureStore(name)
}

// ───────── Showing a picture ─────────
const blobLinks = () => typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof Blob !== 'undefined'

function b64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/** A link an <img> can show. Give it back with forgetUrl when the picture leaves the screen for good. */
export function pictureUrl(p: Picture): string {
  if (blobLinks()) {
    try { return URL.createObjectURL(new Blob([p.bytes], { type: p.type })) } catch { /* the plain way below */ }
  }
  return `data:${p.type};base64,${b64(p.bytes)}`
}
export function forgetUrl(url: string | null | undefined): void {
  if (url?.startsWith('blob:')) { try { URL.revokeObjectURL(url) } catch { /* already gone */ } }
}

// ───────── The book ─────────
let stamp = 0
const watchers = new Set<() => void>()

/**
 * What the screens follow. It knows from the start which products have a picture (their ids only);
 * a picture itself is read the first time a screen asks for its link.
 */
export class PictureBook {
  private ids = new Set<string>()
  private urls = new Map<string, string>()
  private asked = new Set<string>()
  private listeners = new Set<() => void>()
  private loaded: Promise<void>

  constructor(readonly store: PictureStore) {
    this.loaded = this.reload()
  }

  /** Resolves once the book knows which products have a picture. */
  ready(): Promise<void> { return this.loaded }

  private async reload(): Promise<void> {
    let keys: string[] = []
    try { keys = await this.store.keys() } catch { /* storage refused: no pictures, the rest of the program works */ }
    for (const u of this.urls.values()) forgetUrl(u)
    this.urls.clear(); this.asked.clear()
    this.ids = new Set(keys)
    this.emit()
  }

  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  private emit(): void {
    stamp += 1
    for (const fn of this.listeners) fn()
    for (const fn of watchers) fn()
  }

  get count(): number { return this.ids.size }
  has(id: string): boolean { return this.ids.has(id) }

  /** The link to show a product's picture, or null (none, or still being read: the screen is told when it is there). */
  url(id: string): string | null {
    if (!this.ids.has(id)) return null
    const u = this.urls.get(id)
    if (u) return u
    if (!this.asked.has(id)) { this.asked.add(id); void this.fetch(id) }
    return null
  }

  private async fetch(id: string): Promise<void> {
    let p: Picture | undefined
    try { p = await this.store.get(id) } catch { p = undefined }
    if (!this.ids.has(id) || this.urls.has(id)) return        // removed or replaced meanwhile
    if (p) this.urls.set(id, pictureUrl(p)); else this.ids.delete(id)
    this.emit()
  }

  async get(id: string): Promise<Picture | undefined> { return this.store.get(id) }

  async put(id: string, picture: Picture): Promise<void> {
    await this.store.put(id, picture)
    forgetUrl(this.urls.get(id))
    this.ids.add(id); this.asked.add(id)
    this.urls.set(id, pictureUrl(picture))
    this.emit()
  }

  async remove(id: string): Promise<void> {
    await this.store.del(id)
    forgetUrl(this.urls.get(id))
    this.urls.delete(id); this.asked.delete(id); this.ids.delete(id)
    this.emit()
  }

  /** Every picture, or only those of the products `keep` accepts (a backup leaves out pictures of products that no longer exist). */
  async all(keep?: (id: string) => boolean): Promise<Pictures> {
    const out: Pictures = []
    for (const id of [...this.ids].sort()) {
      if (keep && !keep(id)) continue
      const p = await this.store.get(id)
      if (p) out.push([id, p])
    }
    return out
  }

  /** Replaces every picture (a restored backup). */
  async replaceAll(all: Pictures): Promise<void> {
    await this.store.replace(all)
    this.loaded = this.reload()
    await this.loaded
  }

  /** Drops the pictures of products that are gone. Returns how many were dropped. */
  async prune(keep: (id: string) => boolean): Promise<number> {
    let n = 0
    for (const id of [...this.ids]) if (!keep(id)) { await this.remove(id); n += 1 }
    return n
  }

  /** How many pictures, and what they weigh on this computer. Reads them all: for the backup page, not for the till. */
  async usage(): Promise<{ count: number; bytes: number }> {
    let bytes = 0, count = 0
    for (const id of this.ids) {
      const p = await this.store.get(id).catch(() => undefined)
      if (p) { bytes += p.bytes.length; count += 1 }
    }
    return { count, bytes }
  }
}

/** When no shop is open yet (and in tests that give their own driver): an empty book in memory. */
let spare: PictureBook | null = null

/** The pictures of the shop the screens are working on: the real shop's, or the demonstration's own. */
export function activeBook(): PictureBook {
  return getDriver()?.pictures ?? (spare ??= new PictureBook(memoryPictureStore()))
}

const watch = (fn: () => void) => { watchers.add(fn); return () => { watchers.delete(fn) } }
const none = () => null

/** The link to a product's picture (null when it has none); the calling component redraws when it changes. */
export function usePictureUrl(id: string | null | undefined): string | null {
  return useSyncExternalStore(watch, () => (id ? activeBook().url(id) : null), none)
}

/** Does this shop have at least one picture? Screens keep their plain look until it does. */
export function useHasPictures(): boolean {
  return useSyncExternalStore(watch, () => activeBook().count > 0, () => false)
}

/** For a screen that needs the book itself (the product form, the backup page). */
export function usePictureBook(): PictureBook {
  useSyncExternalStore(watch, () => stamp, () => 0)
  return activeBook()
}

// ───────── Making a picture small ─────────
/** The size a picture of w × h takes to fit inside a square of `side` pixels; never enlarged. */
export function fitInside(w: number, h: number, side = PICTURE_SIDE): { w: number; h: number } {
  const k = Math.min(1, side / Math.max(w, h, 1))
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) }
}

/** What kind of picture these bytes are, from their first bytes (never from a name). */
export function sniffPicture(b: Uint8Array): (typeof PICTURE_TYPES)[number] | null {
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png'
  return null
}

interface Decoded { source: CanvasImageSource; w: number; h: number; done: () => void }

async function decode(file: Blob): Promise<Decoded> {
  // The fast way, which also turns a phone's photo the right way up.
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
      return { source: bmp, w: bmp.width, h: bmp.height, done: () => bmp.close() }
    } catch { /* an older browser, or a format only <img> reads */ }
  }
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error('unreadable')); img.src = url })
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('unreadable')
    return { source: img, w: img.naturalWidth, h: img.naturalHeight, done: () => URL.revokeObjectURL(url) }
  } catch (e) {
    URL.revokeObjectURL(url)
    throw e
  }
}

const encode = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => { try { canvas.toBlob(resolve, type, quality) } catch { resolve(null) } })

/**
 * Turns any photo or image file into the small picture the program keeps: at most PICTURE_SIDE pixels
 * on its long side, on a white ground, WebP (JPEG where the browser cannot write WebP), under PICTURE_MAX_BYTES.
 * `square` keeps only the middle square (a camera shot, framed that way on screen).
 * Refusals: picture_not_image, picture_too_big, picture_unreadable.
 */
export async function preparePicture(file: Blob, o: { square?: boolean; now?: Date } = {}): Promise<Picture> {
  if (file.type !== '' && !file.type.startsWith('image/')) throw new HriError('picture_not_image')
  if (file.size > PICTURE_MAX_SOURCE) throw new HriError('picture_too_big')
  let src: Decoded
  try { src = await decode(file) } catch { throw new HriError('picture_unreadable') }
  try {
    const cut = o.square ? Math.min(src.w, src.h) : 0
    const sx = cut ? Math.round((src.w - cut) / 2) : 0, sy = cut ? Math.round((src.h - cut) / 2) : 0
    const sw = cut || src.w, sh = cut || src.h
    for (const side of [PICTURE_SIDE, 240, 160]) {
      const { w, h } = fitInside(sw, sh, side)
      const canvas = document.createElement('canvas')
      canvas.width = w; canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new HriError('picture_unreadable')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, w, h)
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(src.source, sx, sy, sw, sh, 0, 0, w, h)
      for (const type of ['image/webp', 'image/jpeg'] as const) {
        for (const quality of [0.82, 0.7, 0.55]) {
          const blob = await encode(canvas, type, quality)
          if (!blob || blob.type !== type) break                 // this browser cannot write that format
          if (blob.size <= PICTURE_MAX_BYTES) {
            return { type, w, h, at: (o.now ?? new Date()).toISOString(), bytes: new Uint8Array(await blob.arrayBuffer()) }
          }
        }
      }
    }
    throw new HriError('picture_unreadable')
  } finally {
    src.done()
  }
}

/** What the screens call; a test replaces `prepare`, since a test page cannot draw. */
export const pictureTools = { prepare: preparePicture }

// ───────── The pack: every picture as one block of bytes ─────────
// 8 bytes "HRIPIC1\n", 4 bytes: the length of the list (big-endian), the list as JSON
// ([{ id, type, w, h, at, size }]), then the pictures' bytes one after the other.
const MAGIC = [0x48, 0x52, 0x49, 0x50, 0x49, 0x43, 0x31, 0x0a]
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function packPictures(all: Pictures): Uint8Array<ArrayBuffer> {
  const list = new TextEncoder().encode(JSON.stringify(all.map(([id, p]) => ({ id, type: p.type, w: p.w, h: p.h, at: p.at, size: p.bytes.length }))))
  const out = new Uint8Array(new ArrayBuffer(12 + list.length + all.reduce((n, [, p]) => n + p.bytes.length, 0)))
  out.set(MAGIC, 0)
  new DataView(out.buffer).setUint32(8, list.length)
  out.set(list, 12)
  let at = 12 + list.length
  for (const [, p] of all) { out.set(p.bytes, at); at += p.bytes.length }
  return out
}

/**
 * Reads a pack back. The file may come from anywhere, so everything is checked: the sizes add up, every id
 * looks like a product's id, every picture really is a WebP, JPEG or PNG. Anything else throws 'bad_pictures'.
 */
export function unpackPictures(bytes: Uint8Array<ArrayBuffer>): Pictures {
  const bad = () => new Error('bad_pictures')
  if (bytes.length < 12 || MAGIC.some((b, i) => bytes[i] !== b)) throw bad()
  const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8)
  if (n > bytes.length - 12) throw bad()
  let list: unknown
  try { list = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(12, 12 + n))) } catch { throw bad() }
  if (!Array.isArray(list) || list.length > PICTURES_MAX) throw bad()
  const out: Pictures = []
  const seen = new Set<string>()
  let at = 12 + n
  for (const e of list as Array<Record<string, unknown>>) {
    const size = e?.size, w = e?.w, h = e?.h
    if (!e || typeof e.id !== 'string' || !ID.test(e.id) || seen.has(e.id.toLowerCase())) throw bad()
    if (!Number.isInteger(size) || (size as number) < 1 || (size as number) > PACK_MAX_ONE || at + (size as number) > bytes.length) throw bad()
    if (!Number.isInteger(w) || !Number.isInteger(h) || (w as number) < 1 || (h as number) < 1 || (w as number) > 4096 || (h as number) > 4096) throw bad()
    const one = bytes.slice(at, at + (size as number))
    if (typeof e.type !== 'string' || sniffPicture(one) !== e.type) throw bad()
    seen.add(e.id.toLowerCase())
    out.push([e.id, { type: e.type, w: w as number, h: h as number, at: typeof e.at === 'string' ? e.at.slice(0, 40) : '', bytes: one }])
    at += size as number
  }
  if (at !== bytes.length) throw bad()
  return out
}
