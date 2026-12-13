// Pictures of products, without the screens: how a picture is sized and recognised, the pack that
// carries them in a backup file, the book the screens follow, and the shop on its computer: a backup
// carries the pictures, a restore brings them back, the copy sent to the seller's server stays data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { packBackup, readBackupLabel, unpackBackup } from '../src/lib/backupFile'
import { readConfig } from '../src/lib/config'
import { demoPictures } from '../src/lib/demoPictures'
import { fromB64u } from '../src/lib/licence'
import type { FolderHandle } from '../src/lib/local/files'
import { openLocalShop, type LocalShop } from '../src/lib/local/shop'
import { remember } from '../src/lib/local/vault'
import {
  fitInside, memoryPictureStore, packPictures, PictureBook, PICTURE_MAX_BYTES, PICTURE_SIDE, sniffPicture, unpackPictures,
  type Picture, type Pictures,
} from '../src/lib/pictures'
import { openBytes } from '../src/lib/strongbox'

const PASS = 'une phrase assez longue'
const u8 = (...b: number[]) => { const out = new Uint8Array(new ArrayBuffer(b.length)); out.set(b); return out }
const PNG = (fill: number, n = 40) => u8(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array(n).fill(fill))
const JPG = (fill: number, n = 40) => u8(0xff, 0xd8, 0xff, 0xe0, ...Array(n).fill(fill))
const WEBP = (fill: number, n = 40) => u8(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50, ...Array(n).fill(fill))
const pic = (bytes: Uint8Array<ArrayBuffer>, type = 'image/png'): Picture => ({ type, w: 320, h: 240, at: '2026-12-13T00:00:00.000Z', bytes })
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222', C = '33333333-3333-4333-8333-333333333333'
const label = { made_at: '2026-12-13T10:00:00.000Z', app_version: '1.0.0', shop: { org_id: '00000000-0000-4000-8000-000000000001', name: 'Al Baraka', city: null }, device: 'ABCD-EFGH', licence_id: 'L-1', migrations: [], counts: { products: 3, pictures: 2 } }
const text = (s: string) => { const b = new TextEncoder().encode(s); const out = new Uint8Array(new ArrayBuffer(b.length)); out.set(b); return out }

describe('a picture is made small and recognised by its bytes', () => {
  it('fits the long side into the kept size and never enlarges', () => {
    expect(fitInside(4000, 3000)).toEqual({ w: PICTURE_SIDE, h: 240 })
    expect(fitInside(3000, 4000)).toEqual({ w: 240, h: PICTURE_SIDE })
    expect(fitInside(200, 100)).toEqual({ w: 200, h: 100 })
    expect(fitInside(5000, 3)).toEqual({ w: PICTURE_SIDE, h: 1 })
    expect(PICTURE_MAX_BYTES).toBeLessThanOrEqual(60_000)           // a thousand pictures stay under 60 MB at the very worst
  })

  it('tells a WebP, a JPEG and a PNG from their first bytes, and nothing else', () => {
    expect(sniffPicture(WEBP(0))).toBe('image/webp')
    expect(sniffPicture(JPG(0))).toBe('image/jpeg')
    expect(sniffPicture(PNG(0))).toBe('image/png')
    expect(sniffPicture(text('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).toBeNull()
    expect(sniffPicture(text('GIF89a........'))).toBeNull()
    expect(sniffPicture(u8())).toBeNull()
  })
})

describe('the pack that travels in a backup file', () => {
  const all: Pictures = [[A, pic(PNG(1))], [B, pic(JPG(2, 500), 'image/jpeg')], [C, pic(WEBP(3, 7), 'image/webp')]]

  it('gives every picture back as it was', () => {
    const back = unpackPictures(packPictures(all))
    expect(back.map(([id]) => id)).toEqual([A, B, C])
    for (let i = 0; i < all.length; i++) {
      expect(back[i][1].type).toBe(all[i][1].type)
      expect(back[i][1].w).toBe(320)
      expect([...back[i][1].bytes]).toEqual([...all[i][1].bytes])
    }
    expect(unpackPictures(packPictures([]))).toEqual([])
  })

  it('refuses a pack that was cut, lengthened or relabelled', () => {
    const pack = packPictures(all)
    const bad = (b: Uint8Array<ArrayBuffer>) => expect(() => unpackPictures(b)).toThrow('bad_pictures')
    bad(pack.slice(0, pack.length - 1))                               // cut
    bad(u8(...pack, 0))                                               // a byte too many
    bad(u8(...pack.slice(0, 7), 0x58, ...pack.slice(8)))              // not our kind of file
    bad(text('nothing like a pack'))
    bad(u8())
  })

  it('refuses a picture that is not what it says, an id that is not a product id, and the same product twice', () => {
    const bad = (list: Pictures) => expect(() => unpackPictures(packPictures(list))).toThrow('bad_pictures')
    bad([[A, pic(PNG(1), 'image/jpeg')]])                             // says JPEG, is PNG
    bad([[A, pic(text('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml')]])   // a drawing with code inside has no place in a backup
    bad([['../../etc/passwd', pic(PNG(1))]])
    bad([['not-an-id', pic(PNG(1))]])
    bad([[A, pic(PNG(1))], [A.toUpperCase(), pic(PNG(2))]])
    bad([[A, { ...pic(PNG(1)), w: 0 }]])
    bad([[A, { ...pic(PNG(1)), h: 100_000 }]])
    const heavy = new Uint8Array(new ArrayBuffer(500_000)); heavy.set(PNG(1))
    bad([[A, pic(heavy)]])                                            // far heavier than any picture the program keeps
  })
})

describe('the book the screens follow', () => {
  it('knows which products have a picture, gives a link to show one, and tells its followers', async () => {
    const store = memoryPictureStore()
    await store.put(A, pic(PNG(1)))
    const book = new PictureBook(store)
    let told = 0
    book.subscribe(() => { told += 1 })
    await book.ready()
    expect(book.count).toBe(1)
    expect(book.has(A)).toBe(true)
    expect(book.url(B)).toBeNull()                                    // no picture: nothing is read
    expect(book.url(A)).toBeNull()                                    // being read: the follower is told when it is there
    await new Promise((r) => setTimeout(r, 10))
    const url = book.url(A)
    expect(url).toMatch(/^(blob:|data:image\/png;base64,)/)
    expect(book.url(A)).toBe(url)                                     // the same link each time: a screen is not redrawn for nothing
    expect(told).toBeGreaterThan(0)

    await book.put(B, pic(JPG(2), 'image/jpeg'))
    expect(book.count).toBe(2)
    expect(book.url(B)).toMatch(/^(blob:|data:image\/jpeg;base64,)/)  // a picture just put shows at once
    expect((await book.usage())).toEqual({ count: 2, bytes: PNG(1).length + JPG(2).length })

    await book.remove(A)
    expect(book.has(A)).toBe(false)
    expect(book.url(A)).toBeNull()
    expect(await store.get(A)).toBeUndefined()
  })

  it('hands over only the pictures of products that still exist, drops the others on request, and can be replaced whole', async () => {
    const book = new PictureBook(memoryPictureStore())
    await book.put(A, pic(PNG(1)))
    await book.put(B, pic(PNG(2)))
    await book.put(C, pic(PNG(3)))
    expect((await book.all((id) => id !== B)).map(([id]) => id)).toEqual([A, C])
    expect(await book.prune((id) => id !== C)).toBe(1)
    expect(book.count).toBe(2)
    await book.replaceAll([[C, pic(PNG(9))]])
    expect(book.count).toBe(1)
    expect(book.has(A)).toBe(false)
    expect([...(await book.get(C))!.bytes].at(-1)).toBe(9)
  })

  it('draws the demonstration shop its own pictures, and leaves some products without', () => {
    const made = demoPictures([{ id: A, name: 'Sucre pain 2 kg' }, { id: B, name: 'Riz 1 kg' }, { id: C, name: 'Thé vert 200 g' }])
    expect(made.map(([id]) => id)).toEqual([A, C])
    const drawing = new TextDecoder().decode(made[0][1].bytes)
    expect(drawing.startsWith('<svg')).toBe(true)
    expect(drawing).not.toMatch(/<script|href=|on[a-z]+=|<text|<image|<foreignObject/i)   // shapes only: no code, no link, no words
  })
})

// What a program from before the pictures does with a file: the data is everything it knows.
const sortKeys = (v: unknown): unknown => Array.isArray(v) ? v.map(sortKeys)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])])) : v
const oldLabelText = (file: Record<string, unknown>) => { const { data: _d, ...rest } = file; return JSON.stringify(sortKeys(rest)) }

describe('a backup file that carries pictures', () => {
  const archive = text('la base de données')
  const pack = packPictures([[A, pic(PNG(1))], [B, pic(JPG(2), 'image/jpeg')]])

  it('carries them in a plain file and gives both parts back', async () => {
    const file = await packBackup(label, archive, undefined, pack)
    const back = await unpackBackup(file)
    expect(new TextDecoder().decode(back.archive)).toBe('la base de données')
    expect(unpackPictures(back.pictures!).map(([id]) => id)).toEqual([A, B])
    expect(back.picturesLost).toBe(false)
    expect(readBackupLabel(file).counts.pictures).toBe(2)
    expect(readBackupLabel(file)).not.toHaveProperty('pictures')      // the label stays a label: the pictures' bytes are not part of it
    // A program from before the pictures reads the data of the same file.
    expect(new TextDecoder().decode(fromB64u(JSON.parse(file).data))).toBe('la base de données')
  })

  it('seals them with the passphrase, inside the sealed part, and a program from before still opens the data', async () => {
    const file = await packBackup(label, archive, PASS, pack)
    const raw = JSON.parse(file)
    expect(raw.pictures).toBeUndefined()                              // nothing readable outside the box
    expect(raw.data.pictures.box).toBe('hri-box-1')
    expect(file).not.toContain(PASS)
    const back = await unpackBackup(file, PASS)
    expect(new TextDecoder().decode(back.archive)).toBe('la base de données')
    expect(unpackPictures(back.pictures!).map(([id]) => id)).toEqual([A, B])
    // The older program: every field but `data` is the label the box is tied to, and it reads only the box's own fields.
    expect(new TextDecoder().decode(await openBytes(raw.data, PASS, oldLabelText(raw)))).toBe('la base de données')
    await expect(unpackBackup(file, 'une autre phrase assez longue')).rejects.toMatchObject({ problem: 'wrong_passphrase' })
  })

  it('never lets the pictures be passed off as the data, nor the data as the pictures', async () => {
    const raw = JSON.parse(await packBackup(label, archive, PASS, pack))
    const { pictures, ...data } = raw.data
    // The two boxes swapped: the data no longer opens.
    await expect(unpackBackup(JSON.stringify({ ...raw, data: { ...pictures, pictures: data } }), PASS)).rejects.toMatchObject({ problem: 'wrong_passphrase' })
    // The data's own box put in the pictures' place: the data comes back, those "pictures" are refused.
    const twice = await unpackBackup(JSON.stringify({ ...raw, data: { ...data, pictures: data } }), PASS)
    expect(twice.pictures).toBeNull()
    expect(twice.picturesLost).toBe(true)
  })

  it('still gives the data back when the pictures were cut out or damaged, and says they are lost', async () => {
    const raw = JSON.parse(await packBackup(label, archive, PASS, pack))
    const { pictures: _p, ...alone } = raw.data
    const cut = await unpackBackup(JSON.stringify({ ...raw, data: alone }), PASS)
    expect(new TextDecoder().decode(cut.archive)).toBe('la base de données')
    expect(cut.pictures).toBeNull()
    expect(cut.picturesLost).toBe(true)                               // the label promised two pictures
    const plain = JSON.parse(await packBackup(label, archive, undefined, pack))
    const hurt = await unpackBackup(JSON.stringify({ ...plain, pictures: '***' }))
    expect(new TextDecoder().decode(hurt.archive)).toBe('la base de données')
    expect(hurt.picturesLost).toBe(true)
  })

  it('makes the very same file as before for a shop without pictures', async () => {
    const lean = { ...label, counts: { products: 3 } }
    const plain = JSON.parse(await packBackup(lean, archive))
    expect(Object.keys(plain).sort()).toEqual(['app_version', 'counts', 'data', 'device', 'format', 'licence_id', 'made_at', 'migrations', 'sealed', 'shop'])
    const sealed = JSON.parse(await packBackup(lean, archive, PASS, null))
    expect(Object.keys(sealed.data).sort()).toEqual(['box', 'data', 'iterations', 'iv', 'salt'])
    const back = await unpackBackup(JSON.stringify(sealed), PASS)
    expect(back.pictures).toBeNull()
    expect(back.picturesLost).toBe(false)
  })
})

describe('the shop on its computer', () => {
  const config = readConfig({ mode: 'local', storage: 'memory', backupUrl: 'https://sauvegarde.example/hri' })
  let shop: LocalShop, org = ''
  let sugar = '', oil = ''
  const files = new Map<string, string>()
  const folder = {
    name: 'Sauvegardes',
    queryPermission: async () => 'granted' as const,
    getFileHandle: async (name: string) => ({ createWritable: async () => ({ write: async (t: string) => { files.set(name, t) }, close: async () => {} }) }),
    removeEntry: async (n: string) => { files.delete(n) },
    keys: async function* () { yield* [...files.keys()] },
  } as unknown as FolderHandle
  const product = async (s: LocalShop, name: string) => (await s.rpc<{ id: string }>('upsert_product', { p_org: s.org, p_product: { name, price_detail: 10 } })).id

  beforeAll(async () => {
    remember('hri.clock', null)
    shop = await openLocalShop(config)
    org = (await shop.createShop({ name: 'Al Baraka', city: 'Salé', phone: '', owner: 'Hassan', pin: '4826' })).org_id
    sugar = await product(shop, 'Sucre pain 2 kg')
    oil = await product(shop, 'Huile de table 1 L')
  })
  afterAll(async () => { await shop.close() })

  it('keeps the pictures beside the database: nothing of them is in a backup of a shop without pictures', async () => {
    const b = await shop.makeBackup()
    expect(b.label.counts.pictures).toBeUndefined()
    expect(JSON.parse(b.text).pictures).toBeUndefined()
  })

  it('puts the pictures in the backup file, under their products, and leaves out a picture whose product is gone', async () => {
    await shop.pictures.put(sugar, pic(PNG(1)))
    await shop.pictures.put(oil, pic(JPG(2), 'image/jpeg'))
    await shop.pictures.put(C, pic(PNG(3)))                           // a product that is not in this shop
    const b = await shop.makeBackup()
    expect(b.label.counts.pictures).toBe(2)
    expect(b.label.counts.products).toBe(2)
    const back = await unpackBackup(b.text)
    expect(unpackPictures(back.pictures!).map(([id]) => id).sort()).toEqual([sugar, oil].sort())
    const light = await shop.makeBackup(undefined, { pictures: false })
    expect(light.label.counts.pictures).toBeUndefined()
    expect((await unpackBackup(light.text)).pictures).toBeNull()
    await shop.pictures.remove(C)
  })

  it('brings the pictures back on another computer, sealed file included', async () => {
    const b = await shop.makeBackup(PASS)
    expect(JSON.parse(b.text).data.pictures.box).toBe('hri-box-1')
    const other = await openLocalShop(readConfig({ mode: 'local', storage: 'memory' }))
    try {
      expect(other.pictures.count).toBe(0)
      await other.restore(b.text, { passphrase: PASS })
      expect(other.org).toBe(org)
      expect(other.restoredPictures).toEqual({ state: 'back', n: 2 })
      expect(other.pictures.has(sugar)).toBe(true)
      expect([...(await other.pictures.get(oil))!.bytes]).toEqual([...JPG(2)])
    } finally { await other.close() }
  })

  it('keeps the pictures in place when the restored file has none, and takes the file’s when it has', async () => {
    const light = await shop.makeBackup(undefined, { pictures: false })
    const full = await shop.makeBackup()
    await shop.pictures.put(oil, pic(PNG(7)))                         // changed since the backup
    await shop.restore(light.text)
    expect(shop.restoredPictures).toEqual({ state: 'kept' })
    expect([...(await shop.pictures.get(oil))!.bytes]).toEqual([...PNG(7)])
    await shop.signIn((await shop.people())[0].user_id, '4826')
    await shop.restore(full.text)
    expect(shop.restoredPictures).toEqual({ state: 'back', n: 2 })
    expect([...(await shop.pictures.get(oil))!.bytes]).toEqual([...JPG(2)])
    // What was there before the restore can still be taken out, pictures included.
    const safety = await shop.safetyCopy('restore')
    const before = await unpackBackup(safety!.text)
    expect(readBackupLabel(safety!.text).counts.pictures).toBe(2)
    expect([...unpackPictures(before.pictures!).find(([id]) => id === oil)![1].bytes]).toEqual([...PNG(7)])
    await shop.signIn((await shop.people())[0].user_id, '4826')
  })

  it('gives the data back even when the file’s pictures cannot be read, and says so', async () => {
    const raw = JSON.parse((await shop.makeBackup()).text)
    await shop.restore(JSON.stringify({ ...raw, pictures: '***' }))
    expect(shop.restoredPictures).toEqual({ state: 'unreadable' })
    expect(shop.pictures.count).toBe(2)                               // those on the computer were left alone
    expect(shop.org).toBe(org)
    await shop.signIn((await shop.people())[0].user_id, '4826')
  })

  it('does not keep one shop’s pictures under another shop’s products', async () => {
    const other = await openLocalShop(readConfig({ mode: 'local', storage: 'memory' }))
    try {
      await other.createShop({ name: 'Hri Essalam', city: 'Fès', phone: '', owner: 'Karim', pin: '1357' })
      await other.pictures.put(A, pic(PNG(5)))
      const light = await shop.makeBackup(undefined, { pictures: false })
      await other.restore(light.text, { replaceOtherShop: true })
      expect(other.org).toBe(org)
      expect(other.pictures.count).toBe(0)
    } finally { await other.close() }
  })

  it('writes the folder’s copy with the pictures and sends the seller’s server the data alone, sealed', async () => {
    await shop.setBackupFolder(folder)
    await shop.setBackupPassphrase(PASS)
    let sent = ''
    const net = (async (_u: string, init: RequestInit) => { sent = String(init.body); return new Response('', { status: 200 }) }) as unknown as typeof fetch
    const st = await shop.autoBackup('asked', net)
    expect(st).toMatchObject({ folder: 'saved', server: 'sent' })
    const kept = JSON.parse([...files.values()][0])
    expect(kept.counts.pictures).toBe(2)
    expect(kept.data.pictures.box).toBe('hri-box-1')
    const away = JSON.parse(sent)
    expect(away.sealed).toBe(true)
    expect(away.counts.pictures).toBeUndefined()
    expect(away.data.pictures).toBeUndefined()
    expect(away.made_at).toBe(kept.made_at)                           // one reading of the database for both copies
    expect(sent.length).toBeLessThan([...files.values()][0].length)
    // Both open with the passphrase and hold the same shop.
    expect((await unpackBackup(sent, PASS)).label.shop.org_id).toBe(org)
    expect(unpackPictures((await unpackBackup([...files.values()][0], PASS)).pictures!)).toHaveLength(2)
  })
})
