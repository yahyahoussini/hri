// @vitest-environment jsdom
//
// Buying, by clicking, for what a check in a real browser found: a supplier whose nearest invoice is late says
// so, cheques the shop gave have their own words, no date shows as the database writes it, goods go back to a
// supplier, and a payment clears the oldest invoices first and keeps the rest as an advance.
import { beforeAll, describe, expect, it } from 'vitest'
import { api, check, closeDialogs, dialogs, enterAs, fireEvent, mountApp, open, openTab, org, screen, settle, topDialog, tx, typeInto, waitFor, watchPage, within } from './ui_helpers'

watchPage()
beforeAll(async () => { mountApp(); await enterAs('owner'); await open('purchases') }, 180_000)

const RAW_DATE = /\b\d{4}-\d{2}-\d{2}\b/
const main = () => document.querySelector('main') as HTMLElement
const selectWith = (root: HTMLElement, value: string) => {
  const o = root.querySelector<HTMLOptionElement>(`select option[value="${value}"]`)
  if (!o) throw new Error(`no select offers ${value}`)
  return o.parentElement as HTMLSelectElement
}
const supplierOf = async (doc: string) => {
  const p = (await api('list_purchases', { p_org: org(), p_filter: { q: doc } }))[0]
  return (await api('list_suppliers', { p_org: org() })).find((x: any) => x.id === p.supplier_id)
}
const openSupplier = async (name: string) => {
  fireEvent.click(within(main()).getByText(name).closest('tr') as HTMLElement)
  await settle()
  await waitFor(() => expect(within(topDialog()).getByRole('button', { name: tx('purchases.pay') })).toBeTruthy(), { timeout: 30_000 })
}

describe('buying, after the browser check', () => {
  it('says a supplier is late, in red, when the nearest unpaid invoice is past its due date', async () => {
    await openTab(tx('purchases.tab_suppliers'))
    check('purchases › suppliers')
    const today = new Date().toLocaleDateString('sv')
    const rows = await api('list_suppliers', { p_org: org() })
    const late = rows.filter((x: any) => x.next_due && x.next_due < today)
    const later = rows.filter((x: any) => x.next_due && x.next_due >= today)
    expect(late.length).toBeGreaterThan(0)
    const prefix = tx('purchases.overdue_since', { date: '' }).trim()
    for (const x of late) {
      const cell = [...(within(main()).getByText(x.name).closest('tr') as HTMLElement).querySelectorAll('td')][4]
      expect(cell.textContent).toContain(prefix)
      expect(cell.querySelector('.text-bad')).not.toBeNull()
    }
    for (const x of later) {
      const cell = [...(within(main()).getByText(x.name).closest('tr') as HTMLElement).querySelectorAll('td')][4]
      expect(cell.textContent).not.toContain(prefix)
    }
    expect(main().textContent).not.toMatch(RAW_DATE)
  })

  it('gives cheques the shop wrote their own words, not those of a customer’s cheque', async () => {
    await openTab(tx('purchases.tab_cheques'))
    check('purchases › cheques')
    const row = within(main()).getByText('0081452').closest('tr') as HTMLElement
    expect(row.textContent).toContain(tx('purchases.cheque_status_holding'))
    expect(main().textContent).not.toContain(tx('cheques.status_holding'))
    const options = [...main().querySelectorAll('select option')].map((o) => o.textContent)
    expect(options).toEqual(expect.arrayContaining(['holding', 'cleared', 'bounced', 'cancelled'].map((x) => tx(`purchases.cheque_status_${x}`))))
    expect(main().textContent).not.toMatch(RAW_DATE)
  })

  it('shows the due date of a new delivery as a date, not as the database writes it', async () => {
    fireEvent.click(screen.getAllByRole('button', { name: tx('purchases.receive') })[0])
    await settle()
    const d = topDialog()
    fireEvent.change(selectWith(d, '15'), { target: { value: '15' } })
    await settle()
    expect(d.textContent).not.toMatch(RAW_DATE)
    fireEvent.change(selectWith(d, '0'), { target: { value: '0' } })
    await settle()
    expect(d.textContent).not.toMatch(RAW_DATE)
    await closeDialogs()
  })

  it('sends goods back to a supplier: out of stock, off the debt', async () => {
    await openTab(tx('purchases.tab_suppliers'))
    const sup = await supplierOf('FA-2026-1240')
    const pur = (await api('list_purchases', { p_org: org(), p_filter: { q: 'FA-2026-1240' } }))[0]
    const full = await api('get_purchase', { p_org: org(), p_purchase: pur.id })
    const line = full.lines[0]
    const stockBefore = (await api('purchase_products', { p_org: org() })).find((p: any) => p.id === line.product_id)

    await openSupplier(sup.name)
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('purchases.return_goods') }))
    await settle()
    const d = topDialog()
    fireEvent.change(selectWith(d, pur.id), { target: { value: pur.id } })
    await settle()
    await waitFor(() => expect(within(d).getAllByLabelText(tx('purchases.qty_back')).length).toBe(full.lines.length), { timeout: 30_000 })
    const boxes = within(d).getAllByLabelText(tx('purchases.qty_back'))
    // More than was received is refused before anything is sent.
    typeInto(boxes[0], String(Number(line.qty) + 1))
    await settle()
    expect(within(d).getByText(tx('purchases.return_too_much'))).toBeTruthy()
    expect((within(d).getByRole('button', { name: tx('purchases.return_confirm') }) as HTMLButtonElement).disabled).toBe(true)
    typeInto(boxes[0], '5')
    typeInto(within(d).getByPlaceholderText(tx('purchases.reason_ph')), 'Cartons écrasés')
    fireEvent.click(within(d).getByRole('button', { name: tx('purchases.return_confirm') }))
    await waitFor(() => expect(dialogs().length).toBe(1), { timeout: 30_000 })
    await settle()

    const value = Math.round(5 * Number(line.unit_cost) * 100) / 100
    const after = (await api('list_suppliers', { p_org: org() })).find((x: any) => x.id === sup.id)
    expect(Math.round((Number(sup.balance) - Number(after.balance)) * 100) / 100).toBe(value)
    const back = await api('get_purchase', { p_org: org(), p_purchase: pur.id })
    expect(Number(back.lines.find((l: any) => l.id === line.id).returned_qty)).toBe(5)
    const stockAfter = (await api('purchase_products', { p_org: org() })).find((p: any) => p.id === line.product_id)
    expect(Number(stockBefore.stock) - Number(stockAfter.stock)).toBe(5)
    await closeDialogs()
  })

  it('pays a supplier: the oldest invoices first, the rest kept as an advance', async () => {
    const sup = await supplierOf('FA-2026-1240')
    const st = await api('supplier_statement', { p_org: org(), p_supplier: sup.id })
    const owed = Number(st.supplier.balance)
    expect(st.open.length).toBeGreaterThan(1)
    const oldest = [...st.open].sort((a: any, b: any) => (a.due_date < b.due_date ? -1 : 1))

    await openSupplier(sup.name)
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('purchases.pay') }))
    await settle()
    let d = topDialog()
    await waitFor(() => expect(within(d).getByLabelText(new RegExp(`^${tx('common.amount')}`))).toBeTruthy(), { timeout: 30_000 })
    typeInto(within(d).getByLabelText(new RegExp(`^${tx('common.amount')}`)), String(owed + 100))
    fireEvent.change(selectWith(d, 'transfer'), { target: { value: 'transfer' } })
    await settle()
    const confirm = () => within(d).getByRole('button', { name: tx('purchases.pay_confirm') }) as HTMLButtonElement
    // Paying more than is owed waits for the advance to be ticked.
    expect(confirm().disabled).toBe(true)
    fireEvent.click(within(d).getByRole('switch', { name: tx('purchases.keep_advance') }))
    await settle()
    expect(confirm().disabled).toBe(false)
    fireEvent.click(confirm())
    await waitFor(() => expect(within(topDialog()).queryByText(tx('purchases.went_on'))).not.toBeNull(), { timeout: 30_000 })
    d = topDialog()
    // The invoices were placed in the order they fell due, the oldest first.
    const placed = [...d.querySelectorAll('.rounded-btn.border')].map((x) => x.querySelector('span')?.textContent)
    expect(placed.slice(0, oldest.length)).toEqual(oldest.map((o: any) => o.doc_no ?? tx('purchases.no_doc')))
    fireEvent.click(within(d).getByRole('button', { name: tx('common.done') }))
    await settle()

    const after = await api('supplier_statement', { p_org: org(), p_supplier: sup.id })
    // Nothing owed any more: the account now stands 100 DH in the shop's favour.
    expect(Number(after.supplier.balance)).toBe(-100)
    expect(Number(after.supplier.advance) - Number(st.supplier.advance)).toBe(100)
    expect(after.open.length).toBe(0)
    check('purchases › after paying with an advance')
    await closeDialogs()
  })
})
