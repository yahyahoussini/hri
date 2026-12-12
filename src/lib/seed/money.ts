// Demo records: bills, other charges, employees and salaries.
// Five recurring bills paid over the last three months (the water and electricity bill jumped,
// and is now late; internet is due this week), three employees with last month paid and this
// month's advances. Cash from the drawer only leaves through today's open till day.
import type { SeedCtx } from './index'

const pad = (n: number) => String(n).padStart(2, '0')
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
const parse = (s: string) => new Date(`${s}T00:00:00Z`)
const addDays = (s: string, n: number) => iso(new Date(parse(s).getTime() + n * 86400000))
/** Day `day` of the month n months away from s's month (the last day when the month is shorter). */
function dayIn(s: string, n: number, day: number): string {
  const d = parse(s)
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  return iso(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(day, last))))
}
const earliest = (a: string, b: string) => (a < b ? a : b)
const latest = (a: string, b: string) => (a > b ? a : b)

export async function seedMoney(ctx: SeedCtx): Promise<void> {
  const { owner, org, newId } = ctx
  const [{ today }] = await ctx.q<{ today: string }>('select hri.mny_today($1)::text as today', [org])
  const [{ id: session }] = await ctx.q<{ id: string }>(`select id from hri.cash_sessions where org_id = $1 and status = 'open' limit 1`, [org])
  const thisMonth = dayIn(today, 0, 1)
  const lastMonth = dayIn(today, -1, 1)

  // ── Recurring bills ──
  // next: the next due date once the history is paid; pays: the payments, oldest first; late: days paid after the due date.
  const yearly = addDays(today, -65), quarterly = addDays(today, -78)
  const bills: Array<{ name: string; category: string; amount: number; period: string; step: number; next: string; pays: number[]; method: string; late?: number }> = [
    { name: 'Loyer du magasin', category: 'rent', amount: 4500, period: 'monthly', step: 1, next: addDays(today, 16), pays: [4500, 4500, 4500], method: 'cash' },
    { name: 'Lydec — eau et électricité', category: 'utilities', amount: 650, period: 'monthly', step: 1, next: addDays(today, -4), pays: [612.4, 668.9, 874.3], method: 'cash', late: 3 },
    { name: 'Maroc Telecom — internet et fixe', category: 'internet', amount: 349, period: 'monthly', step: 1, next: addDays(today, 3), pays: [349, 349, 349], method: 'bank' },
    { name: 'Patente (taxe professionnelle)', category: 'tax', amount: 1850, period: 'yearly', step: 12, next: dayIn(yearly, 12, Number(yearly.slice(8))), pays: [1850], method: 'cheque' },
    { name: 'Assurance du local', category: 'insurance', amount: 1260, period: 'quarterly', step: 3, next: dayIn(quarterly, 3, Number(quarterly.slice(8))), pays: [1260], method: 'bank' },
  ]
  let receipt = 3100
  for (const b of bills) {
    const day = Number(b.next.slice(8))
    const start = dayIn(b.next, -b.step * b.pays.length, day)
    const id = newId()
    await owner('upsert_bill', { p_org: org, p_bill: { id, name: b.name, category: b.category, amount: b.amount, period: b.period, due_day: day, next_due: start } })
    for (let i = 0; i < b.pays.length; i++) {
      const due = dayIn(start, b.step * i, day)
      await owner('pay_bill', { p_org: org, p_payment: {
        bill_id: id, client_uuid: newId(), amount: b.pays[i], method: b.method, receipt_no: b.method === 'bank' ? null : String(receipt++),
        date: earliest(addDays(due, b.late ?? 0), today) } })
    }
  }

  // Other charges: one paid from today's drawer, one from outside the till.
  await owner('record_expense', { p_org: org, p_expense: { client_uuid: newId(), category: 'transport', amount: 60, session_id: session, method: 'cash_till', note: 'Triporteur, livraison Supérette Anfa' } })
  await owner('record_expense', { p_org: org, p_expense: { client_uuid: newId(), category: 'supplies', amount: 145, method: 'cash', date: latest(thisMonth, addDays(today, -5)), receipt_no: '0457', note: 'Sacs en plastique et rouleaux de caisse' } })

  // ── Employees ──
  const hire = async (e: Record<string, unknown>) => {
    const id = newId()
    await owner('upsert_employee', { p_org: org, p_employee: { id, first_month: lastMonth, ...e } })
    return id
  }
  const entry = (e: Record<string, unknown>) => owner('staff_entry', { p_org: org, p_entry: { client_uuid: newId(), ...e } })
  const pay = (employee: string, method: string, date: string) =>
    owner('pay_salary', { p_org: org, p_payment: { client_uuid: newId(), employee_id: employee, month: lastMonth, method, date } })
  const lastMid = dayIn(lastMonth, 0, 12)
  const recently = (n: number) => latest(thisMonth, addDays(today, -n))

  const rachid = await hire({ name: 'Rachid Ouazzani', phone: '0661 45 78 12', job: 'Magasinier', start_date: '2022-04-01', pay_kind: 'monthly', amount: 3200, pay_day: 30 })
  const nadia = await hire({ name: 'Nadia Chraibi', phone: '0677 30 21 09', job: 'Vendeuse', start_date: '2024-09-16', pay_kind: 'monthly', amount: 2800, pay_day: 30 })
  const mustapha = await hire({ name: 'Mustapha Kabbaj', phone: '0650 88 14 27', job: 'Livreur', start_date: '2025-02-03', pay_kind: 'daily', amount: 130, pay_day: 5 })

  // Last month: an advance, a day off, a bonus, the delivery man's days, then everyone paid.
  await entry({ employee_id: rachid, kind: 'advance', amount: 500, month: lastMonth, method: 'cash', date: lastMid })
  await entry({ employee_id: nadia, kind: 'absence', qty: 1, unpaid: true, month: lastMonth, date: lastMid, note: 'Mariage d’une cousine' })
  await entry({ employee_id: nadia, kind: 'bonus', amount: 200, month: lastMonth, date: lastMid, note: 'Inventaire du dimanche' })
  await entry({ employee_id: mustapha, kind: 'days', qty: 22, month: lastMonth, date: lastMid })
  await pay(rachid, 'cash', thisMonth)
  await pay(nadia, 'bank', thisMonth)
  await pay(mustapha, 'cash', earliest(dayIn(thisMonth, 0, 5), today))

  // This month so far.
  const day = Number(today.slice(8))
  await entry({ employee_id: rachid, kind: 'advance', amount: 400, method: 'cash', date: recently(6) })
  await entry({ employee_id: nadia, kind: 'advance', amount: 300, method: 'cash_till', session_id: session, note: 'Pour le loyer de sa chambre' })
  await entry({ employee_id: mustapha, kind: 'days', qty: Math.max(1, Math.floor((day - 1) * 6 / 7)) })
  await entry({ employee_id: mustapha, kind: 'advance', amount: 200, method: 'cash', date: recently(2) })
}
