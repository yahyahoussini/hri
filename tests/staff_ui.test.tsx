// @vitest-environment jsdom
//
// The staff screen, used by clicking as the owner of the demo shop: an advance given, the month
// paid in one step with its receipt, an absence noted and cancelled, a new employee hired;
// then read back from the database.
import { beforeAll, describe, expect, it } from 'vitest'
import { api, check, dialogs, enterAs, fireEvent, mountApp, open, org, screen, settle, topDialog, tx, typeInto, waitFor, watchPage, within } from './ui_helpers'

watchPage()

beforeAll(async () => {
  mountApp()
  await enterAs('owner')
  await open('staff')
}, 180_000)

const field = (d: HTMLElement, key: string) => within(d).getByLabelText(new RegExp(`^${tx(key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
const closed = () => waitFor(() => expect(dialogs().length).toBe(0), { timeout: 30_000 })
const rowOf = (name: string) => screen.getAllByText(name).map((e) => e.closest('tr')).find(Boolean) as HTMLElement
const staffMember = async (name: string) => (await api('list_staff', { p_org: org() })).employees.find((e: any) => e.name === name)

describe('staff, by clicking', () => {
  it('lists the employees with what is left to pay this month', async () => {
    check('staff')
    for (const n of ['Rachid Ouazzani', 'Nadia Chraibi', 'Mustapha Kabbaj']) expect(rowOf(n)).toBeTruthy()
    const rachid = await staffMember('Rachid Ouazzani')
    expect(rachid.month).toMatchObject({ base: 3200, advances: 400, rest: 2800, settled: false })
  })

  it('gives an advance from the open till', async () => {
    fireEvent.click(within(rowOf('Rachid Ouazzani')).getByRole('button', { name: tx('staff.kind_advance') }))
    const d = topDialog()
    typeInto(field(d, 'common.amount'), '250')
    const till = within(d).queryByRole('button', { name: tx('charges.method_cash_till') })
    fireEvent.click(till ?? within(d).getByRole('button', { name: tx('charges.method_cash') }))
    fireEvent.keyDown(field(d, 'common.amount'), { key: 'Enter' })        // Enter in a field gives it, as the button does
    await closed()
    await settle()
    const rachid = await staffMember('Rachid Ouazzani')
    expect(rachid.month).toMatchObject({ advances: 650, rest: 2550 })
    const st = await api('employee_statement', { p_org: org(), p_employee: rachid.id })
    expect(st.entries[0]).toMatchObject({ kind: 'advance', amount: 250, method: till ? 'cash_till' : 'cash', cancelled: false })
    check('staff after an advance')
  })

  it('notes an absence on the employee page, then cancels it with a reason', async () => {
    fireEvent.click(rowOf('Nadia Chraibi'))
    await settle()
    check('staff › employee page')
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('staff.give_absence') }))
    const d = topDialog()
    typeInto(field(d, 'staff.days'), '2')
    fireEvent.click(within(d).getByRole('button', { name: tx('common.save') }))
    await settle()
    // Back on her page, the absence is there and comes off the month.
    const nadia = await staffMember('Nadia Chraibi')
    expect(nadia.month).toMatchObject({ absence_days: 2, absence_amount: 215.38 })
    const page = topDialog()
    expect(page.textContent).toContain(nadia.name)
    fireEvent.click(within(page).getAllByRole('button', { name: tx('staff.cancel_entry') })[0])
    const u = topDialog()
    typeInto(field(u, 'common.reason'), 'Erreur de saisie')
    fireEvent.click(within(u).getByRole('button', { name: tx('staff.undo_confirm') }))
    await settle()
    expect((await staffMember('Nadia Chraibi')).month.absence_days).toBe(0)
    expect(topDialog().textContent).toContain(tx('staff.undone_because', { reason: 'Erreur de saisie' }))
    check('staff › employee page after cancelling')
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await closed()
  })

  it('pays the rest of the month in one step and prints a receipt that is not a payslip', async () => {
    fireEvent.click(within(rowOf('Rachid Ouazzani')).getByRole('button', { name: tx('staff.pay') }))
    await settle()
    const d = topDialog()
    fireEvent.click(within(d).getByRole('button', { name: tx('charges.method_bank') }))
    const pay = within(d).getAllByRole('button').find((b) => b.textContent?.startsWith(tx('staff.pay_rest', { amount: '' }).trim())) as HTMLElement
    expect(pay).toBeTruthy()
    fireEvent.click(pay)
    await waitFor(() => expect(document.querySelector('.print-sheet')).not.toBeNull(), { timeout: 30_000 })
    await settle()
    expect(topDialog().textContent).toContain(tx('staff.receipt_title'))
    expect(document.querySelector('.print-sheet')?.textContent).toContain(tx('staff.receipt_not_payslip'))
    check('staff › receipt')
    const rachid = await staffMember('Rachid Ouazzani')
    expect(rachid.month).toMatchObject({ settled: true, paid: 2550, rest: 0 })
    const r = await api('salary_receipt', { p_org: org(), p_employee: rachid.id, p_month: rachid.month.month })
    expect(r).toMatchObject({ paid: 2550, method: 'bank' })
    const exp = await api('list_expenses', { p_org: org() })
    expect(exp.expenses.find((e: any) => e.employee_id === rachid.id && e.amount === 2550)).toMatchObject({ category: 'salary', method: 'bank' })
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await closed()
  })

  it('hires a new employee paid by the month', async () => {
    fireEvent.click(screen.getAllByRole('button', { name: tx('staff.new_employee') })[0])
    const d = topDialog()
    typeInto(field(d, 'staff.name'), 'Said Alami')
    typeInto(field(d, 'staff.job'), 'Aide-magasinier')
    typeInto(field(d, 'staff.amount_month'), '2600')
    fireEvent.click(within(d).getByRole('button', { name: tx('common.save') }))
    await closed()
    await settle()
    const said = await staffMember('Said Alami')
    expect(said).toMatchObject({ job: 'Aide-magasinier', pay_kind: 'monthly', amount: 2600, pay_day: 30, active: true })
    expect(rowOf('Said Alami')).toBeTruthy()
    check('staff after hiring')
  })
})
