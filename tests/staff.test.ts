// Employees and their month: advances, bonuses, deductions, absences, the rest to
// pay, months settled once and in order, and what happens to the till's cash.
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { freshDb, makeShop, refused, sql, uuid, type Shop } from './helpers'

let db: PGlite
let s: Shop
let session: string
let today: string
let cur: string     // first day of this month
let prev: string    // first day of last month
const one = async <T = any>(text: string, params: unknown[] = []) => (await sql<T>(db, text, params))[0]
const hire = async (who: Shop, e: Record<string, unknown>) => {
  const id = uuid()
  await who.owner('upsert_employee', { p_org: who.org, p_employee: { id, start_date: '2020-01-06', pay_kind: 'monthly', pay_day: 30, ...e } })
  return id
}
const entry = (e: Record<string, unknown>, who = s.owner) => who('staff_entry', { p_org: s.org, p_entry: { client_uuid: uuid(), ...e } })
const month = async (employee: string, m: string) =>
  (await s.owner('list_staff', { p_org: s.org, p_month: m })).employees.find((e: any) => e.id === employee).month
const z = async () => s.gerant('cash_session_summary', { p_org: s.org, p_session: session })

beforeAll(async () => {
  db = await freshDb()
  s = await makeShop(db)
  session = (await one<{ id: string }>(`select id from hri.cash_sessions where org_id = $1 and status = 'open'`, [s.org])).id
  today = (await one<{ d: string }>('select hri.mny_today($1)::text as d', [s.org])).d
  cur = `${today.slice(0, 8)}01`
  prev = (await one<{ d: string }>('select hri.mny_add_months($1::date, -1)::text as d', [cur])).d
})

describe('who may manage the staff', () => {
  it('is the owner alone unless the owner decides otherwise', async () => {
    const e = { name: 'Rachid Tazi', start_date: today, pay_kind: 'monthly', amount: 3000 }
    for (const who of [s.gerant, s.caissier]) {
      const r = await refused(who('upsert_employee', { p_org: s.org, p_employee: e }), 'forbidden')
      expect(r.detail).toMatchObject({ permission: 'staff.manage' })
      await refused(who('list_staff', { p_org: s.org }), 'forbidden')
      await refused(who('staff_entry', { p_org: s.org, p_entry: { client_uuid: uuid(), employee_id: uuid(), kind: 'advance', amount: 10 } }), 'forbidden')
      await refused(who('pay_salary', { p_org: s.org, p_payment: { client_uuid: uuid(), employee_id: uuid() } }), 'forbidden')
      await refused(who('employee_statement', { p_org: s.org, p_employee: uuid() }), 'forbidden')
    }
  })

  it('checks what is typed for an employee and keeps no identity number', async () => {
    const ok = { name: 'Rachid Tazi', start_date: '2024-03-01', pay_kind: 'monthly', amount: 3000 }
    await refused(s.owner('upsert_employee', { p_org: s.org, p_employee: { ...ok, name: 'R' } }), 'name_required')
    await refused(s.owner('upsert_employee', { p_org: s.org, p_employee: { ...ok, pay_kind: 'weekly' } }), 'bad_value')
    await refused(s.owner('upsert_employee', { p_org: s.org, p_employee: { ...ok, amount: 0 } }), 'bad_amount')
    await refused(s.owner('upsert_employee', { p_org: s.org, p_employee: { ...ok, pay_day: 0 } }), 'bad_value')
    await refused(s.owner('upsert_employee', { p_org: s.org, p_employee: { ...ok, left_on: '2024-01-01' } }), 'bad_date')
    await refused(s.owner('upsert_employee', { p_org: s.org, p_employee: { ...ok, user_id: uuid() } }), 'member_not_found')
    const cols = await sql<{ column_name: string }>(db, `select column_name from information_schema.columns where table_schema = 'hri' and table_name = 'employees'`)
    expect(cols.map((c) => c.column_name).filter((c) => /cin|cnss|identity|social|national/.test(c))).toEqual([])
  })
})

describe('the month of an employee', () => {
  let rachid: string
  it('counts the salary, absences, bonuses, deductions and advances', async () => {
    rachid = await hire(s, { name: 'Rachid Tazi', job: 'Magasinier', amount: 3000, first_month: prev, user_id: s.caissierId })
    expect(await month(rachid, prev)).toMatchObject({ settled: false, base: 3000, advances: 0, net: 3000, rest: 3000, carry_in: 0 })

    await refused(entry({ employee_id: rachid, kind: 'advance', amount: 0, month: prev }), 'bad_amount')
    await refused(entry({ employee_id: rachid, kind: 'loan', amount: 10, month: prev }), 'bad_value')
    await refused(entry({ employee_id: rachid, kind: 'days', qty: 3, month: prev }), 'entry_not_for_pay_kind')
    await refused(entry({ employee_id: uuid(), kind: 'bonus', amount: 10 }), 'employee_not_found')
    await refused(entry({ employee_id: rachid, kind: 'bonus', amount: 10, month: '2019-01-01' }), 'bad_month')

    const client_uuid = uuid()
    const adv = { client_uuid, employee_id: rachid, kind: 'advance', amount: 500, month: prev, method: 'cash' }
    const a = await s.owner('staff_entry', { p_org: s.org, p_entry: adv })
    // A double click gives the advance once.
    expect(await s.owner('staff_entry', { p_org: s.org, p_entry: adv })).toMatchObject({ id: a.id, duplicate: true })
    await entry({ employee_id: rachid, kind: 'absence', qty: 2, month: prev })                      // 2 × 3000 / 26
    await entry({ employee_id: rachid, kind: 'absence', qty: 1, unpaid: false, month: prev })       // a paid day off takes nothing
    await entry({ employee_id: rachid, kind: 'bonus', amount: 100, month: prev })
    await entry({ employee_id: rachid, kind: 'deduction', amount: 50, month: prev, note: 'Casse' })
    expect(await month(rachid, prev)).toMatchObject({
      base: 3000, absence_days: 2, absence_amount: 230.77, bonuses: 100, deductions: 50, advances: 500, net: 2319.23, rest: 2319.23, carry_out: 0 })
    // The advance is in the expenses, under "salary", once.
    const exp = await sql<any>(db, `select category, amount, employee_id from hri.expenses where employee_id = $1`, [rachid])
    expect(exp).toHaveLength(1)
    expect(exp[0]).toMatchObject({ category: 'salary', employee_id: rachid })
    expect(Number(exp[0].amount)).toBe(500)
  })

  it('is settled in one step, once, and in order', async () => {
    // The month before must be closed first.
    const e = await refused(s.owner('pay_salary', { p_org: s.org, p_payment: { client_uuid: uuid(), employee_id: rachid, month: cur } }), 'previous_month_open')
    expect(e.detail).toMatchObject({ month: prev })
    const client_uuid = uuid()
    const pay = { client_uuid, employee_id: rachid, month: prev, method: 'bank' }
    const p = await s.owner('pay_salary', { p_org: s.org, p_payment: pay })
    expect(p).toMatchObject({ month: prev, paid: 2319.23, carry: 0, settled: true, duplicate: false })
    // The same click again changes nothing; another attempt is refused.
    expect(await s.owner('pay_salary', { p_org: s.org, p_payment: pay })).toMatchObject({ paid: 2319.23, duplicate: true })
    await refused(s.owner('pay_salary', { p_org: s.org, p_payment: { client_uuid: uuid(), employee_id: rachid, month: prev } }), 'month_settled')
    await refused(entry({ employee_id: rachid, kind: 'advance', amount: 100, month: prev }), 'month_settled')
    const paid = await sql<any>(db, `select sum(amount) as total, count(*) as n from hri.expenses where employee_id = $1 and category = 'salary'`, [rachid])
    expect([Number(paid[0].total), Number(paid[0].n)]).toEqual([2819.23, 2])                         // the advance and the rest = 3000 − 230.77 + 100 − 50
    expect(await month(rachid, prev)).toMatchObject({ settled: true, paid: 2319.23, rest: 0, base: 3000, advances: 500 })
    // A later raise does not rewrite a closed month.
    await s.owner('upsert_employee', { p_org: s.org, p_employee: { id: rachid, name: 'Rachid Tazi', start_date: '2020-01-06', pay_kind: 'monthly', amount: 3200, job: 'Magasinier', user_id: s.caissierId } })
    expect(await month(rachid, prev)).toMatchObject({ base: 3000, paid: 2319.23 })
    expect(await month(rachid, cur)).toMatchObject({ base: 3200, rest: 3200, settled: false })
    const st = await s.owner('employee_statement', { p_org: s.org, p_employee: rachid })
    expect(st.months.map((m: any) => [m.month, m.settled])).toEqual([[cur, false], [prev, true]])
    expect(st.entries.map((x: any) => x.kind).sort()).toEqual(['absence', 'absence', 'advance', 'bonus', 'deduction', 'salary'])
    expect(st.employee).toMatchObject({ user_id: s.caissierId, open_month: cur })
    expect(st.total_paid).toBe(2819.23)
    const r = await s.owner('salary_receipt', { p_org: s.org, p_employee: rachid, p_month: prev })
    expect(r).toMatchObject({ paid: 2319.23, method: 'bank', employee: { name: 'Rachid Tazi', job: 'Magasinier' } })
    expect(r.entries.map((x: any) => x.kind).sort()).toEqual(['absence', 'absence', 'advance', 'bonus', 'deduction'])
    await refused(s.owner('salary_receipt', { p_org: s.org, p_employee: rachid, p_month: cur }), 'month_not_settled')
  })

  it('carries over what was taken beyond the salary', async () => {
    const samir = await hire(s, { name: 'Samir Lahlou', amount: 2000, first_month: prev })
    await entry({ employee_id: samir, kind: 'advance', amount: 2500, month: prev, method: 'cash' })
    expect(await month(samir, prev)).toMatchObject({ net: -500, rest: 0, carry_out: 500 })
    const p = await s.owner('pay_salary', { p_org: s.org, p_payment: { client_uuid: uuid(), employee_id: samir, month: prev } })
    expect(p).toMatchObject({ paid: 0, carry: 500, settled: true, entry_id: null })
    // Nothing more was paid, and the next month starts 500 DH down.
    expect(await month(samir, cur)).toMatchObject({ base: 2000, carry_in: 500, net: 1500, rest: 1500 })
    expect(Number((await one(`select sum(amount) as t from hri.expenses where employee_id = $1`, [samir])).t)).toBe(2500)
  })

  it('pays a daily worker for the days worked', async () => {
    const ali = await hire(s, { name: 'Ali Chafik', pay_kind: 'daily', amount: 100, first_month: cur })
    expect(await month(ali, cur)).toMatchObject({ base: 0, rest: 0 })
    await refused(entry({ employee_id: ali, kind: 'absence', qty: 1 }), 'entry_not_for_pay_kind')
    await refused(entry({ employee_id: ali, kind: 'days', qty: 0 }), 'bad_quantity')
    await refused(entry({ employee_id: ali, kind: 'days', qty: 40 }), 'bad_quantity')
    await entry({ employee_id: ali, kind: 'days', qty: 6 })
    await entry({ employee_id: ali, kind: 'days', qty: 5.5 })
    await entry({ employee_id: ali, kind: 'advance', amount: 300, method: 'cash' })
    expect(await month(ali, cur)).toMatchObject({ days_worked: 11.5, base: 1150, advances: 300, rest: 850 })
  })

  it('pays a part of the month to someone who arrives or leaves during it', async () => {
    const days = Number((await one('select hri.mny_month_days($1::date) as n', [prev])).n)
    const from16 = `${prev.slice(0, 8)}16`
    const nadia = await hire(s, { name: 'Nadia Berrada', amount: 3100, start_date: from16, first_month: prev })
    const m = await month(nadia, prev)
    expect(m).toMatchObject({ worked_days: days - 15, base: Math.round(3100 * (days - 15) / days * 100) / 100 })
    // Gone on the 10th of last month: nothing is counted after it.
    const gone = await hire(s, { name: 'Hamid Ziani', amount: 3100, first_month: prev, left_on: `${prev.slice(0, 8)}10` })
    expect(await month(gone, prev)).toMatchObject({ worked_days: 10 })
    expect(await month(gone, cur)).toBeNull()
    await refused(entry({ employee_id: gone, kind: 'bonus', amount: 10, month: cur }), 'employee_left')
    await refused(s.owner('pay_salary', { p_org: s.org, p_payment: { client_uuid: uuid(), employee_id: gone, month: cur } }), 'employee_left')
  })
})

describe('cash at the till', () => {
  it('goes down with an advance or a salary paid from the drawer, and comes back when cancelled', async () => {
    const karim = await hire(s, { name: 'Karim Fassi', amount: 2600, first_month: cur })
    await s.gerant('cash_in_out', { p_org: s.org, p_session: session, p_kind: 'cash_in', p_amount: 5000, p_note: 'Monnaie de la banque' })
    await s.gerant('record_expense', { p_org: s.org, p_expense: { category: 'transport', amount: 50, session_id: session } })
    await refused(entry({ employee_id: karim, kind: 'advance', amount: 300, method: 'cash_till' }), 'no_open_session')
    const adv = await entry({ employee_id: karim, kind: 'advance', amount: 300, method: 'cash_till', session_id: session })
    // Float 200 + 5000 in − 50 expense − 300 advance.
    expect(await z()).toMatchObject({ opening_float: 200, cash_in: 5000, expenses: 50, salaries: 300, expected_cash: 4850, expenses_by_category: { transport: 50 } })
    const mv = await sql<any>(db, `select kind, amount from hri.cash_movements where ref_id = $1`, [adv.expense_id])
    expect(mv.map((m) => [m.kind, Number(m.amount)])).toEqual([['salary', -300]])

    // The salary line cannot be cancelled from the charges screen.
    await refused(s.owner('cancel_expense', { p_org: s.org, p_expense: adv.expense_id, p_reason: 'Erreur' }), 'expense_from_staff')
    await refused(s.owner('cancel_staff_entry', { p_org: s.org, p_entry: adv.id, p_reason: '' }), 'reason_required')
    expect(await s.owner('cancel_staff_entry', { p_org: s.org, p_entry: adv.id, p_reason: 'Mauvais employé' })).toMatchObject({ cash_back: true })
    await refused(s.owner('cancel_staff_entry', { p_org: s.org, p_entry: adv.id, p_reason: 'Encore' }), 'already_cancelled')
    expect(await z()).toMatchObject({ salaries: 0, expected_cash: 5150 })
    expect(await month(karim, cur)).toMatchObject({ advances: 0, rest: 2600 })

    // The whole month from the till.
    const p = await s.owner('pay_salary', { p_org: s.org, p_payment: { client_uuid: uuid(), employee_id: karim, method: 'cash_till', session_id: session } })
    expect(p).toMatchObject({ month: cur, paid: 2600 })
    expect(await z()).toMatchObject({ salaries: 2600, expected_cash: 2550 })
    // Closing counts it: nothing is missing when the drawer holds what is expected.
    // Paid by mistake: the owner opens the month again, the cash is back, the expense is gone.
    await refused(s.owner('reopen_salary_month', { p_org: s.org, p_employee: karim, p_month: cur, p_reason: '' }), 'reason_required')
    expect(await s.owner('reopen_salary_month', { p_org: s.org, p_employee: karim, p_month: cur, p_reason: 'Payé deux fois à la main' })).toMatchObject({ cash_back: true })
    await refused(s.owner('reopen_salary_month', { p_org: s.org, p_employee: karim, p_month: cur, p_reason: 'Encore' }), 'month_not_settled')
    expect(await z()).toMatchObject({ salaries: 0, expected_cash: 5150 })
    expect(await sql(db, `select 1 from hri.expenses where employee_id = $1`, [karim])).toHaveLength(0)
    expect(await month(karim, cur)).toMatchObject({ settled: false, rest: 2600 })

    // Paid again and the day closed with the right count: no gap.
    await s.owner('pay_salary', { p_org: s.org, p_payment: { client_uuid: uuid(), employee_id: karim, method: 'cash_till', session_id: session } })
    const closed = await s.gerant('close_cash_session', { p_org: s.org, p_session: session, p_counted_cash: 2550, p_note: null })
    expect(closed).toMatchObject({ expected_cash: 2550, difference: 0, salaries: 2600, expenses: 50 })
    // The day is closed: opening the month again leaves its report alone.
    expect(await s.owner('reopen_salary_month', { p_org: s.org, p_employee: karim, p_month: cur, p_reason: 'Erreur après clôture' })).toMatchObject({ cash_back: false })
    expect(await z()).toMatchObject({ salaries: 2600, expected_cash: 2550 })
  })

  it('only the last settled month can be opened again, and an old one by the owner', async () => {
    const rachid = (await s.owner('list_staff', { p_org: s.org })).employees.find((e: any) => e.name === 'Rachid Tazi').id
    await s.owner('pay_salary', { p_org: s.org, p_payment: { client_uuid: uuid(), employee_id: rachid, month: cur, method: 'bank' } })
    await refused(s.owner('reopen_salary_month', { p_org: s.org, p_employee: rachid, p_month: prev, p_reason: 'Erreur de mois' }), 'later_month_settled')
    // The owner lets the gérant manage the staff: the gérant can undo today's work only.
    await sql(db, `insert into hri.role_permissions (org_id, role, permission, allowed) values ($1, 'gerant', 'staff.manage', true)`, [s.org])
    await sql(db, `update hri.staff_months set settled_at = settled_at - interval '3 days' where employee_id = $1 and month = $2`, [rachid, cur])
    await refused(s.gerant('reopen_salary_month', { p_org: s.org, p_employee: rachid, p_month: cur, p_reason: 'Erreur de mois' }), 'owner_only_after_day')
    const e = await s.gerant('staff_entry', { p_org: s.org, p_entry: { client_uuid: uuid(), employee_id: (await hire(s, { name: 'Omar Sqalli', amount: 2500, first_month: cur })), kind: 'bonus', amount: 80 } })
    await sql(db, `update hri.staff_entries set entered_at = entered_at - interval '2 days' where id = $1`, [e.id])
    await refused(s.gerant('cancel_staff_entry', { p_org: s.org, p_entry: e.id, p_reason: 'Erreur de saisie' }), 'owner_only_after_day')
    expect(await s.owner('cancel_staff_entry', { p_org: s.org, p_entry: e.id, p_reason: 'Erreur de saisie' })).toMatchObject({ cash_back: false })
    expect(await s.owner('reopen_salary_month', { p_org: s.org, p_employee: rachid, p_month: cur, p_reason: 'Erreur de mois' })).toMatchObject({ month: cur })
  })
})

describe('salaries due', () => {
  it('are told to the reports once pay day has come', async () => {
    const t = await makeShop(db, { openTill: false })
    const due = async () => (await one<{ r: any }>('select hri.charges_due_data($1) as r', [t.org])).r.salaries_due
    expect(await due()).toEqual({ count: 0, amount: 0 })
    // Paid on the 1st of the month after: last month is due, this month is not yet.
    await hire(t, { name: 'Imane Kettani', amount: 3000, pay_day: 1, first_month: prev })
    expect(await due()).toEqual({ count: 1, amount: 3000 })
    // Paid on the 31st: last month is due as well, this month only on its last day.
    const b = await hire(t, { name: 'Said Mansouri', amount: 2000, pay_day: 31, first_month: prev })
    const lastDay = (await one<{ d: string }>('select hri.mny_day_in_month($1::date, 31)::text as d', [cur])).d
    const both = today === lastDay ? 4000 : 2000
    expect(await due()).toEqual({ count: 2, amount: 3000 + both })
    await t.owner('pay_salary', { p_org: t.org, p_payment: { client_uuid: uuid(), employee_id: b, month: prev, method: 'cash' } })
    expect(await due()).toEqual({ count: today === lastDay ? 2 : 1, amount: 3000 + both - 2000 })
    const l = await t.owner('list_staff', { p_org: t.org })
    expect(l.totals).toMatchObject({ open: 2, settled: 0, rest: 5000 })
    expect(l.employees.find((e: any) => e.id === b)).toMatchObject({ late: false, open_month: cur })
    expect(l.employees.find((e: any) => e.name === 'Imane Kettani')).toMatchObject({ late: true, open_month: prev })
    expect(l.team.length).toBe(3)

    // The staff part switched off: nothing answers, nothing is told as due; charges still work.
    await sql(db, 'select hri.apply_licence($1, $2::jsonb)', [t.org, JSON.stringify({ id: 'L-S', client: 'Test', kind: 'yearly',
      until: new Date(Date.now() + 200 * 86400000).toISOString().slice(0, 10), modules: ['charges'], tills: 1 })])
    for (const [fn, args] of [
      ['list_staff', {}],
      ['upsert_employee', { p_employee: { name: 'Test', start_date: today, pay_kind: 'monthly', amount: 1 } }],
      ['staff_entry', { p_entry: { client_uuid: uuid(), employee_id: b, kind: 'bonus', amount: 1 } }],
      ['pay_salary', { p_payment: { client_uuid: uuid(), employee_id: b } }],
      ['cancel_staff_entry', { p_entry: uuid(), p_reason: 'Erreur' }],
      ['reopen_salary_month', { p_employee: b, p_month: prev, p_reason: 'Erreur' }],
      ['employee_statement', { p_employee: b }],
      ['salary_receipt', { p_employee: b, p_month: prev }],
    ] as const) {
      const e = await refused(t.owner(fn, { p_org: t.org, ...args }), 'module_off')
      expect(e.detail).toMatchObject({ module: 'staff' })
    }
    expect(await due()).toEqual({ count: 0, amount: 0 })
    const x = await t.gerant('record_expense', { p_org: t.org, p_expense: { category: 'salary', amount: 2000, method: 'cash' } })
    expect(x.id).toBeTruthy()
    // A salary typed in charges is listed; the one paid from the staff part stays out of the gérant's sight, line and total alike.
    const list = await t.gerant('list_expenses', { p_org: t.org })
    expect(list.hidden.count).toBe(1)
    expect(list.expenses.map((r: any) => r.amount)).toEqual([2000])
    expect(list.total).toBe(2000)                 // the salary's sum is not given away through the total either
    expect(list.hidden.amount).toBeUndefined()
  })
})
