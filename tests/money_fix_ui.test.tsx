// @vitest-environment jsdom
//
// Customer credit, charges, staff and till days, by clicking, for what a check in a real browser found:
// a customer over the limit shows the true share of it, a bill's history has no number that can be wrong,
// a bill is paused, resumed and ended, a paid salary month is reopened, and the customers' cheques are
// deposited, cashed and bounced, the customer's debt going back up.
import { beforeAll, describe, expect, it } from 'vitest'
import { api, check, closeDialogs, dialogs, enterAs, fireEvent, mountApp, open, openTab, org, screen, settle, topDialog, tx, typeInto, waitFor, watchPage, within } from './ui_helpers'

watchPage()
beforeAll(async () => { mountApp(); await enterAs('owner') }, 180_000)

const main = () => document.querySelector('main') as HTMLElement
const rowOf = (name: string) => within(main()).getAllByText(name).map((e) => e.closest('tr')).find(Boolean) as HTMLElement
const closed = () => waitFor(() => expect(dialogs().length).toBe(0), { timeout: 30_000 })
const customer = async (name: string) => (await api('list_customers', { p_org: org() })).find((c: any) => c.name === name)
const bill = async (name: string) => (await api('list_bills', { p_org: org() })).bills.find((b: any) => b.name.startsWith(name))

describe('customer credit', () => {
  it('shows the true share of the limit when a customer owes more than it, with the bar full and red', async () => {
    await open('customers')
    check('customers')
    const c = await customer('Hanout Si Brahim')
    expect(Number(c.balance)).toBeGreaterThan(Number(c.credit_limit))
    const pct = Math.round((Number(c.balance) / Number(c.credit_limit)) * 100)
    expect(pct).toBeGreaterThan(100)
    const tr = rowOf('Hanout Si Brahim')
    expect(tr.textContent).toContain(`${pct} %`)
    expect(tr.textContent).not.toContain('100 %')
    const meter = within(tr).getByRole('meter')
    expect(meter.getAttribute('aria-valuenow')).toBe(String(pct))
    const bar = meter.firstElementChild as HTMLElement
    expect(bar.style.width).toBe('100%')
    expect(bar.className).toContain('bg-bad')
  })
})

describe('charges', () => {
  it('titles a bill’s history without a count that can be wrong', async () => {
    await open('charges')
    const b = await bill('Lydec')
    fireEvent.click(rowOf(b.name))
    await settle()
    await waitFor(() => expect(within(topDialog()).getByText(tx('charges.history'))).toBeTruthy(), { timeout: 30_000 })
    expect(tx('charges.history')).not.toMatch(/\d/)
    const h = await api('bill_history', { p_org: org(), p_bill: b.id })
    expect(topDialog().querySelectorAll('li').length).toBe(h.payments.length)
    expect(h.payments.length).toBeLessThanOrEqual(12)
    await closeDialogs()
  })

  it('pauses a recurring bill, resumes it, then ends it, its history kept', async () => {
    const b = await bill('Maroc Telecom')
    const click = async (key: string) => {
      fireEvent.click(rowOf(b.name))
      await settle()
      await waitFor(() => expect(within(topDialog()).getByRole('button', { name: tx(key) })).toBeTruthy(), { timeout: 30_000 })
      fireEvent.click(within(topDialog()).getByRole('button', { name: tx(key) }))
      await closed()
      await settle()
    }
    await click('charges.pause')
    expect(await bill('Maroc Telecom')).toMatchObject({ status: 'paused', state: 'paused' })
    expect(within(rowOf(b.name)).queryByRole('button', { name: tx('charges.pay') })).toBeNull()
    expect(rowOf(b.name).textContent).toContain(tx('charges.state_paused'))
    // A paused bill is not counted in what is to pay this week.
    const week = (await api('list_bills', { p_org: org() })).due.week
    expect(week.count).toBe((await api('list_bills', { p_org: org() })).bills.filter((x: any) => x.state === 'week').length)

    await click('charges.resume')
    expect((await bill('Maroc Telecom')).status).toBe('active')

    await click('charges.end')
    expect(await bill('Maroc Telecom')).toMatchObject({ status: 'ended', state: 'ended' })
    fireEvent.click(rowOf(b.name))
    await settle()
    await waitFor(() => expect(within(topDialog()).getByText(tx('charges.ended_note'))).toBeTruthy(), { timeout: 30_000 })
    expect(within(topDialog()).queryByRole('button', { name: tx('charges.pay') })).toBeNull()
    expect(topDialog().querySelectorAll('li').length).toBeGreaterThan(0)
    check('charges › an ended bill')
    await closeDialogs()
  })
})

describe('staff', () => {
  it('counts the months paid without “(s)”', async () => {
    await open('staff')
    check('staff')
    expect(main().textContent).not.toContain('(s)')
  })

  it('reopens the last paid month of an employee, with a reason', async () => {
    const before = (await api('list_staff', { p_org: org() })).employees.find((e: any) => e.name === 'Nadia Chraibi')
    const st = await api('employee_statement', { p_org: org(), p_employee: before.id })
    const last = st.months.find((m: any) => m.settled)
    expect(last).toBeTruthy()
    fireEvent.click(rowOf('Nadia Chraibi'))
    await settle()
    await waitFor(() => expect(within(topDialog()).getByRole('button', { name: tx('staff.reopen') })).toBeTruthy(), { timeout: 30_000 })
    // Only the last paid month can be reopened.
    expect(within(topDialog()).getAllByRole('button', { name: tx('staff.reopen') }).length).toBe(1)
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('staff.reopen') }))
    await settle()
    const d = topDialog()
    const confirm = within(d).getByRole('button', { name: tx('staff.undo_confirm') }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    typeInto(within(d).getByLabelText(tx('common.reason')), 'Montant viré par erreur')
    fireEvent.click(confirm)
    // Back on the employee's page: the month is to pay again, the wage line struck with its reason.
    await waitFor(() => expect(topDialog().textContent).toContain(tx('staff.undone_because', { reason: 'Montant viré par erreur' })), { timeout: 30_000 })
    expect(dialogs().length).toBe(1)
    expect(within(topDialog()).queryByRole('button', { name: tx('staff.reopen') })).toBeNull()
    await closeDialogs()
    await settle()
    const after = await api('employee_statement', { p_org: org(), p_employee: before.id })
    expect(after.months.find((m: any) => m.month === last.month).settled).toBe(false)
    // The wage paid for that month no longer counts as money out.
    const salary = after.entries.filter((e: any) => e.kind === 'salary' && e.month === last.month)
    expect(salary.length).toBeGreaterThan(0)
    expect(salary.every((e: any) => e.cancelled_at || e.cancelled)).toBe(true)
    check('staff › after reopening a month')
  })
})

describe('till days › cheques', () => {
  it('deposits a cheque, then marks it bounced: the customer owes it again', async () => {
    await open('cash')
    await openTab(tx('cash.tab_cheques'))
    check('cash › cheques')
    const cheques = await api('list_cheques', { p_org: org() })
    const paper = cheques.find((c: any) => c.number === '4410982')
    expect(paper.status).toBe('holding')
    const who = await customer(paper.customer_name)
    // One cheque in hand reads in the singular, several in the plural.
    expect(main().textContent).not.toMatch(/\b1 chèques\b/)

    fireEvent.click(within(rowOf('4410982')).getByRole('button', { name: tx('cheques.deposit') }))
    await settle()
    await waitFor(async () => expect((await api('list_cheques', { p_org: org() })).find((c: any) => c.id === paper.id).status).toBe('deposited'))
    await settle()
    expect(rowOf('4410982').textContent).toContain(tx('cheques.status_deposited'))
    // What is still in hand is counted from the papers themselves (the demo also holds an effet).
    const inHand = (await api('list_cheques', { p_org: org() })).filter((c: any) => c.status === 'holding').length
    expect(main().textContent).toContain(tx('cheques.in_drawer_sub', { n: inHand }))
    expect(tx('cheques.in_drawer_sub', { n: 1 })).not.toContain('chèques')

    fireEvent.click(within(rowOf('4410982')).getByRole('button', { name: tx('cheques.bounce') }))
    await settle()
    const d = topDialog()
    expect(d.textContent).toContain(paper.customer_name)
    fireEvent.click(within(d).getByRole('button', { name: tx('cheques.bounce_confirm') }))
    await closed()
    await settle()
    expect((await api('list_cheques', { p_org: org() })).find((c: any) => c.id === paper.id).status).toBe('bounced')
    const after = await customer(paper.customer_name)
    expect(Math.round((Number(after.balance) - Number(who.balance)) * 100) / 100).toBe(Number(paper.amount))
    // Bounced, it leaves the list of cheques to handle.
    expect(within(main()).queryByText('4410982')).toBeNull()
  })

  it('marks a cheque taken at the till as cashed, straight from the drawer', async () => {
    const paper = (await api('list_cheques', { p_org: org() })).find((c: any) => c.number === '7733021')
    expect(paper.status).toBe('holding')
    fireEvent.click(within(rowOf('7733021')).getByRole('button', { name: tx('cheques.clear') }))
    await settle()
    await waitFor(async () => expect((await api('list_cheques', { p_org: org() })).find((c: any) => c.id === paper.id).status).toBe('cleared'))
    await settle()
    expect(within(main()).queryByText('7733021')).toBeNull()
    // Every cheque still shows under "all", with its final state.
    await openTab(tx('common.all'))
    expect(rowOf('7733021').textContent).toContain(tx('cheques.status_cleared'))
    expect(rowOf('4410982').textContent).toContain(tx('cheques.status_bounced'))
    expect(within(rowOf('7733021')).queryByRole('button', { name: tx('cheques.clear') })).toBeNull()
    check('cash › all cheques')
    expect(screen.queryByText(/\d{4}-\d{2}-\d{2}/)).toBeNull()
  })
})
