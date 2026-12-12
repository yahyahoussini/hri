// @vitest-environment jsdom
//
// The charges screen, used by clicking as the owner of the demo shop: an expense typed and
// cancelled, a bill paid with its real amount, a new bill added; then read back from the database.
import { beforeAll, describe, expect, it } from 'vitest'
import { api, check, dialogs, enterAs, fireEvent, mountApp, open, openTab, org, screen, settle, topDialog, tx, typeInto, waitFor, watchPage, within } from './ui_helpers'

watchPage()

beforeAll(async () => {
  mountApp()
  await enterAs('owner')
  await open('charges')
}, 180_000)

/** The field whose label starts with this text (a hint may follow it). */
const field = (d: HTMLElement, key: string) => within(d).getByLabelText(new RegExp(`^${tx(key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
const closed = () => waitFor(() => expect(dialogs().length).toBe(0), { timeout: 30_000 })

describe('charges, by clicking', () => {
  it('opens on the bills to pay, the late one first', async () => {
    check('charges › bills')
    const rows = [...document.querySelectorAll('main tbody tr')]
    expect(rows[0].textContent).toContain('Lydec')
    expect(rows[0].textContent).toContain(tx('charges.days_late', { n: 4 }))
  })

  it('adds an expense paid outside the till, then cancels it with a reason', async () => {
    fireEvent.click(screen.getByRole('button', { name: tx('charges.add_expense') }))
    const d = topDialog()
    fireEvent.click(within(d).getByRole('button', { name: tx('expense.maintenance') }))
    typeInto(field(d, 'common.amount'), '275,50')
    fireEvent.click(within(d).getByRole('button', { name: tx('charges.method_cash') }))
    typeInto(field(d, 'charges.receipt_no'), 'R-881')
    typeInto(field(d, 'common.note'), 'Réparation du rideau métallique')
    fireEvent.click(within(d).getByRole('button', { name: tx('common.save') }))
    await closed()
    await settle()
    check('charges › expenses after adding')
    const list = await api('list_expenses', { p_org: org() })
    const row = list.expenses.find((e: any) => e.receipt_no === 'R-881')
    expect(row).toMatchObject({ category: 'maintenance', amount: 275.5, method: 'cash', from_till: false, cancelled: false })
    expect(list.by_category.find((c: any) => c.category === 'maintenance').amount).toBe(275.5)

    // The screen moved to the expenses tab; the new line is there with its cancel button.
    const tr = screen.getByText('R-881').closest('tr') as HTMLElement
    fireEvent.click(within(tr).getByRole('button', { name: tx('charges.cancel_expense') }))
    const c = topDialog()
    // Enter does nothing while the reason is too short, then confirms like the button.
    typeInto(field(c, 'common.reason'), 'No')
    fireEvent.keyDown(field(c, 'common.reason'), { key: 'Enter' })
    await settle()
    expect(dialogs().length).toBe(1)
    typeInto(field(c, 'common.reason'), 'Saisie en double')
    fireEvent.keyDown(field(c, 'common.reason'), { key: 'Enter' })
    await closed()
    await settle()
    const after = await api('list_expenses', { p_org: org() })
    expect(after.expenses.find((e: any) => e.receipt_no === 'R-881')).toMatchObject({ cancelled: true, cancel_reason: 'Saisie en double' })
    expect(after.by_category.find((c: any) => c.category === 'maintenance')).toBeUndefined()
    expect(screen.getByText('Saisie en double')).toBeTruthy()
    check('charges › expenses after cancelling')
  })

  it('pays the late bill with the amount on the paper, and the bill moves to its next due date', async () => {
    await openTab(tx('charges.tab_bills'))
    const before = (await api('list_bills', { p_org: org() })).bills.find((b: any) => b.name.startsWith('Lydec'))
    const tr = screen.getByText(before.name).closest('tr') as HTMLElement
    fireEvent.click(within(tr).getByRole('button', { name: tx('charges.pay') }))
    const d = topDialog()
    typeInto(field(d, 'charges.real_amount'), '701.20')
    fireEvent.click(within(d).getByRole('button', { name: tx('charges.method_bank') }))
    fireEvent.click(within(d).getByRole('button', { name: tx('charges.pay_confirm') }))
    await closed()
    await settle()
    const h = await api('bill_history', { p_org: org(), p_bill: before.id })
    expect(h.last).toBe(701.2)
    expect(h.payments[0]).toMatchObject({ method: 'bank', due: before.next_due })
    expect(h.bill.next_due > before.next_due).toBe(true)
    expect(h.bill.state).not.toBe('overdue')
    check('charges › bills after paying')

    // Its card shows the history of amounts.
    fireEvent.click(screen.getByText(before.name).closest('tr') as HTMLElement)
    await settle()
    expect(topDialog().textContent).toContain(tx('charges.history'))
    check('charges › bill card')
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await closed()
  })

  it('adds a new recurring bill', async () => {
    fireEvent.click(screen.getByRole('button', { name: tx('charges.new_bill') }))
    const d = topDialog()
    typeInto(field(d, 'charges.bill_name'), 'Abonnement balance')
    fireEvent.change(field(d, 'charges.category'), { target: { value: 'maintenance' } })
    typeInto(field(d, 'charges.usual_amount'), '150')
    typeInto(field(d, 'charges.due_day'), '10')
    fireEvent.keyDown(field(d, 'charges.due_day'), { key: 'Enter' })      // Enter in a field saves, as the button does
    await closed()
    await settle()
    const b = (await api('list_bills', { p_org: org() })).bills.find((x: any) => x.name === 'Abonnement balance')
    expect(b).toMatchObject({ category: 'maintenance', amount: 150, period: 'monthly', due_day: 10, status: 'active' })
    expect(screen.getByText('Abonnement balance')).toBeTruthy()
    check('charges › after adding a bill')
  })
})
