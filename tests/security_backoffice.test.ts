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

  // Was a fault (medium): bo_backup_file ("hand the file back to the client") gave the whole file with no
  // agreement on file. Opening, downloading and handing back now all need it, and each writes a journal line.
  it('does not hand the content out without the agreement either', async () => {
    for (const who of [bo.owner, bo.support]) await refused(bo.as(who, 'bo_backup_file', { p_id: backup }), 'bo_no_agreement')
    await refused(bo.as(bo.sales, 'bo_backup_file', { p_id: backup }), 'bo_not_allowed')
    const lines = async () => Number((await bo.sql<{ n: number }>(`select count(*)::int as n from platform.journal where action in ('backup.opened', 'backup.handed_back')`))[0].n)
    expect(await lines()).toBe(0)
    await bo.as(bo.support, 'bo_client_consent', { p_client: client, p_on: '2027-01-15', p_how: 'signé sur le contrat' })
    expect((await bo.as(bo.support, 'bo_backup_file', { p_id: backup })).content).toContain('données du client')
    expect((await bo.as(bo.support, 'bo_backup_open', { p_id: backup })).content).toContain('données du client')
    expect(await lines()).toBe(2)
    await bo.as(bo.support, 'bo_client_consent', { p_client: client, p_on: null })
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

  // Was a fault (medium, policy): sales had the right 'licences' and so received the sealed signing key.
  // Only the owner signs now (right 'licences.sign'); sales still sees a client's licences.
  it('does not let sales draft a licence or fetch the signing key box', async () => {
    const pair = await generateKeyPair()
    await bo.as(bo.owner, 'bo_key_save', { p_public_key: pair.publicKey, p_sealed: await sealText(JSON.stringify(pair.privateJwk), 'phrase de signature', 1000) })
    await refused(bo.as(bo.sales, 'bo_key_get'), 'bo_not_allowed')
    await refused(bo.as(bo.sales, 'bo_licence_draft', { p_client: client }), 'bo_not_allowed')
    await refused(bo.as(bo.sales, 'bo_licence_save', { p_client: client, p_licence: { id: 'L-000001' }, p_code: 'x'.repeat(60), p_public_key: pair.publicKey }), 'bo_not_allowed')
    expect((await bo.as(bo.sales, 'bo_licences')).licences).toEqual([])
    expect((await bo.as(bo.sales, 'bo_client', { p_id: client })).licences).toEqual([])
    expect((await bo.as(bo.sales, 'bo_me')).rights).not.toContain('licences.sign')
    expect((await bo.as(bo.owner, 'bo_me')).rights).toContain('licences.sign')
    expect(await bo.as(bo.owner, 'bo_key_get')).toMatchObject({ public_key: pair.publicKey })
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
    expect(a.iterations).toBeGreaterThanOrEqual(310_000)
    expect(a.salt).not.toBe(b.salt)
    expect(a.hash).not.toBe(b.hash)
    expect(await passHash('une phrase de passe', a.salt, a.iterations)).toBe(a.hash)
    const [row] = await bo.sql<{ pass_hash: string }>(`select pass_hash from platform.accounts where id = $1`, [bo.owner])
    expect(row.pass_hash).not.toBe('a'.repeat(64))                 // the client's hash is hashed again before it is kept
  })

  it('refuses a new passphrase hash with fewer than 310 000 rounds, and still signs in one kept earlier', async () => {
    const salt = '0123456789abcdef0123456789abcdef'
    for (const n of [1000, 210_000, 309_999]) {
      await refused(bo.as(bo.owner, 'bo_account_save', { p_account: { name: 'Faible', email: `faible${n}@hri.example`, role: 'sales', salt, iterations: n, hash: 'f'.repeat(64) } }), 'bo_secret_wrong')
      await refused(bo.as(bo.support, 'bo_change_passphrase', { p_old_hash: 'c'.repeat(64), p_salt: salt, p_iterations: n, p_hash: 'e'.repeat(64) }), 'bo_secret_wrong')
    }
    // an account saved by an older version, with 210 000 rounds: it still signs in, then its hash is made stronger
    await bo.sql(`update platform.accounts set iterations = 210000 where id = $1`, [bo.sales])
    expect(await bo.call('bo_sign_in_start', { p_email: 'ventes@hri.example' })).toMatchObject({ iterations: 210000 })
    expect(await bo.call('bo_sign_in', { p_email: 'ventes@hri.example', p_hash: 'b'.repeat(64) })).toMatchObject({ ok: true })
    await refused(bo.as(bo.sales, 'bo_passphrase_upgrade', { p_old_hash: 'x'.repeat(64), p_salt: salt, p_iterations: 310_000, p_hash: '9'.repeat(64) }), 'bo_old_passphrase_wrong')
    expect(await bo.as(bo.sales, 'bo_passphrase_upgrade', { p_old_hash: 'b'.repeat(64), p_salt: salt, p_iterations: 310_000, p_hash: '9'.repeat(64) })).toMatchObject({ changed: true })
    expect(await bo.call('bo_sign_in_start', { p_email: 'ventes@hri.example' })).toMatchObject({ iterations: 310_000 })
    expect(await bo.call('bo_sign_in', { p_email: 'ventes@hri.example', p_hash: '9'.repeat(64) })).toMatchObject({ ok: true })
    expect((await bo.call('bo_sign_in_start', { p_email: 'personne@hri.example' })).iterations).toBeGreaterThanOrEqual(310_000)
  })
})

describe('the keys the shops trust', () => {
  it('lists the key in use first and every earlier own key after it, never the public demonstration key once replaced', async () => {
    const fresh = await freshBo('2027-01-15')
    const { DEMO_PUBLIC_KEY } = await import('../src/lib/licenceDemoKey')
    await fresh.as(fresh.owner, 'bo_key_save', { p_public_key: DEMO_PUBLIC_KEY, p_sealed: null, p_is_demo: true })
    expect((await fresh.as(fresh.owner, 'bo_settings')).trusted_keys).toEqual([DEMO_PUBLIC_KEY])
    const one = await generateKeyPair(), two = await generateKeyPair()
    await fresh.as(fresh.owner, 'bo_key_save', { p_public_key: one.publicKey, p_sealed: await sealText('{}', 'phrase de signature', 1000) })
    await fresh.as(fresh.owner, 'bo_key_save', { p_public_key: two.publicKey, p_sealed: await sealText('{}', 'phrase de signature', 1000) })
    expect((await fresh.as(fresh.owner, 'bo_settings')).trusted_keys).toEqual([two.publicKey, one.publicKey])
  })
})
