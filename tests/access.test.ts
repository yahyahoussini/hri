// Who may do what: tenant isolation and the three access levels
// (owner, gérant, caissier), checked against the real database functions.
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, freshDb, makeShop, newUser, refused, sale, sql, uuid, type Shop } from './helpers'

let db: PGlite
let a: Shop
let b: Shop

beforeAll(async () => {
  db = await freshDb()
  a = await makeShop(db)
  b = await makeShop(db)
})

describe('the doors are closed by default', () => {
  it('refuses anyone who is not signed in', async () => {
    await expect(as(db, null, 'anon')('my_context')).rejects.toThrow(/permission denied for function/)
    await refused(as(db, null)('my_context'), 'not_signed_in')
  })

  it('gives signed-in users no direct access to the tables', async () => {
    for (const table of ['customers', 'sales', 'products', 'memberships', 'audit_log']) {
      await expect(
        db.transaction(async (tx) => {
          await tx.exec('set local role authenticated')
          await tx.query(`select * from hri.${table}`)
        }),
      ).rejects.toThrow(/permission denied/)
    }
  })

  it('has row level security switched on for every table', async () => {
    const open = await sql(db, `select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
                                 where n.nspname = 'hri' and c.relkind = 'r' and not c.relrowsecurity`)
    expect(open).toEqual([])
  })
})

describe('one shop cannot see or touch another', () => {
  it('refuses members of shop A in shop B, whatever their role', async () => {
    for (const who of [a.owner, a.gerant, a.caissier]) {
      await refused(who('list_products', { p_org: b.org }), 'not_a_member')
      await refused(who('list_customers', { p_org: b.org }), 'not_a_member')
      await refused(who('pos_catalog', { p_org: b.org, p_register: b.register }), 'not_a_member')
    }
    await refused(a.owner('dashboard_summary', { p_org: b.org }), 'not_a_member')
    await refused(a.owner('list_team', { p_org: b.org }), 'not_a_member')
  })

  it("refuses another shop's ids slipped into one's own calls", async () => {
    await refused(a.gerant('create_sale', sale(a, [{ product_id: b.products.sugar, qty: 1 }], { payments: [{ method: 'cash', amount: 8 }] })), 'product_not_found')
    await refused(a.gerant('create_sale', sale(a, [{ product_id: a.products.sugar, qty: 1 }], { customer_id: b.customers.ahmed })), 'customer_not_found')
    await refused(a.gerant('create_sale', { p_org: a.org, p_sale: { client_uuid: uuid(), register_id: b.register, lines: [{ product_id: a.products.sugar, qty: 1 }] } }), 'register_not_found')
    await refused(a.gerant('customer_statement', { p_org: a.org, p_customer: b.customers.ahmed }), 'customer_not_found')
    await refused(a.gerant('adjust_stock', { p_org: a.org, p_warehouse: b.warehouse, p_product: a.products.sugar, p_new_qty: 1, p_note: 'test' }), 'warehouse_not_found')
    await refused(a.gerant('upsert_product', { p_org: a.org, p_product: { id: b.products.sugar, name: 'Volé', price_detail: 1 } }), 'product_not_found')
    await refused(a.owner('set_member_active', { p_org: a.org, p_user: b.caissierId, p_active: false }), 'member_not_found')
  })

  it('shows each member only their own shop', async () => {
    const ctx = await a.caissier('my_context')
    expect(ctx.memberships).toHaveLength(1)
    expect(ctx.memberships[0].org_id).toBe(a.org)
    expect(ctx.memberships[0].role).toBe('caissier')
  })
})

describe('caissier (la caisse)', () => {
  const blocked: Array<[string, (s: Shop) => Record<string, unknown>]> = [
    ['upsert_product', (s) => ({ p_org: s.org, p_product: { name: 'X', price_detail: 1 } })],
    ['upsert_family', (s) => ({ p_org: s.org, p_family: { name: 'X' } })],
    ['adjust_stock', (s) => ({ p_org: s.org, p_warehouse: s.warehouse, p_product: s.products.sugar, p_new_qty: 999, p_note: 'test' })],
    ['transfer_stock', (s) => ({ p_org: s.org, p_transfer: { from_warehouse_id: s.warehouse, to_warehouse_id: s.depot, lines: [{ product_id: s.products.sugar, qty: 1 }] } })],
    ['receive_purchase', (s) => ({ p_org: s.org, p_purchase: { client_uuid: uuid(), warehouse_id: s.warehouse, lines: [{ product_id: s.products.sugar, qty: 1, unit_cost: 1 }], paid: 1 } })],
    ['apply_inventory_count', (s) => ({ p_org: s.org, p_count: { warehouse_id: s.warehouse, lines: [{ product_id: s.products.sugar, counted_qty: 1 }] } })],
    ['dashboard_summary', (s) => ({ p_org: s.org })],
    ['list_team', (s) => ({ p_org: s.org })],
    ['role_matrix', (s) => ({ p_org: s.org })],
    ['invite_member', (s) => ({ p_org: s.org, p_email: 'x@test.ma', p_role: 'caissier' })],
    ['list_cash_sessions', (s) => ({ p_org: s.org })],
    ['list_cheques', (s) => ({ p_org: s.org })],
    ['record_expense', (s) => ({ p_org: s.org, p_expense: { category: 'Thé', amount: 10 } })],
    ['list_suppliers', (s) => ({ p_org: s.org })],
    ['adjust_customer_balance', (s) => ({ p_org: s.org, p_customer: s.customers.ahmed, p_amount: 10, p_note: 'test' })],
    ['update_org_settings', (s) => ({ p_org: s.org, p_settings: { name: 'Piraté' } })],
    ['set_role_permission', (s) => ({ p_org: s.org, p_role: 'caissier', p_permission: 'reports.view', p_allowed: true })],
    ['list_audit', (s) => ({ p_org: s.org })],
  ]
  it.each(blocked)('cannot call %s', async (fn, args) => {
    await refused(a.caissier(fn, args(a)), 'forbidden')
  })

  it('cannot edit a customer, and cannot give credit terms when adding one', async () => {
    await refused(a.caissier('upsert_customer', { p_org: a.org, p_customer: { id: a.customers.ahmed, name: 'Ahmed', credit_limit: 99999 } }), 'forbidden')
    const { id } = await a.caissier('upsert_customer', { p_org: a.org, p_customer: { name: 'Nouveau client', credit_limit: 5000, price_level: 'gros', opening_balance: 300 } })
    const [row] = await sql(db, 'select credit_limit, price_level, balance from hri.customers where id = $1', [id])
    expect(Number(row.credit_limit)).toBe(0)
    expect(row.price_level).toBe('detail')
    expect(Number(row.balance)).toBe(0)
  })

  it('never receives cost prices', async () => {
    const products = await a.caissier('list_products', { p_org: a.org })
    expect(products.every((p: any) => p.cost_price === null)).toBe(true)
    const catalog = await a.caissier('pos_catalog', { p_org: a.org, p_register: a.register })
    expect(JSON.stringify(catalog)).not.toMatch(/cost/)
    const stock = await a.caissier('stock_overview', { p_org: a.org })
    expect(stock.products.every((p: any) => p.cost_price === null && p.stock_value === null)).toBe(true)
  })

  it("sees only their own tickets, and cannot open someone else's", async () => {
    const mine = await a.caissier('create_sale', sale(a, [{ product_id: a.products.tea, qty: 1 }], { payments: [{ method: 'cash', amount: 15 }] }))
    const theirs = await a.gerant('create_sale', sale(a, [{ product_id: a.products.tea, qty: 1 }], { payments: [{ method: 'cash', amount: 15 }] }))
    const list = await a.caissier('list_sales', { p_org: a.org })
    expect(list.map((s: any) => s.id)).toContain(mine.id)
    expect(list.map((s: any) => s.id)).not.toContain(theirs.id)
    await refused(a.caissier('get_sale', { p_org: a.org, p_sale_id: theirs.id }), 'forbidden')
    const all = await a.gerant('list_sales', { p_org: a.org })
    expect(all.map((s: any) => s.id)).toEqual(expect.arrayContaining([mine.id, theirs.id]))
  })
})

describe('gérant (admin)', () => {
  it('runs the shop day to day', async () => {
    await a.gerant('upsert_product', { p_org: a.org, p_product: { name: 'Farine 1 kg', price_detail: 9, price_gros: 8, cost_price: 7 } })
    await a.gerant('dashboard_summary', { p_org: a.org })
    await a.gerant('list_team', { p_org: a.org })
    await a.gerant('stock_overview', { p_org: a.org })
    const products = await a.gerant('list_products', { p_org: a.org })
    expect(products.find((p: any) => p.name === 'Farine 1 kg').cost_price).toBe(7)
  })

  it('does not see profit figures by default', async () => {
    const d = await a.gerant('dashboard_summary', { p_org: a.org })
    expect(d.can_see_profit).toBe(false)
    expect(d.today_profit).toBeNull()
    const o = await a.owner('dashboard_summary', { p_org: a.org })
    expect(o.can_see_profit).toBe(true)
    expect(typeof o.today_profit).toBe('number')
  })

  it('cannot touch the shop settings, the role rights, the log, gérants or the owner', async () => {
    await refused(a.gerant('update_org_settings', { p_org: a.org, p_settings: { cashier_max_discount_pct: 90 } }), 'forbidden')
    await refused(a.gerant('set_role_permission', { p_org: a.org, p_role: 'gerant', p_permission: 'reports.profit', p_allowed: true }), 'forbidden')
    await refused(a.gerant('list_audit', { p_org: a.org }), 'forbidden')
    await refused(a.gerant('invite_member', { p_org: a.org, p_email: 'autre@test.ma', p_role: 'gerant' }), 'forbidden')
    await refused(a.gerant('set_member_role', { p_org: a.org, p_user: a.caissierId, p_role: 'gerant' }), 'forbidden')
    await refused(a.gerant('set_member_active', { p_org: a.org, p_user: a.ownerId, p_active: false }), 'cannot_change_owner')
    await refused(a.gerant('reset_member_pin', { p_org: a.org, p_user: a.ownerId }), 'cannot_change_owner')
    await refused(a.gerant('set_member_active', { p_org: a.org, p_user: a.gerantId, p_active: false }), 'cannot_change_self')
    await refused(a.gerant('transfer_ownership', { p_org: a.org, p_user: a.gerantId }), 'forbidden')
    await refused(a.gerant('upsert_store', { p_org: a.org, p_store: { name: 'Deuxième magasin' } }), 'forbidden')
  })
})

describe('owner', () => {
  it('can do everything in their own shop', async () => {
    const ctx = await a.owner('my_context')
    const all = await sql(db, 'select key from hri.permissions')
    expect(ctx.memberships[0].permissions.sort()).toEqual(all.map((r: any) => r.key).sort())
    await a.owner('list_audit', { p_org: a.org })
    await a.owner('update_org_settings', { p_org: a.org, p_settings: { phone: '0522000000' } })
  })

  it('decides what each role may do, except the locked rights', async () => {
    const s = await makeShop(db)
    // By default a cashier cannot take goods back without a manager.
    const t = await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 2 }], { payments: [{ method: 'cash', amount: 30 }] }))
    const ret = { p_org: s.org, p_return: { client_uuid: uuid(), sale_id: t.id, register_id: s.register, lines: [{ sale_line_id: t.lines[0].id, qty: 1 }], refund: 'cash' } }
    const e = await refused(s.caissier('create_sale_return', ret), 'approval_required')
    expect(e.detail.permissions).toEqual(['sales.return'])
    // The owner switches it on for cashiers of this shop only.
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'sales.return', p_allowed: true })
    const done = await s.caissier('create_sale_return', ret)
    expect(done.cash_refunded).toBe(15)
    // …and another shop's cashiers are not affected.
    const matrixB = await b.owner('role_matrix', { p_org: b.org })
    expect(matrixB.find((p: any) => p.key === 'sales.return').caissier).toBe(false)

    // Switching a right off works the same way.
    await s.owner('set_role_permission', { p_org: s.org, p_role: 'gerant', p_permission: 'catalog.manage', p_allowed: false })
    await refused(s.gerant('upsert_family', { p_org: s.org, p_family: { name: 'X' } }), 'forbidden')
    await s.owner('reset_role_permissions', { p_org: s.org, p_role: 'gerant' })
    await s.gerant('upsert_family', { p_org: s.org, p_family: { name: 'X' } })

    // Locked rights stay with the owner.
    await refused(s.owner('set_role_permission', { p_org: s.org, p_role: 'gerant', p_permission: 'org.manage', p_allowed: true }), 'permission_locked')
    await refused(s.owner('set_role_permission', { p_org: s.org, p_role: 'caissier', p_permission: 'team.manage_all', p_allowed: true }), 'permission_locked')
  })

  it('manages the team: roles, pausing, handing the shop over', async () => {
    const s = await makeShop(db)
    await s.owner('set_member_role', { p_org: s.org, p_user: s.caissierId, p_role: 'gerant' })
    expect((await s.caissier('my_context')).memberships[0].role).toBe('gerant')
    await s.owner('set_member_role', { p_org: s.org, p_user: s.caissierId, p_role: 'caissier' })

    await refused(s.owner('set_member_role', { p_org: s.org, p_user: s.ownerId, p_role: 'caissier' }), 'cannot_change_self')
    await refused(s.owner('set_member_role', { p_org: s.org, p_user: s.gerantId, p_role: 'owner' }), 'bad_role')

    // A paused member is out at once.
    await s.gerant('set_member_active', { p_org: s.org, p_user: s.caissierId, p_active: false })
    await refused(s.caissier('pos_catalog', { p_org: s.org, p_register: s.register }), 'not_a_member')
    expect((await s.caissier('my_context')).memberships).toHaveLength(0)
    await s.gerant('set_member_active', { p_org: s.org, p_user: s.caissierId, p_active: true })
    await s.caissier('pos_catalog', { p_org: s.org, p_register: s.register })

    // There is always exactly one owner.
    await s.owner('transfer_ownership', { p_org: s.org, p_user: s.gerantId })
    const roles = await sql(db, 'select role, count(*)::int as n from hri.memberships where org_id = $1 group by role order by role', [s.org])
    expect(roles).toEqual([{ role: 'caissier', n: 1 }, { role: 'gerant', n: 1 }, { role: 'owner', n: 1 }])
    await refused(s.owner('update_org_settings', { p_org: s.org, p_settings: { name: 'Encore à moi' } }), 'forbidden')
    await s.gerant('update_org_settings', { p_org: s.org, p_settings: { phone: '0600000000' } })
  })
})

describe('invitations', () => {
  it('can only be accepted by the invited email, once, while valid', async () => {
    const s = await makeShop(db)
    const strangerId = await newUser(db, 'stranger@test.ma')
    const invitedId = await newUser(db, 'nadia@test.ma')
    const inv = await s.owner('invite_member', { p_org: s.org, p_email: 'Nadia@Test.ma', p_role: 'caissier', p_full_name: 'Nadia' })
    await refused(as(db, strangerId)('accept_invitation', { p_token: inv.token }), 'invitation_email_mismatch')
    expect((await as(db, invitedId)('my_context')).invitations).toHaveLength(1)
    await as(db, invitedId)('accept_invitation', { p_token: inv.token })
    await refused(as(db, invitedId)('accept_invitation', { p_token: inv.token }), 'invitation_invalid')
    await refused(s.owner('invite_member', { p_org: s.org, p_email: 'nadia@test.ma', p_role: 'caissier' }), 'already_member')

    const lateId = await newUser(db, 'late@test.ma')
    const inv2 = await s.owner('invite_member', { p_org: s.org, p_email: 'late@test.ma', p_role: 'gerant' })
    await s.owner('revoke_invitation', { p_org: s.org, p_invitation: inv2.id })
    await refused(as(db, lateId)('accept_invitation', { p_token: inv2.token }), 'invitation_invalid')
    const inv3 = await s.owner('invite_member', { p_org: s.org, p_email: 'late@test.ma', p_role: 'gerant' })
    await sql(db, `update hri.invitations set expires_at = now() - interval '1 day' where id = $1`, [inv3.id])
    await refused(as(db, lateId)('accept_invitation', { p_token: inv3.token }), 'invitation_invalid')
    await refused(s.owner('invite_member', { p_org: s.org, p_email: 'pas-un-email', p_role: 'caissier' }), 'bad_email')
  })
})

describe('a member tied to one shop', () => {
  it('cannot sell at a till of another shop of the same business', async () => {
    const s = await makeShop(db)
    const second = await s.owner('upsert_store', { p_org: s.org, p_store: { name: 'Magasin Derb Omar', city: 'Casablanca' } })
    await s.owner('set_member_store', { p_org: s.org, p_user: s.caissierId, p_store_id: second.id })
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'cash', amount: 15 }] })), 'wrong_store')
    await refused(s.caissier('pos_catalog', { p_org: s.org, p_register: s.register }), 'wrong_store')
    const ctx = await s.caissier('my_context')
    expect(ctx.memberships[0].stores).toHaveLength(1)
    expect(ctx.memberships[0].registers).toHaveLength(1)
    expect(ctx.memberships[0].registers[0].store_id).toBe(second.id)
  })
})

describe('a shop switched off by the platform', () => {
  it('becomes read only, and only the platform can switch it', async () => {
    const s = await makeShop(db)
    const adminId = await newUser(db, 'platform@brandhub.test')
    await sql(db, 'insert into hri.platform_admins (user_id) values ($1)', [adminId])
    await refused(s.owner('admin_set_org_status', { p_org: s.org, p_status: 'active' }), 'forbidden')
    await refused(s.owner('admin_list_orgs'), 'forbidden')

    await as(db, adminId)('admin_set_org_status', { p_org: s.org, p_status: 'suspended' })
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'cash', amount: 15 }] })), 'org_suspended')
    await refused(s.gerant('upsert_family', { p_org: s.org, p_family: { name: 'X' } }), 'org_suspended')
    await s.owner('list_customers', { p_org: s.org })                     // reading still works
    await s.owner('dashboard_summary', { p_org: s.org })

    await as(db, adminId)('admin_set_org_status', { p_org: s.org, p_status: 'active' })
    await s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'cash', amount: 15 }] }))

    // A trial that has run out is read only too.
    await sql(db, `update hri.organizations set status = 'trial', trial_ends_at = now() - interval '1 day' where id = $1`, [s.org])
    await refused(s.caissier('create_sale', sale(s, [{ product_id: s.products.tea, qty: 1 }], { payments: [{ method: 'cash', amount: 15 }] })), 'trial_ended')
  })
})

describe('manager approval by PIN', () => {
  it('lets one blocked step through, once, for the cashier who asked', async () => {
    const s = await makeShop(db)
    const overLimit = () => sale(s, [{ product_id: s.products.tea, qty: 40 }], { customer_id: s.customers.ahmed })   // 600 DH on a 500 DH limit
    const e = await refused(s.caissier('create_sale', overLimit()), 'approval_required')
    expect(e.detail.permissions).toEqual(['sales.credit_over_limit'])
    expect(e.detail).toMatchObject({ credit_limit: 500, balance: 0, credit: 600 })

    const approvers = await s.caissier('list_approvers', { p_org: s.org, p_permissions: ['sales.credit_over_limit'] })
    expect(approvers.map((x: any) => x.full_name).sort()).toEqual(['Hassan', 'Salma'])

    const ok = await s.caissier('request_approval', { p_org: s.org, p_approver: s.gerantId, p_pin: '2222', p_permissions: ['sales.credit_over_limit'] })
    expect(ok.ok).toBe(true)
    const payload = overLimit()
    ;(payload.p_sale as any).approval_id = ok.approval_id
    const done = await s.caissier('create_sale', payload)
    expect(done.approved_by_name).toBe('Salma')
    expect(done.credit_amount).toBe(600)

    // The same approval cannot be used a second time…
    const again = overLimit()
    ;(again.p_sale as any).approval_id = ok.approval_id
    await refused(s.caissier('create_sale', again), 'approval_invalid')
    // …nor by someone else, nor for a right it does not cover, nor after it expires.
    const fresh = await s.caissier('request_approval', { p_org: s.org, p_approver: s.gerantId, p_pin: '2222', p_permissions: ['sales.credit_over_limit'] })
    const other = overLimit()
    ;(other.p_sale as any).approval_id = fresh.approval_id
    await sql(db, `update hri.approvals set expires_at = now() - interval '1 minute' where id = $1`, [fresh.approval_id])
    await refused(s.caissier('create_sale', other), 'approval_invalid')
    const narrow = await s.caissier('request_approval', { p_org: s.org, p_approver: s.gerantId, p_pin: '2222', p_permissions: ['sales.discount'] })
    const wrongRight = overLimit()
    ;(wrongRight.p_sale as any).approval_id = narrow.approval_id
    await refused(s.caissier('create_sale', wrongRight), 'approval_invalid')
  })

  it('cannot come from someone who does not hold the right, or has no PIN', async () => {
    const s = await makeShop(db)
    const second = await newUser(db, `second-cashier-${uuid()}@test.ma`)
    const inv = await s.gerant('invite_member', { p_org: s.org, p_email: (await sql(db, 'select email from auth.users where id = $1', [second]))[0].email, p_role: 'caissier' })
    await as(db, second)('accept_invitation', { p_token: inv.token })
    await as(db, second)('set_my_pin', { p_org: s.org, p_pin: '9999' })
    const r1 = await s.caissier('request_approval', { p_org: s.org, p_approver: second, p_pin: '9999', p_permissions: ['sales.void'] })
    expect(r1).toEqual({ ok: false, reason: 'approver_not_allowed' })
    await s.owner('reset_member_pin', { p_org: s.org, p_user: s.gerantId })
    const r2 = await s.caissier('request_approval', { p_org: s.org, p_approver: s.gerantId, p_pin: '2222', p_permissions: ['sales.void'] })
    expect(r2).toEqual({ ok: false, reason: 'no_pin' })
    await refused(s.caissier('set_my_pin', { p_org: s.org, p_pin: '12' }), 'bad_pin')
  })

  it('locks a PIN after five wrong tries, and the wrong tries are remembered', async () => {
    const s = await makeShop(db)
    const ask = (pin: string) => s.caissier('request_approval', { p_org: s.org, p_approver: s.gerantId, p_pin: pin, p_permissions: ['sales.void'] })
    for (let left = 4; left >= 1; left--) {
      expect(await ask('0000')).toEqual({ ok: false, reason: 'wrong_pin', attempts_left: left })
    }
    expect((await ask('0000')).reason).toBe('locked')
    expect((await ask('2222')).reason).toBe('locked')        // even the right PIN waits
    const team = await s.owner('list_team', { p_org: s.org })
    expect(team.members.find((m: any) => m.user_id === s.gerantId).pin_locked).toBe(true)
    await sql(db, `update hri.memberships set pin_locked_until = now() - interval '1 second' where user_id = $1`, [s.gerantId])
    expect((await ask('2222')).ok).toBe(true)
    // The PIN itself is never stored.
    const [row] = await sql(db, 'select pin_hash, pin_salt from hri.memberships where user_id = $1', [s.gerantId])
    expect(row.pin_hash).not.toContain('2222')
    expect(row.pin_hash).toHaveLength(64)
  })
})
