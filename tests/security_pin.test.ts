// Security review: PINs and manager approvals.
// How PINs are kept and checked, the lock-out, and whether an approval can be played again,
// used for another step, or used by another person; who may set or clear whose PIN.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { callFn } from '../src/lib/pgrpc'
import { as, freshDb, makeShop, newUser, refused, sale, sql, type Rpc, type Shop } from './helpers'

let db: PGlite
let s: Shop
let other: Shop
let caissier2: Rpc, caissier2Id: string

const approve = (who: Rpc, perms: string[], pin = '2222', approver = s.gerantId) =>
  who('request_approval', { p_org: s.org, p_approver: approver, p_pin: pin, p_permissions: perms })
const session = async () => (await s.caissier('my_context')).memberships[0].registers[0].open_session.id as string
const local = (fn: string, args: Record<string, unknown>, user: string | null) => callFn(db, user, fn, args, { schema: 'hri_local', role: null })

beforeAll(async () => {
  db = await freshDb()
  await db.exec(readFileSync(new URL('../db/local_100_shop.sql', import.meta.url), 'utf8'))
  s = await makeShop(db)
  other = await makeShop(db)
  caissier2Id = await newUser(db, 'caissier-deux@test.ma')
  caissier2 = as(db, caissier2Id)
  const inv = await s.gerant('invite_member', { p_org: s.org, p_email: 'caissier-deux@test.ma', p_role: 'caissier', p_full_name: 'Karim' })
  await caissier2('accept_invitation', { p_token: inv.token })
})

describe('how a PIN is kept', () => {
  it('is salted: two people with the same PIN do not share a hash, and the PIN itself is nowhere', async () => {
    await s.caissier('set_my_pin', { p_org: s.org, p_pin: '2222' })
    const rows = await sql<{ user_id: string; pin_hash: string; pin_salt: string }>(db,
      'select user_id, pin_hash, pin_salt from hri.memberships where org_id = $1 and user_id = any($2)', [s.org, [s.gerantId, s.caissierId]])
    expect(rows).toHaveLength(2)
    expect(rows[0].pin_hash).not.toBe(rows[1].pin_hash)
    expect(rows[0].pin_salt).not.toBe(rows[1].pin_salt)
    for (const r of rows) expect(r.pin_hash).not.toContain('2222')
  })

  it('never hands a PIN hash or salt to the screens', async () => {
    const answers = [
      await s.owner('my_context'), await s.owner('list_team', { p_org: s.org }),
      await s.caissier('list_approvers', { p_org: s.org, p_permissions: ['sales.void'] }),
      await local('people', { p_org: s.org }, null),
    ]
    for (const x of answers) expect(JSON.stringify(x)).not.toMatch(/pin_hash|pin_salt|[0-9a-f]{64}/)
  })

  // FAULT (medium): hri.pin_hash is one round of SHA-256 over salt:PIN, and a PIN is 4 to 6 digits.
  // Whoever gets a copy of the database (an unsealed backup file, the shop's computer) finds every
  // PIN, the owner's included, in well under a second. A slow hash (pgcrypto crypt() with bf, or
  // PBKDF2 in the program) raises the cost; keeping PINs out of unsealed backups removes the copy.
  it.fails('cannot be recovered from a copy of the database in a second', async () => {
    const [row] = await sql<{ pin_hash: string; pin_salt: string }>(db, 'select pin_hash, pin_salt from hri.memberships where org_id = $1 and user_id = $2', [s.org, s.ownerId])
    const started = Date.now()
    let found: string | null = null
    for (let n = 0; n < 10_000 && !found; n++) {
      const pin = String(n).padStart(4, '0')
      if (createHash('sha256').update(`${row.pin_salt}:${pin}`).digest('hex') === row.pin_hash) found = pin
    }
    expect(found === '1111' && Date.now() - started < 1000).toBe(false)
  })
})

describe('the lock-out', () => {
  it('locks a manager after five wrong PINs, refuses the right PIN while locked, and counts sign-in and approval together', async () => {
    const g = await newUser(db, 'gerant-lock@test.ma')
    const inv = await s.owner('invite_member', { p_org: s.org, p_email: 'gerant-lock@test.ma', p_role: 'gerant', p_full_name: 'Nadia' })
    await as(db, g)('accept_invitation', { p_token: inv.token })
    await as(db, g)('set_my_pin', { p_org: s.org, p_pin: '4321' })
    for (let i = 0; i < 3; i++) expect((await approve(s.caissier, ['sales.void'], '0000', g)).reason).toBe('wrong_pin')
    expect((await local('sign_in', { p_org: s.org, p_user: g, p_pin: '0000' }, null) as any).reason).toBe('wrong_pin')
    expect((await approve(s.caissier, ['sales.void'], '0000', g)).reason).toBe('locked')       // the fifth, across both doors
    expect((await approve(s.caissier, ['sales.void'], '4321', g)).reason).toBe('locked')
    expect((await local('sign_in', { p_org: s.org, p_user: g, p_pin: '4321' }, null) as any).reason).toBe('locked')
    const audit = await sql(db, `select 1 from hri.audit_log where org_id = $1 and action in ('approval.wrong_pin', 'signin.locked')`, [s.org])
    expect(audit.length).toBeGreaterThan(0)
    // After the quarter of an hour, the right PIN works again.
    await sql(db, `update hri.memberships set pin_locked_until = now() - interval '1 second' where user_id = $1`, [g])
    expect((await approve(s.caissier, ['sales.void'], '4321', g)).ok).toBe(true)
  })

})

describe('an approval', () => {
  it('works once: played again, it is refused', async () => {
    const t = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'cash', amount: 15 }] }))
    const t2 = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'cash', amount: 15 }] }))
    const a = await approve(s.caissier, ['sales.void'])
    await s.caissier('void_sale', { p_org: s.org, p_sale_id: t.id, p_reason: 'erreur de saisie', p_approval_id: a.approval_id })
    await refused(s.caissier('void_sale', { p_org: s.org, p_sale_id: t2.id, p_reason: 'erreur de saisie', p_approval_id: a.approval_id }), 'approval_invalid')
  })

  it('belongs to the person who asked for it: another caissier cannot use it', async () => {
    await caissier2('set_my_pin', { p_org: s.org, p_pin: '5555' })
    const t = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'cash', amount: 15 }] }))
    const a = await approve(s.caissier, ['sales.void'])
    await refused(caissier2('void_sale', { p_org: s.org, p_sale_id: t.id, p_reason: 'erreur de saisie', p_approval_id: a.approval_id }), 'approval_invalid')
  })

  it('covers only the rights it names', async () => {
    const t = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'cash', amount: 15 }] }))
    const a = await approve(s.caissier, ['sales.discount'])
    await refused(s.caissier('void_sale', { p_org: s.org, p_sale_id: t.id, p_reason: 'erreur de saisie', p_approval_id: a.approval_id }), 'approval_invalid')
  })

  it('is refused once expired, once the approver is paused, or in another shop', async () => {
    const t = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'cash', amount: 15 }] }))
    const old = await approve(s.caissier, ['sales.void'])
    await sql(db, `update hri.approvals set expires_at = now() - interval '1 second' where id = $1`, [old.approval_id])
    await refused(s.caissier('void_sale', { p_org: s.org, p_sale_id: t.id, p_reason: 'erreur de saisie', p_approval_id: old.approval_id }), 'approval_invalid')

    const a = await approve(s.caissier, ['sales.void'])
    await sql(db, 'update hri.memberships set is_active = false where org_id = $1 and user_id = $2', [s.org, s.gerantId])
    try {
      await refused(s.caissier('void_sale', { p_org: s.org, p_sale_id: t.id, p_reason: 'erreur de saisie', p_approval_id: a.approval_id }), 'approval_invalid')
    } finally {
      await sql(db, 'update hri.memberships set is_active = true where org_id = $1 and user_id = $2', [s.org, s.gerantId])
    }
    const mine = await approve(s.caissier, ['sales.void'])
    const theirs = await other.caissier('create_sale', sale(other, [{ product_id: other.products.tea, qty: 1 }], { payments: [{ method: 'cash', amount: 15 }] }))
    await refused(other.caissier('void_sale', { p_org: other.org, p_sale_id: theirs.id, p_reason: 'erreur de saisie', p_approval_id: mine.approval_id }), 'approval_invalid')
  })

  it("cannot be granted by a manager of another shop, nor with a caissier's own PIN", async () => {
    expect((await approve(s.caissier, ['sales.void'], '2222', other.gerantId)).ok).toBe(false)
    expect((await approve(s.caissier, ['sales.void'], '2222', s.caissierId)).reason).toBe('approver_not_allowed')
  })

  // FAULT (medium): an approval names rights only, not the step, the amount or the ticket it was
  // given for. A manager who types their PIN to let the caissier open the drawer has, for the next
  // five minutes, also let them take any sum out of it (cash_in_out needs the same right).
  // Fix: store the step and its key figures with the approval (request_approval gets p_for, e.g.
  // {act:'drawer'} or {act:'cash_out', amount:50}) and have hri.authorize compare them.
  it.fails('given to open the drawer, cannot be spent on taking 5 000 DH out of it', async () => {
    const a = await approve(s.caissier, ['cash.manage'])
    // the manager believes this is for the drawer; the caissier uses it for a cash withdrawal instead
    await refused(s.caissier('cash_in_out', { p_org: s.org, p_session: await session(), p_kind: 'cash_out', p_amount: 5000, p_note: 'retrait', p_approval_id: a.approval_id }), 'approval_invalid')
  })
})

describe('who may set or clear whose PIN', () => {
  it('lets a caissier change only their own PIN', async () => {
    await refused(s.caissier('reset_member_pin', { p_org: s.org, p_user: caissier2Id }), 'forbidden')
    await refused(s.caissier('reset_member_pin', { p_org: s.org, p_user: s.gerantId }), 'forbidden')
    await refused(local('set_member_pin', { p_org: s.org, p_user: s.ownerId, p_pin: '9999' }, s.caissierId), 'forbidden')
    await refused(local('set_member_pin', { p_org: s.org, p_user: caissier2Id, p_pin: '9999' }, s.caissierId), 'forbidden')
    await refused(local('add_person', { p_org: s.org, p_name: 'Faux gérant', p_role: 'gerant', p_pin: '9999' }, s.caissierId), 'forbidden')
    const before = await sql<{ pin_hash: string }>(db, 'select pin_hash from hri.memberships where org_id = $1 and user_id = $2', [s.org, s.gerantId])
    await s.caissier('set_my_pin', { p_org: s.org, p_pin: '7777' })
    const after = await sql<{ pin_hash: string }>(db, 'select pin_hash from hri.memberships where org_id = $1 and user_id = $2', [s.org, s.gerantId])
    expect(after).toEqual(before)
  })

  it("lets a gérant reset a caissier's PIN but never the owner's or another gérant's", async () => {
    await s.gerant('reset_member_pin', { p_org: s.org, p_user: caissier2Id })
    await refused(s.gerant('reset_member_pin', { p_org: s.org, p_user: s.ownerId }), 'cannot_change_owner')
    await refused(local('set_member_pin', { p_org: s.org, p_user: s.ownerId, p_pin: '9999' }, s.gerantId), 'cannot_change_owner')
    await refused(s.gerant('reset_member_pin', { p_org: s.org, p_user: s.gerantId }), 'cannot_change_self')
    await refused(s.owner('reset_member_pin', { p_org: s.org, p_user: other.caissierId }), 'member_not_found')
  })

  it('refuses a local step that names a person of another shop', async () => {
    await refused(local('set_member_pin', { p_org: s.org, p_user: other.caissierId, p_pin: '9999' }, s.ownerId), 'member_not_found')
    await refused(local('set_member_pin', { p_org: other.org, p_user: other.caissierId, p_pin: '9999' }, s.ownerId), 'not_a_member')
  })

  it('keeps the program’s own PIN functions out of reach of the app role', async () => {
    await expect(callFn(db, s.caissierId, 'set_member_pin', { p_org: s.org, p_user: s.ownerId, p_pin: '9999' }, { schema: 'hri_local', role: 'authenticated' }))
      .rejects.toThrow(/permission denied/)
    await expect(callFn(db, s.caissierId, 'sign_in', { p_org: s.org, p_user: s.ownerId, p_pin: '1111' }, { schema: 'hri_local', role: 'authenticated' }))
      .rejects.toThrow(/permission denied/)
  })
})

