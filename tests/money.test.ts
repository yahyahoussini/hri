// Money that leaves the shop for something other than goods: expenses with fixed
// categories, cancelling, recurring bills and their due dates, and what the till's
// day reports about them.
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { freshDb, makeShop, refused, sql, uuid, type Shop } from './helpers'

let db: PGlite
let s: Shop
let session: string
let today: string
const one = async <T = any>(text: string, params: unknown[] = []) => (await sql<T>(db, text, params))[0]
const day = (iso: string, offset: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + offset * 86400000).toISOString().slice(0, 10)
const z = async () => s.gerant('cash_session_summary', { p_org: s.org, p_session: session })
const expense = (who: Shop['owner'], e: Record<string, unknown>) => who('record_expense', { p_org: s.org, p_expense: e })

beforeAll(async () => {
  db = await freshDb()
  s = await makeShop(db)                                                 // the till is open with a 200 DH float
  session = (await one<{ id: string }>(`select id from hri.cash_sessions where org_id = $1 and status = 'open'`, [s.org])).id
  today = (await one<{ d: string }>('select hri.mny_today($1)::text as d', [s.org])).d
})

describe('expenses', () => {
  it('only takes a category from the list, whatever its letter case', async () => {
    const e = await refused(expense(s.gerant, { category: 'Thé', amount: 10 }), 'bad_category')
    expect(e.detail).toMatchObject({ category: 'thé' })
    await refused(expense(s.gerant, { category: '', amount: 10 }), 'bad_category')
    await refused(expense(s.gerant, { category: 'rent', amount: 0 }), 'bad_amount')
    await refused(expense(s.gerant, { category: 'rent', amount: 10, method: 'crypto' }), 'bad_value')
    const { id } = await expense(s.gerant, { category: ' Transport ', amount: 20, note: 'Triporteur' })
    const row = await one(`select category, method, cash_session_id from hri.expenses where id = $1`, [id])
    expect(row).toMatchObject({ category: 'transport', method: 'cash', cash_session_id: null })
    // The table itself refuses a free text, whoever writes it.
    await expect(sql(db, `update hri.expenses set category = 'Divers' where id = $1`, [id])).rejects.toThrow(/expenses_category_code/)
    const list: string[] = (await one<{ c: string[] }>('select hri.expense_categories() as c')).c
    expect(list).toEqual(['rent', 'utilities', 'internet', 'phone', 'transport', 'salary', 'tax', 'insurance', 'maintenance', 'supplies', 'bank', 'other'])
  })

  it('is saved once when the same form is sent twice', async () => {
    const client_uuid = uuid()
    const a = await expense(s.gerant, { category: 'supplies', amount: 35, client_uuid, method: 'bank', receipt_no: 'F-118' })
    const b = await expense(s.gerant, { category: 'supplies', amount: 35, client_uuid, method: 'bank', receipt_no: 'F-118' })
    expect(a).toMatchObject({ duplicate: false })
    expect(b).toMatchObject({ id: a.id, duplicate: true })
    expect(Number((await one(`select count(*) as n from hri.expenses where client_uuid = $1`, [client_uuid])).n)).toBe(1)
  })

  it('refuses a date to come, and a past date for cash that leaves the till now', async () => {
    await refused(expense(s.gerant, { category: 'rent', amount: 100, date: day(today, 1) }), 'bad_date')
    await refused(expense(s.gerant, { category: 'rent', amount: 100, session_id: session, date: day(today, -1) }), 'bad_date')
    await refused(expense(s.gerant, { category: 'rent', amount: 100, method: 'cash_till' }), 'no_open_session')
    const { id } = await expense(s.gerant, { category: 'phone', amount: 99, method: 'bank', date: day(today, -40) })
    const row = await one(`select (created_at at time zone 'Africa/Casablanca')::date::text as d from hri.expenses where id = $1`, [id])
    expect(row.d).toBe(day(today, -40))
  })

  it('takes the cash out of the open till, and the day reports it by category', async () => {
    await s.gerant('cash_in_out', { p_org: s.org, p_session: session, p_kind: 'cash_in', p_amount: 1000, p_note: 'Monnaie de la banque' })
    const a = await expense(s.gerant, { category: 'transport', amount: 50, session_id: session })
    const b = await expense(s.gerant, { category: 'maintenance', amount: 120, method: 'cash_till', session_id: session, note: 'Serrure' })
    await expense(s.gerant, { category: 'transport', amount: 30, method: 'cash_till', session_id: session })
    // Paid from outside the till: the drawer does not move.
    await expense(s.gerant, { category: 'rent', amount: 4000, method: 'bank' })
    let r = await z()
    expect(r).toMatchObject({ cash_in: 1000, expenses: 200, salaries: 0, expected_cash: 1000, expenses_by_category: { transport: 80, maintenance: 120 } })

    // Cancelling the same day puts the cash back in the till's count.
    await refused(s.gerant('cancel_expense', { p_org: s.org, p_expense: b.id, p_reason: '' }), 'reason_required')
    const back = await s.gerant('cancel_expense', { p_org: s.org, p_expense: b.id, p_reason: 'Saisie en double' })
    expect(back).toMatchObject({ id: b.id, cash_back: true })
    r = await z()
    expect(r).toMatchObject({ expenses: 80, expected_cash: 1120, expenses_by_category: { transport: 80 } })
    expect(r.expenses_by_category).not.toHaveProperty('maintenance')
    await refused(s.gerant('cancel_expense', { p_org: s.org, p_expense: b.id, p_reason: 'Encore' }), 'already_cancelled')
    await refused(s.gerant('cancel_expense', { p_org: s.org, p_expense: uuid(), p_reason: 'Rien' }), 'expense_not_found')
    // The books no longer count it, and the journal remembers both steps.
    expect(await sql(db, 'select 1 from hri.expenses where id = $1', [b.id])).toHaveLength(0)
    const log = await sql<{ action: string }>(db, `select action from hri.audit_log where entity_id = $1 order by id`, [b.id])
    expect(log.map((l) => l.action)).toEqual(['expense.recorded', 'expense.cancelled'])
    expect(a.id).toBeTruthy()
  })

  it('lets the gérant cancel the same day only; later it is the owner', async () => {
    const { id } = await expense(s.gerant, { category: 'other', amount: 15, session_id: session })
    await refused(s.caissier('cancel_expense', { p_org: s.org, p_expense: id, p_reason: 'Erreur' }), 'forbidden')
    await sql(db, `update hri.expenses set entered_at = entered_at - interval '2 days' where id = $1`, [id])
    await refused(s.gerant('cancel_expense', { p_org: s.org, p_expense: id, p_reason: 'Erreur de montant' }), 'owner_only_after_day')
    const before = (await z()).expected_cash
    expect(await s.owner('cancel_expense', { p_org: s.org, p_expense: id, p_reason: 'Erreur de montant' })).toMatchObject({ cash_back: true })
    expect((await z()).expected_cash).toBe(before + 15)
  })

  it('lists a period with the total per category, cancelled lines apart', async () => {
    const m = await s.gerant('list_expenses', { p_org: s.org })
    expect(m.from).toBe(`${today.slice(0, 8)}01`)
    expect(m.to).toBe(today)
    const sum = m.by_category.reduce((n: number, c: any) => n + c.amount, 0)
    expect(sum).toBe(m.total)
    expect(m.by_category.find((c: any) => c.category === 'rent')).toMatchObject({ amount: 4000, count: 1 })
    expect(m.expenses.filter((e: any) => e.cancelled).length).toBe(2)
    expect(m.expenses.find((e: any) => e.cancelled)).toMatchObject({ can_cancel: false })
    expect(m.expenses.find((e: any) => e.category === 'rent')).toMatchObject({ method: 'bank', date: today, can_cancel: true, from_till: false })
    const old = await s.gerant('list_expenses', { p_org: s.org, p_from: day(today, -45), p_to: day(today, -35) })
    expect(old).toMatchObject({ total: 99, count: 1 })
    const only = await s.gerant('list_expenses', { p_org: s.org, p_from: day(today, -45), p_to: today, p_category: 'phone' })
    expect(only.expenses).toHaveLength(1)
    await refused(s.gerant('list_expenses', { p_org: s.org, p_from: today, p_to: day(today, -3) }), 'bad_date')
    await refused(s.caissier('list_expenses', { p_org: s.org }), 'forbidden')
  })
})

describe('recurring bills', () => {
  it('finds the next due date, the 31st and February included', async () => {
    const next = async (due: string, period: string, d: number) =>
      (await one<{ d: string }>('select hri.bill_next($1::date, $2, $3)::text as d', [due, period, d])).d
    expect(await next('2027-01-31', 'monthly', 31)).toBe('2027-02-28')
    expect(await next('2027-02-28', 'monthly', 31)).toBe('2027-03-31')
    expect(await next('2028-01-31', 'monthly', 31)).toBe('2028-02-29')          // leap year
    expect(await next('2027-03-31', 'monthly', 31)).toBe('2027-04-30')
    expect(await next('2027-12-05', 'monthly', 5)).toBe('2028-01-05')
    expect(await next('2027-12-30', 'bimonthly', 30)).toBe('2028-02-29')
    expect(await next('2026-11-30', 'quarterly', 30)).toBe('2027-02-28')
    expect(await next('2028-02-29', 'yearly', 29)).toBe('2029-02-28')
  })

  it('keeps a bill, pays it with the real amount and moves to the next due date', async () => {
    const id = uuid()
    const bill = { id, name: 'Loyer du magasin', category: 'rent', amount: 4000, period: 'monthly', due_day: 31, next_due: '2027-01-31' }
    await refused(s.gerant('upsert_bill', { p_org: s.org, p_bill: { ...bill, name: 'L' } }), 'name_required')
    await refused(s.gerant('upsert_bill', { p_org: s.org, p_bill: { ...bill, category: 'loyer' } }), 'bad_category')
    await refused(s.gerant('upsert_bill', { p_org: s.org, p_bill: { ...bill, period: 'weekly' } }), 'bad_value')
    await refused(s.gerant('upsert_bill', { p_org: s.org, p_bill: { ...bill, due_day: 32 } }), 'bad_value')
    await refused(s.caissier('upsert_bill', { p_org: s.org, p_bill: bill }), 'forbidden')
    expect(await s.gerant('upsert_bill', { p_org: s.org, p_bill: bill })).toMatchObject({ id, created: true, next_due: '2027-01-31' })
    // Sent twice: still one bill.
    expect(await s.gerant('upsert_bill', { p_org: s.org, p_bill: bill })).toMatchObject({ id, created: false })
    expect((await s.gerant('list_bills', { p_org: s.org })).bills).toHaveLength(1)

    const client_uuid = uuid()
    const pay = { bill_id: id, client_uuid, amount: 4100, method: 'bank', receipt_no: 'Q-01' }
    const p1 = await s.gerant('pay_bill', { p_org: s.org, p_payment: pay })
    expect(p1).toMatchObject({ paid_due: '2027-01-31', next_due: '2027-02-28', duplicate: false })
    // A double click pays once.
    expect(await s.gerant('pay_bill', { p_org: s.org, p_payment: pay })).toMatchObject({ id: p1.id, duplicate: true, next_due: '2027-02-28' })
    const p2 = await s.gerant('pay_bill', { p_org: s.org, p_payment: { bill_id: id, client_uuid: uuid() } })   // the usual amount
    expect(p2).toMatchObject({ paid_due: '2027-02-28', next_due: '2027-03-31' })
    const rows = await sql<any>(db, `select category, amount, method, bill_due::text as due from hri.expenses where bill_id = $1 order by bill_due`, [id])
    expect(rows.map((r) => [r.category, Number(r.amount), r.method, r.due])).toEqual([['rent', 4100, 'bank', '2027-01-31'], ['rent', 4000, 'cash', '2027-02-28']])

    // Cancelling the last payment makes that due date payable again.
    await s.gerant('cancel_expense', { p_org: s.org, p_expense: p2.id, p_reason: 'Payé deux fois' })
    expect((await s.gerant('list_bills', { p_org: s.org })).bills[0]).toMatchObject({ next_due: '2027-02-28', paid_count: 1, last_amount: 4100 })
  })

  it('sorts what is to pay: overdue, this week, later; and pauses or ends a bill', async () => {
    const mk = async (name: string, next_due: string, amount: number, category = 'utilities') => {
      const id = uuid()
      await s.gerant('upsert_bill', { p_org: s.org, p_bill: { id, name, category, amount, period: 'monthly', due_day: Number(next_due.slice(8)), next_due } })
      return id
    }
    const late = await mk('Eau et électricité', day(today, -4), 650)
    const soon = await mk('Internet fibre', day(today, 3), 349, 'internet')
    const far = await mk('Assurance du local', day(today, 60), 1800, 'insurance')
    const l = await s.gerant('list_bills', { p_org: s.org })
    const state = (id: string) => l.bills.find((b: any) => b.id === id).state
    expect([state(late), state(soon), state(far)]).toEqual(['overdue', 'week', 'later'])
    expect(l.due.overdue).toEqual({ count: 1, amount: 650 })
    expect(l.due.week).toEqual({ count: 1, amount: 349 })
    expect(l.bills[0].id).toBe(late)                                     // the most pressing first
    const due = (await one<{ r: any }>('select hri.charges_due_data($1) as r', [s.org])).r
    expect(due).toMatchObject({ bills_overdue: { count: 1, amount: 650 }, bills_week: { count: 1, amount: 349 }, salaries_due: { count: 0, amount: 0 } })

    // A paused bill is not asked for; when it starts again the due dates that passed are skipped.
    expect(await s.gerant('set_bill_status', { p_org: s.org, p_bill: late, p_status: 'paused' })).toMatchObject({ status: 'paused' })
    expect((await s.gerant('list_bills', { p_org: s.org })).due.overdue.count).toBe(0)
    await refused(s.gerant('pay_bill', { p_org: s.org, p_payment: { bill_id: late, client_uuid: uuid() } }), 'bill_not_active')
    const again = await s.gerant('set_bill_status', { p_org: s.org, p_bill: late, p_status: 'active' })
    expect(again.next_due >= today).toBe(true)
    await s.gerant('set_bill_status', { p_org: s.org, p_bill: far, p_status: 'ended' })
    await refused(s.gerant('pay_bill', { p_org: s.org, p_payment: { bill_id: far, client_uuid: uuid() } }), 'bill_not_active')
    await refused(s.gerant('set_bill_status', { p_org: s.org, p_bill: far, p_status: 'deleted' }), 'bad_value')
    await refused(s.gerant('set_bill_status', { p_org: s.org, p_bill: uuid(), p_status: 'paused' }), 'bill_not_found')
  })

  it('shows the last amounts of a bill and tells when the last one jumped', async () => {
    const id = uuid()
    await s.gerant('upsert_bill', { p_org: s.org, p_bill: { id, name: 'Régie : eau et électricité', category: 'utilities', amount: 600, period: 'monthly', due_day: 10, next_due: day(today, -100) } })
    for (const [amount, ago] of [[580, 95], [610, 65], [600, 35], [910, 2]] as const)
      await s.gerant('pay_bill', { p_org: s.org, p_payment: { bill_id: id, client_uuid: uuid(), amount, method: 'cash', date: day(today, -ago) } })
    const h = await s.gerant('bill_history', { p_org: s.org, p_bill: id })
    expect(h.payments.map((p: any) => p.amount)).toEqual([910, 600, 610, 580])
    expect(h).toMatchObject({ last: 910, average: 596.67, jump: true })
    expect(h.change_pct).toBeGreaterThan(50)
    expect(h.payments[0]).toMatchObject({ date: day(today, -2), method: 'cash' })
    await refused(s.gerant('bill_history', { p_org: s.org, p_bill: uuid() }), 'bill_not_found')
  })
})

describe('the parts', () => {
  it('charges switched off: nothing of it answers, the staff part still works', async () => {
    const t = await makeShop(db, { openTill: false })
    const until = day(today, 200)
    await sql(db, 'select hri.apply_licence($1, $2::jsonb)', [t.org, JSON.stringify({ id: 'L-C', client: 'Test', kind: 'yearly', until, modules: ['staff'], tills: 1 })])
    for (const [fn, args] of [
      ['record_expense', { p_expense: { category: 'other', amount: 10 } }],
      ['list_expenses', {}],
      ['cancel_expense', { p_expense: uuid(), p_reason: 'Erreur' }],
      ['upsert_bill', { p_bill: { name: 'Loyer', category: 'rent', amount: 10, due_day: 1 } }],
      ['list_bills', {}],
      ['pay_bill', { p_payment: { bill_id: uuid(), client_uuid: uuid() } }],
      ['set_bill_status', { p_bill: uuid(), p_status: 'paused' }],
      ['bill_history', { p_bill: uuid() }],
    ] as const) {
      const e = await refused(t.owner(fn, { p_org: t.org, ...args }), 'module_off')
      expect(e.detail).toMatchObject({ module: 'charges' })
    }
    const emp = uuid()
    await t.owner('upsert_employee', { p_org: t.org, p_employee: { id: emp, name: 'Rachid Tazi', start_date: today, pay_kind: 'monthly', amount: 3000 } })
    const adv = await t.owner('staff_entry', { p_org: t.org, p_entry: { client_uuid: uuid(), employee_id: emp, kind: 'advance', amount: 200 } })
    // The advance is still an expense of category "salary", for the reports.
    expect(await sql(db, `select 1 from hri.expenses where id = $1 and category = 'salary'`, [adv.expense_id])).toHaveLength(1)
    expect((await t.owner('list_staff', { p_org: t.org })).employees).toHaveLength(1)
  })
})
