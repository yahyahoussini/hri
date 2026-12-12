// Security fixes in the core: the slow PIN hash, approvals tied to one act, set_cheque_status checking first.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { callFn } from '../src/lib/pgrpc'
import { as, freshDb, makeShop, newUser, refused, sale, sql, type Shop } from './helpers'

let db: PGlite
let s: Shop

const v1 = (salt: string, pin: string) => createHash('sha256').update(`${salt}:${pin}`).digest('hex')
const local = (fn: string, args: Record<string, unknown>) => callFn(db, null, fn, args, { schema: 'hri_local', role: null })
const pinRow = async (user: string) =>
  (await sql<{ pin_hash: string; pin_salt: string; pin_failed: number }>(db,
    'select pin_hash, pin_salt, pin_failed from hri.memberships where org_id = $1 and user_id = $2', [s.org, user]))[0]
const session = async () => (await s.caissier('my_context')).memberships[0].registers[0].open_session.id as string
const askFor = (forWhat: unknown, pin = '2222', perms = ['cash.manage']) =>
  s.caissier('request_approval', { p_org: s.org, p_approver: s.gerantId, p_pin: pin, p_permissions: perms, p_for: forWhat })
const cash = (kind: 'cash_in' | 'cash_out', amount: number, approval?: string) => async () =>
  s.caissier('cash_in_out', { p_org: s.org, p_session: await session(), p_kind: kind, p_amount: amount, p_note: 'retrait', p_approval_id: approval ?? null })
const ticket = () => s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'cash', amount: 15 }] }))

/** Asks the step without approval, and returns what the refusal says it is. */
async function stepOf(run: () => Promise<unknown>): Promise<any> {
  return (await refused(run(), 'approval_required')).detail
}

beforeAll(async () => {
  db = await freshDb()
  await db.exec(readFileSync(new URL('../db/local_100_shop.sql', import.meta.url), 'utf8'))
  s = await makeShop(db)
})

describe('the PIN hash', () => {
  it('is many rounds of SHA-256, marked with its version and cost in the salt', async () => {
    const r = await pinRow(s.gerantId)
    expect(r.pin_salt).toMatch(/^v2\$200000\$.+/)
    expect(r.pin_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(r.pin_hash).not.toBe(v1(r.pin_salt.split('$')[2], '2222'))
    // hri.pin_hash keeps its contract: for the right PIN it equals what is stored (local sign-in compares with it)
    const [x] = await sql<{ h: string }>(db, 'select hri.pin_hash($1, $2) as h', [r.pin_salt, '2222'])
    expect(x.h).toBe(r.pin_hash)
  })

  it('accepts a PIN kept the old way (one round, bare salt) once, and keeps it the new way from then on', async () => {
    // A row written past the trigger, as an old backup restored with triggers off would be.
    await sql(db, 'alter table hri.memberships disable trigger memberships_pin_strong')
    try {
      await sql(db, 'update hri.memberships set pin_salt = $3, pin_hash = $4 where org_id = $1 and user_id = $2', [s.org, s.gerantId, 'old-salt', v1('old-salt', '2222')])
    } finally {
      await sql(db, 'alter table hri.memberships enable trigger memberships_pin_strong')
    }
    // Local sign-in (hri_local.sign_in compares with hri.pin_hash) still lets them in.
    expect(await local('sign_in', { p_org: s.org, p_user: s.gerantId, p_pin: '2222' })).toMatchObject({ ok: true })
    // An approval checks it and brings it up.
    expect((await askFor({ act: 'open_drawer', target: 'C1' })).ok).toBe(true)
    const r = await pinRow(s.gerantId)
    expect(r.pin_salt).toBe('v2$200000$old-salt')
    expect(r.pin_hash).not.toBe(v1('old-salt', '2222'))
    // The old value is no longer kept anywhere, and the PIN still works both ways.
    expect((await askFor({ act: 'open_drawer', target: 'C1' })).ok).toBe(true)
    expect(await local('sign_in', { p_org: s.org, p_user: s.gerantId, p_pin: '2222' })).toMatchObject({ ok: true })
    expect((await askFor({ act: 'open_drawer', target: 'C1' }, '2223')).reason).toBe('wrong_pin')
    await askFor({ act: 'open_drawer', target: 'C1' })            // the right PIN clears the count again
  }, 30_000)

  it('takes an old-kind PIN up at once when it is written with the trigger on (a restore, an old program file)', async () => {
    await sql(db, 'update hri.memberships set pin_salt = $3, pin_hash = $4 where org_id = $1 and user_id = $2', [s.org, s.gerantId, 'restored', v1('restored', '2222')])
    const r = await pinRow(s.gerantId)
    expect(r.pin_salt).toBe('v2$200000$restored')
    expect(await local('sign_in', { p_org: s.org, p_user: s.gerantId, p_pin: '2222' })).toMatchObject({ ok: true })
    // local functions that set a PIN with a bare salt get the strong kind too
    await local('set_member_pin', { p_org: s.org, p_user: s.caissierId, p_pin: '3333' }).catch(() => undefined)
    for (const row of await sql<{ pin_salt: string }>(db, 'select pin_salt from hri.memberships where pin_hash is not null')) {
      expect(row.pin_salt).toMatch(/^v2\$200000\$/)
    }
  }, 30_000)

  it('still locks after five wrong PINs, the right one included while locked', async () => {
    const g = await newUser(db, 'gerant-secfix@test.ma')
    const inv = await s.owner('invite_member', { p_org: s.org, p_email: 'gerant-secfix@test.ma', p_role: 'gerant', p_full_name: 'Samira' })
    await as(db, g)('accept_invitation', { p_token: inv.token })
    await as(db, g)('set_my_pin', { p_org: s.org, p_pin: '4444' })
    const ask = (pin: string) => s.caissier('request_approval', { p_org: s.org, p_approver: g, p_pin: pin, p_permissions: ['sales.void'] })
    for (let left = 4; left >= 1; left--) expect(await ask('0000')).toEqual({ ok: false, reason: 'wrong_pin', attempts_left: left })
    expect((await ask('0000')).reason).toBe('locked')
    expect((await ask('4444')).reason).toBe('locked')
    expect((await local('sign_in', { p_org: s.org, p_user: g, p_pin: '4444' }) as any).reason).toBe('locked')
    await sql(db, `update hri.memberships set pin_locked_until = now() - interval '1 second' where user_id = $1`, [g])
    expect((await ask('4444')).ok).toBe(true)
  }, 30_000)
})

describe('an approval for one act', () => {
  it('tells the till what it is for: the act, the till, the sum, and who asks', async () => {
    const step = await stepOf(cash('cash_out', 50))
    expect(step.permissions).toEqual(['cash.manage'])
    expect(step.for).toEqual({ act: 'cash_out', target: 'C1', amount: 50 })
    expect(typeof step.requested_by).toBe('string')
    expect((await stepOf(() => s.caissier('open_drawer', { p_org: s.org, p_register: s.register }))).for).toEqual({ act: 'open_drawer', target: 'C1' })
  })

  it('is refused for another act', async () => {
    const out = await askFor((await stepOf(cash('cash_out', 50))).for)
    await refused(cash('cash_in', 50, out.approval_id)(), 'approval_invalid')
    await refused(s.caissier('open_drawer', { p_org: s.org, p_register: s.register, p_approval_id: out.approval_id }), 'approval_invalid')
    expect(await cash('cash_out', 50, out.approval_id)()).toEqual({ ok: true })
  })

  it('is refused for a larger sum, and good for the sum approved or less', async () => {
    const a = await askFor((await stepOf(cash('cash_out', 50))).for)
    await refused(cash('cash_out', 5000, a.approval_id)(), 'approval_invalid')
    await refused(cash('cash_out', 50.01, a.approval_id)(), 'approval_invalid')
    expect(await cash('cash_out', 40, a.approval_id)()).toEqual({ ok: true })
  })

  it('is refused a second time', async () => {
    const a = await askFor((await stepOf(cash('cash_out', 20))).for)
    expect(await cash('cash_out', 20, a.approval_id)()).toEqual({ ok: true })
    await refused(cash('cash_out', 20, a.approval_id)(), 'approval_invalid')
  })

  it('is refused once expired', async () => {
    const a = await askFor((await stepOf(cash('cash_out', 20))).for)
    await sql(db, `update hri.approvals set expires_at = now() - interval '1 second' where id = $1`, [a.approval_id])
    await refused(cash('cash_out', 20, a.approval_id)(), 'approval_invalid')
  })

  it('is refused for another ticket than the one it was given for', async () => {
    const t1 = await ticket()
    const t2 = await ticket()
    const step = await stepOf(() => s.caissier('void_sale', { p_org: s.org, p_sale_id: t1.id, p_reason: 'erreur de saisie' }))
    expect(step.for).toEqual({ act: 'void_sale', target: t1.ticket_code })
    const a = await askFor(step.for, '2222', ['sales.void'])
    await refused(s.caissier('void_sale', { p_org: s.org, p_sale_id: t2.id, p_reason: 'erreur de saisie', p_approval_id: a.approval_id }), 'approval_invalid')
    expect((await s.caissier('void_sale', { p_org: s.org, p_sale_id: t1.id, p_reason: 'erreur de saisie', p_approval_id: a.approval_id })).status).toBe('voided')
  })

  it('refuses a "for" that is not an act with plain figures', async () => {
    await refused(askFor(['open the drawer']), 'bad_value')
    await refused(askFor({ act: 'cash_out', amount: '5000' }), 'bad_value')
    await refused(askFor({ target: 'C1' }), 'bad_value')
  })
})

describe('set_cheque_status', () => {
  it('checks the caller before it reads a cheque', async () => {
    const [f] = await sql<{ src: string }>(db, `select p.prosrc as src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'set_cheque_status'`)
    const firstRead = f.src.search(/from\s+hri\.cheques/)
    const firstCheck = f.src.search(/hri\.require\(/)
    expect(firstCheck).toBeGreaterThanOrEqual(0)
    expect(firstCheck).toBeLessThan(firstRead)
    // A caissier (neither right) is refused whether or not the cheque exists, so nothing about it shows.
    const [c] = await sql<{ id: string }>(db, `insert into hri.cheques (org_id, customer_id, number, amount, due_date, source_type, created_by)
       values ($1, $2, 'CHQ-1', 100, current_date, 'sale', $3) returning id`, [s.org, s.customers.omar, s.ownerId])
    const real = await refused(s.caissier('set_cheque_status', { p_org: s.org, p_cheque: c.id, p_status: 'cleared' }), 'forbidden')
    const none = await refused(s.caissier('set_cheque_status', { p_org: s.org, p_cheque: s.org, p_status: 'cleared' }), 'forbidden')
    expect(real.detail).toEqual(none.detail)
  })
})
