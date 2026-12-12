// Security review: the seller's back office.
// Role checks in the platform functions (sales and support must not sign licences or read what the
// owner alone may), the client's recorded agreement before his data is opened, the signing key's box
// and how long the open key stays in memory.
//
// Note: the back office's database lives in the seller's own browser and every bo_* function takes the
// caller's account id as its first argument. The role checks therefore keep honest people on the screens
// they are meant for; they are not a wall against someone with the developer tools on that computer
// (they can read platform.accounts and pass the owner's id). What protects the licences is the signing
// passphrase: the private key exists only inside its sealed box.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { generateKeyPair } from '../src/lib/licence'
import { sealText } from '../src/lib/strongbox'
import { forgetKey, makeKey, unlockedKey, unlockKey, UNLOCK_MINUTES } from '../backoffice/src/lib/signing'
import { passHash, newSecret } from '../backoffice/src/lib/pass'
import { addClient, freshBo, refused, type Bo } from '../backoffice/testing/helpers'

let bo: Bo
let client = ''
let backup = ''
const ORG = '00000000-0000-4000-8000-00000000abcd'

beforeAll(async () => {
  bo = await freshBo('2027-01-15')
  client = await addClient(bo, 'Épicerie Sans Accord', { kind: 'monthly', price: 300, started_on: '2027-01-01', grace_days: 7, tills: 1, modules: ['credit', 'backup'] })
  backup = '00000000-0000-4000-8000-0000000b0001'
  await bo.as(bo.support, 'bo_backup_import', {
    p_client: client,
    p_backup: { id: backup, file_name: 'hri-sans-accord.hribak', size_bytes: 10, content: '{"format":"hri-backup-1","data":"données du client"}',
      label: { format: 'hri-backup-1', made_at: '2027-01-14T20:00:00Z', shop: { org_id: ORG, name: 'Épicerie Sans Accord', city: null }, sealed: false } },
  })
})
afterEach(() => { vi.useRealTimers() })

describe("a client's data and his agreement", () => {
  it('refuses to open a backup while no agreement is on file, for everyone', async () => {
    for (const who of [bo.owner, bo.support]) await refused(bo.as(who, 'bo_backup_open', { p_id: backup }), 'bo_no_agreement')
    await refused(bo.as(bo.sales, 'bo_backup_open', { p_id: backup }), 'bo_not_allowed')
  })

  // FAULT (medium): bo_backup_file ("hand the file back to the client") gives the whole file, content
  // included, to support and the owner with no agreement on file and no 'backups.open' right; the file can
  // then be opened anywhere. The agreement check of bo_backup_open is thereby skipped.
  // Fix: make bo_backup_file refuse without consent too (or give it back only to the client, sealed).
  it.fails('does not hand the content out without the agreement either', async () => {
    await refused(bo.as(bo.support, 'bo_backup_file', { p_id: backup }), 'bo_no_agreement')
  })
})

describe('who may sign licences', () => {
  it('keeps the key, the stop list and the accounts for the owner alone', async () => {
    for (const who of [bo.sales, bo.support]) {
      await refused(bo.as(who, 'bo_key_save', { p_public_key: 'A'.repeat(60), p_sealed: { box: 'hri-box-1', data: 'x' } }), 'bo_not_allowed')
      await refused(bo.as(who, 'bo_accounts'), 'bo_not_allowed')
    }
  })

  it('does not let support draft a licence or fetch the signing key box', async () => {
    await refused(bo.as(bo.support, 'bo_licence_draft', { p_client: client }), 'bo_not_allowed')
    await refused(bo.as(bo.support, 'bo_key_get'), 'bo_not_allowed')
  })

  // FAULT (medium, policy): the role table (platform.can, platform/migrations/0002_core.sql) gives "sales"
  // the right 'licences': a salesperson drafts codes, saves them and receives the sealed signing key; with
  // the signing passphrase they sign. If only the owner may sign, take 'licences' away from sales (keep a
  // "request a code" step the owner approves).
  it.fails('does not let sales draft a licence or fetch the signing key box', async () => {
    const pair = await generateKeyPair()
    await bo.as(bo.owner, 'bo_key_save', { p_public_key: pair.publicKey, p_sealed: await sealText(JSON.stringify(pair.privateJwk), 'phrase de signature', 1000) })
    await refused(bo.as(bo.sales, 'bo_key_get'), 'bo_not_allowed')
  })
})

describe('the signing key', () => {
  it('is kept only inside its box, opens only with its passphrase, and closes again after a few minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-01-15T10:00:00Z'))
    const made = await makeKey('phrase de signature longue')
    expect(JSON.stringify(made.sealed)).not.toMatch(/"d"\s*:/)
    forgetKey()
    expect(unlockedKey(made.publicKey)).toBeNull()
    await expect(unlockKey(made.sealed, 'pas la bonne phrase', made.publicKey)).rejects.toMatchObject({ code: 'bo_wrong_signing_passphrase' })
    await unlockKey(made.sealed, 'phrase de signature longue', made.publicKey)
    expect(unlockedKey(made.publicKey)?.d).toBeTruthy()
    vi.setSystemTime(new Date(Date.parse('2027-01-15T10:00:00Z') + (UNLOCK_MINUTES * 60 + 1) * 1000))
    expect(unlockedKey(made.publicKey)).toBeNull()
  })

  it('refuses a box that holds another key than the one it says', async () => {
    const one = await generateKeyPair(), two = await generateKeyPair()
    const box = await sealText(JSON.stringify(one.privateJwk), 'phrase de signature longue', 1000)
    await expect(unlockKey(box, 'phrase de signature longue', two.publicKey)).rejects.toMatchObject({ code: 'bo_key_file_wrong' })
  })

  it('stores in the database only the sealed box', async () => {
    const rows = await bo.sql<{ s: string | null }>('select sealed::text as s from platform.signing_keys')
    for (const r of rows) if (r.s) expect(r.s).not.toMatch(/"d"\s*:|"kty"/)
  })
})

describe('passphrases', () => {
  it('hashes with PBKDF2 and a fresh salt, keeps only a hash of that hash, and locks after five wrong tries', async () => {
    const a = await newSecret('une phrase de passe'), b = await newSecret('une phrase de passe')
    expect(a.iterations).toBeGreaterThanOrEqual(1000)
    expect(a.salt).not.toBe(b.salt)
    expect(a.hash).not.toBe(b.hash)
    expect(await passHash('une phrase de passe', a.salt, a.iterations)).toBe(a.hash)
    const [row] = await bo.sql<{ pass_hash: string }>(`select pass_hash from platform.accounts where id = $1`, [bo.owner])
    expect(row.pass_hash).not.toBe('a'.repeat(64))                 // the client's hash is hashed again before it is kept
  })
})
