// The small tools every part shares: the scanner reader, the backup file and the list of stopped licences.
import { describe, expect, it } from 'vitest'
import { cleanCode, scanReader, validEan } from '../src/lib/scanner'
import { BackupError, backupFileName, packBackup, readBackupLabel, unpackBackup } from '../src/lib/backupFile'
import { generateKeyPair, readStatusList, signStatusList, stoppedBy } from '../src/lib/licence'

describe('the scanner reader', () => {
  const type = (r: ReturnType<typeof scanReader>, text: string, start: number, gap: number) => {
    let at = start, out: string | null = null
    for (const ch of text) { out = r.key(ch, at); at += gap }
    return { at, out }
  }

  it('takes a fast burst ending with Enter for a scan', () => {
    const r = scanReader()
    const { at } = type(r, '6111245591063', 1000, 8)
    expect(r.key('Enter', at)).toBe('6111245591063')
  })

  it('does not take a person typing for a scan', () => {
    const r = scanReader()
    const { at } = type(r, '6111245591063', 1000, 180)
    expect(r.key('Enter', at)).toBeNull()
  })

  it('forgets what was typed slowly before the burst', () => {
    const r = scanReader()
    const a = type(r, 'su', 1000, 200)
    const b = type(r, '54490000', a.at + 300, 6)
    expect(r.key('Enter', b.at)).toBe('54490000')
  })

  it('ignores very short bursts and keys that are not characters', () => {
    const r = scanReader()
    const a = type(r, '12', 1000, 5)
    expect(r.key('Enter', a.at)).toBeNull()
    r.key('Shift', 2000)
    const b = type(r, 'ABC-123', 2001, 5)
    expect(r.key('Enter', b.at)).toBe('ABC-123')
  })

  it('cleans a code and checks the last digit of an EAN', () => {
    expect(cleanCode(' 6111 245591063\n')).toBe('6111245591063')
    expect(validEan('4006381333931')).toBe(true)
    expect(validEan('4006381333932')).toBe(false)
    expect(validEan('96385074')).toBe(true)
    expect(validEan('036000291452')).toBe(true)
    expect(validEan('ABC')).toBe(false)
  })
})

describe('the backup file', () => {
  const label = {
    made_at: '2026-12-12T21:30:00.000Z', app_version: '1.0.0', shop: { org_id: '0b7f6c2e-0000-4000-8000-000000000001', name: 'Hri Al Baraka', city: 'Casablanca' },
    device: 'ABCD-2345', licence_id: 'L-0001', migrations: ['20261212000100_schema.sql'], counts: { sales: 42 },
  }
  const archive = new Uint8Array(new ArrayBuffer(2000)).map((_, i) => (i * 7) % 256) as Uint8Array<ArrayBuffer>

  it('goes out and comes back the same, without a passphrase', async () => {
    const text = await packBackup(label, archive)
    expect(readBackupLabel(text)).toMatchObject({ format: 'hri-backup-1', sealed: false, shop: { name: 'Hri Al Baraka' }, counts: { sales: 42 } })
    const back = await unpackBackup(text)
    expect([...back.archive]).toEqual([...archive])
  })

  it('is sealed by a passphrase: the label stays readable, the data does not', async () => {
    const text = await packBackup(label, archive, 'une phrase longue')
    expect(readBackupLabel(text).sealed).toBe(true)
    expect(text).not.toContain('AAcOFR')   // the start of the plain archive in base64url
    await expect(unpackBackup(text)).rejects.toMatchObject({ problem: 'needs_passphrase' })
    await expect(unpackBackup(text, 'une autre phrase')).rejects.toMatchObject({ problem: 'wrong_passphrase' })
    const back = await unpackBackup(text, 'une phrase longue')
    expect([...back.archive]).toEqual([...archive])
  }, 30_000)

  it('refuses a file that is not a backup', () => {
    expect(() => readBackupLabel('bonjour')).toThrow(BackupError)
    expect(() => readBackupLabel('{"format":"other"}')).toThrow(BackupError)
  })

  it('names the file after the shop and the minute', () => {
    expect(backupFileName('Hri Al Baraka — Derb Omar', new Date(2026, 11, 12, 21, 5))).toBe('hri-hri-al-baraka-derb-omar-2026-12-12-2105.hribak')
    expect(backupFileName('متجر', new Date(2026, 0, 2, 9, 0))).toBe('hri-magasin-2026-01-02-0900.hribak')
  })
})

describe('the list of stopped licences', () => {
  it('is signed by the seller and read by the shop', async () => {
    const seller = await generateKeyPair()
    const text = await signStatusList({ serial: 3, issued: '2026-12-12T10:00:00Z', stopped: [{ id: 'L-0007', reason: 'unpaid' }] }, seller.privateJwk)
    const r = await readStatusList(text, [seller.publicKey])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.list.serial).toBe(3)
    expect(stoppedBy(r.list, 'L-0007')).toEqual({ id: 'L-0007', reason: 'unpaid' })
    expect(stoppedBy(r.list, 'L-0008')).toBeNull()
    expect(stoppedBy(r.list, null)).toBeNull()
  })

  it('is refused when changed, or when signed by someone else', async () => {
    const seller = await generateKeyPair(), other = await generateKeyPair()
    const text = await signStatusList({ serial: 1, issued: '2026-12-12T10:00:00Z', stopped: [] }, seller.privateJwk)
    expect(await readStatusList(text, [other.publicKey])).toEqual({ ok: false, reason: 'signature' })
    const [a, b, c] = text.split('.')
    const forged = `${a}.${b.slice(0, -2)}${b.slice(-2) === 'AA' ? 'BB' : 'AA'}.${c}`
    expect((await readStatusList(forged, [seller.publicKey])).ok).toBe(false)
    expect(await readStatusList('HRI1.x.y', [seller.publicKey])).toEqual({ ok: false, reason: 'format' })
  })
})
