// Security review: backups and secrets.
// The sealed box (PBKDF2 + AES-GCM), whether a wrong passphrase or a touched file is always refused,
// and whether a secret (PIN, PIN hash, backup passphrase, signing key) leaves in clear.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { packBackup, readBackupLabel, unpackBackup, BackupError } from '../src/lib/backupFile'
import { readConfig } from '../src/lib/config'
import { fromB64u, toB64u } from '../src/lib/licence'
import { openLocalShop, type LocalShop } from '../src/lib/local/shop'
import { remember } from '../src/lib/local/vault'
import { DEFAULT_ITERATIONS, MAX_ITERATIONS, openBytes, openText, sealBytes, sealText, type Sealed } from '../src/lib/strongbox'

const bytes = (s: string) => new Uint8Array(new TextEncoder().encode(s).buffer as ArrayBuffer)
const label = { made_at: '2026-12-12T10:00:00.000Z', app_version: '1.0.0', shop: { org_id: '00000000-0000-4000-8000-000000000001', name: 'Al Baraka', city: null }, device: 'ABCD-EFGH', licence_id: 'L-1', migrations: [], counts: {} }
const flip = (b64: string, at = 0) => { const b = fromB64u(b64); b[at] ^= 1; return toB64u(b) }

describe('the sealed box', () => {
  it('uses a slow key derivation, a fresh salt and a fresh nonce each time', async () => {
    expect(DEFAULT_ITERATIONS).toBeGreaterThanOrEqual(310_000)
    const a = await sealText('les chiffres du magasin', 'une phrase assez longue')
    const b = await sealText('les chiffres du magasin', 'une phrase assez longue')
    expect(a.iterations).toBe(DEFAULT_ITERATIONS)
    expect(fromB64u(a.salt)).toHaveLength(16)
    expect(fromB64u(a.iv)).toHaveLength(12)
    expect(a.salt).not.toBe(b.salt)
    expect(a.iv).not.toBe(b.iv)
    expect(a.data).not.toBe(b.data)
    expect(JSON.stringify(a)).not.toContain('chiffres')
  })

  it('refuses a short passphrase', async () => {
    await expect(sealText('x', 'court')).rejects.toThrow('passphrase_too_short')
  })

  it('refuses a wrong passphrase and any touched byte of the data, the nonce or the salt', async () => {
    const box = await sealText('secret', 'une phrase assez longue', 1000)
    await expect(openText(box, 'une phrase assez longuE')).rejects.toThrow('wrong_passphrase')
    for (const at of [0, 5, fromB64u(box.data).length - 1]) {
      await expect(openText({ ...box, data: flip(box.data, at) }, 'une phrase assez longue')).rejects.toThrow('wrong_passphrase')
    }
    await expect(openText({ ...box, iv: flip(box.iv) }, 'une phrase assez longue')).rejects.toThrow('wrong_passphrase')
    await expect(openText({ ...box, salt: flip(box.salt) }, 'une phrase assez longue')).rejects.toThrow('wrong_passphrase')
    await expect(openText({ ...box, iterations: 999 }, 'une phrase assez longue')).rejects.toThrow('wrong_passphrase')
    await expect(openText({ ...box, data: box.data.slice(0, -4) }, 'une phrase assez longue')).rejects.toThrow('wrong_passphrase')
    await expect(openBytes({ ...(box as Sealed), box: 'autre' as 'hri-box-1' }, 'une phrase assez longue')).rejects.toThrow('not_a_box')
    expect(await openText(box, 'une phrase assez longue')).toBe('secret')
  })
})

describe('the backup file', () => {
  it('refuses a sealed file without its passphrase, with a wrong one, or with touched data', async () => {
    const text = await packBackup(label, bytes('la base de données'), 'une phrase assez longue')
    expect(text).not.toContain('la base')
    await expect(unpackBackup(text)).rejects.toMatchObject({ problem: 'needs_passphrase' })
    await expect(unpackBackup(text, 'pas la bonne phrase')).rejects.toMatchObject({ problem: 'wrong_passphrase' })
    const f = JSON.parse(text)
    f.data.data = flip(f.data.data, 3)
    await expect(unpackBackup(JSON.stringify(f), 'une phrase assez longue')).rejects.toBeInstanceOf(BackupError)
  })

  it('refuses a sealed file marked as not sealed, and text that is not a backup', async () => {
    const f = JSON.parse(await packBackup(label, bytes('x'), 'une phrase assez longue'))
    f.sealed = false
    await expect(unpackBackup(JSON.stringify(f))).rejects.toMatchObject({ problem: 'damaged' })
    expect(() => readBackupLabel('{"format":"autre"}')).toThrow(BackupError)
    expect(() => readBackupLabel('pas du json')).toThrow(BackupError)
  })

  // FAULT (low): the readable label is not tied to the sealed data. Anyone can change which shop a sealed
  // file says it comes from (shop.org_id, name, made_at) and the file still opens: the shop program's
  // "this file is from another shop" warning and the back office's filing by shop both trust it.
  // Fix: pass the label (without "data") as AES-GCM additional data when sealing, and check it on opening.
  it('refuses a sealed file whose label was changed, or whose tie to the label was taken away', async () => {
    const text = await packBackup(label, bytes('x'), 'une phrase assez longue')
    const f = JSON.parse(text)
    f.shop.org_id = '00000000-0000-4000-8000-000000000999'
    await expect(unpackBackup(JSON.stringify(f), 'une phrase assez longue')).rejects.toBeInstanceOf(BackupError)
    for (const change of [(g: any) => { g.made_at = '2020-01-01T00:00:00.000Z' }, (g: any) => { g.counts = { sales: 1 } }, (g: any) => { delete g.bound }]) {
      const g = JSON.parse(text)
      change(g)
      await expect(unpackBackup(JSON.stringify(g), 'une phrase assez longue')).rejects.toMatchObject({ problem: 'wrong_passphrase' })
    }
    // the same file, untouched, and the order of its fields changed, still opens
    const { data, ...rest } = JSON.parse(text)
    const reordered = JSON.stringify({ data, ...Object.fromEntries(Object.entries(rest).reverse()) })
    expect(new TextDecoder().decode((await unpackBackup(reordered, 'une phrase assez longue')).archive)).toBe('x')
  })

  it('still opens a sealed file made before the label was tied to it', async () => {
    const old = { format: 'hri-backup-1', ...label, sealed: true, data: await sealBytes(bytes('ancien'), 'une phrase assez longue', 1000) }
    expect(new TextDecoder().decode((await unpackBackup(JSON.stringify(old), 'une phrase assez longue')).archive)).toBe('ancien')
  })

  it('refuses a box with absurdly many or too few key-derivation rounds without trying them', async () => {
    const box = await sealText('secret', 'une phrase assez longue', 1000)
    const t0 = Date.now()
    await expect(openText({ ...box, iterations: 2_000_000_000 }, 'une phrase assez longue')).rejects.toThrow('wrong_passphrase')
    await expect(openText({ ...box, iterations: 10 }, 'une phrase assez longue')).rejects.toThrow('wrong_passphrase')
    await expect(openText({ ...box, iterations: 1000.5 }, 'une phrase assez longue')).rejects.toThrow('wrong_passphrase')
    expect(Date.now() - t0).toBeLessThan(2000)
    expect(MAX_ITERATIONS).toBeLessThanOrEqual(10_000_000)
    await expect(sealText('x', 'une phrase assez longue', 10)).rejects.toThrow('bad_iterations')
  })
})

describe('secrets on the shop computer', () => {
  let shop: LocalShop
  const store = new Map<string, string>()
  const g = globalThis as { localStorage?: unknown }
  let had: unknown
  beforeAll(async () => {
    had = g.localStorage
    g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, String(v)) }, removeItem: (k: string) => { store.delete(k) } }
    remember('hri.clock', null)
    shop = await openLocalShop(readConfig({ mode: 'local', storage: 'memory', backupUrl: 'https://sauvegarde.example/hri' }))
    await shop.createShop({ name: 'Al Baraka', city: 'Salé', phone: '', owner: 'Hassan', pin: '4826' })
  })
  afterAll(async () => { await shop.close(); g.localStorage = had })

  it('writes no PIN, PIN hash or passphrase to the browser storage', async () => {
    await shop.setBackupPassphrase('une phrase assez longue')
    await shop.signIn(shop.userId!, '4826')
    const all = [...store.entries()].map(([k, v]) => `${k}=${v}`).join('\n')
    expect(all).not.toContain('4826')
    expect(all).not.toContain('une phrase assez longue')
    expect(all).not.toMatch(/[0-9a-f]{64}/)
  })

  it('seals a backup with the passphrase and never writes the passphrase into the file', async () => {
    const b = await shop.makeBackup('une phrase assez longue')
    expect(b.label.sealed).toBe(true)
    expect(b.text).not.toContain('une phrase assez longue')
    // The sealed part is random-looking base64 several megabytes long: any four digits turn up in it by chance.
    // What matters is that everything outside the box is free of the PIN, and that the data is a box.
    const { data, ...outside } = JSON.parse(b.text)
    expect(data.box).toBe('hri-box-1')
    expect(JSON.stringify(outside)).not.toContain('4826')
  })

  it('sends nothing to the server unless the file is sealed', async () => {
    await shop.setBackupPassphrase(null)
    let calls = 0
    const counting = (async () => { calls += 1; return new Response('', { status: 200 }) }) as unknown as typeof fetch
    const st = await shop.autoBackup('asked', counting)
    expect(st?.server).toBe('needs_passphrase')
    expect(calls).toBe(0)
    await shop.setBackupPassphrase('une phrase assez longue')
    let body = ''
    const keeping = (async (_u: string, init: RequestInit) => { calls += 1; body = String(init.body); return new Response('', { status: 200 }) }) as unknown as typeof fetch
    const st2 = await shop.autoBackup('asked', keeping)
    expect(st2?.server).toBe('sent')
    expect(JSON.parse(body).sealed).toBe(true)
  })

  // Note (low, not a fault in code): an UNSEALED backup file carries the whole database, PIN hashes
  // included; see security_pin.test.ts for how fast a PIN comes back from its hash.
  it('says so in the label of an unsealed file, so the screen can warn before it is handed out', async () => {
    const b = await shop.makeBackup()
    expect(b.label.sealed).toBe(false)
  })
})
