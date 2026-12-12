// @vitest-environment jsdom
// The buying screen, used by clicking: a delivery received by scanning, part paid at once, then paid a bit
// more from its page; the database must hold exactly what was typed. A caissier never sees the screen.
import { beforeAll, describe, expect, it } from 'vitest'
import { act } from 'react'
import { api, check, enterAs, fireEvent, mountApp, navLabels, open, openTab, org, screen, settle, sleep, topDialog, tx, typeInto, waitFor, watchPage, within } from './ui_helpers'

watchPage()
beforeAll(async () => { mountApp(); await enterAs('owner') }, 180_000)

/** The select of a dialog that offers this value. */
const selectWith = (root: HTMLElement, value: string) => {
  const o = root.querySelector<HTMLOptionElement>(`select option[value="${value}"]`)
  if (!o) throw new Error(`no select offers ${value}`)
  return o.parentElement as HTMLSelectElement
}
/** A scanner types fast and ends with Enter, wherever the cursor is. */
const scan = async (code: string) => {
  await act(async () => {
    for (const k of [...code, 'Enter']) fireEvent.keyDown(document.body, { key: k })
  })
  await sleep(30)
}
const findDelivery = async (doc: string) => (await api('list_purchases', { p_org: org(), p_filter: { q: doc } })) as any[]

describe('buying, by clicking', () => {
  it('receives a delivery by scanning, pays part of it, then pays more from its page', async () => {
    await open('purchases')
    check('purchases')
    const atlas = (await api('list_suppliers', { p_org: org() })).find((x: any) => x.name === 'Distribution Atlas')
    const before = (await api('purchase_products', { p_org: org() })).find((p: any) => p.barcodes.includes('6111000000014'))
    expect(before).toBeTruthy()

    fireEvent.click(screen.getAllByRole('button', { name: tx('purchases.receive') })[0])
    await settle()
    let d = topDialog()
    fireEvent.change(selectWith(d, atlas.id), { target: { value: atlas.id } })
    typeInto(within(d).getByLabelText(tx('purchases.doc_no')), 'BL-UI-7')
    fireEvent.change(selectWith(d, '30'), { target: { value: '30' } })

    // The sugar's barcode, scanned twice: one line, two units.
    await scan('6111000000014')
    await scan('6111000000014')
    d = topDialog()
    expect(d.querySelectorAll(`[data-line="${before.id}"]`)).toHaveLength(1)
    const qtyBox = within(d).getByLabelText(tx('purchases.qty')) as HTMLInputElement
    expect(qtyBox.value).toBe('2')
    typeInto(qtyBox, '10')
    // A cost above the selling price is shown plainly, then corrected.
    const costBox = within(d).getByLabelText(tx('purchases.cost'))
    typeInto(costBox, '999')
    expect(within(d).getByText(tx('purchases.cost_above_price'))).toBeTruthy()
    typeInto(costBox, '12')
    expect(within(d).queryByText(tx('purchases.cost_above_price'))).toBeNull()

    // An unknown code offers to create the product.
    await scan('2000000000000')
    expect(within(topDialog()).getByText(tx('purchases.unknown_code', { code: '2000000000000' }))).toBeTruthy()
    fireEvent.click(within(topDialog()).getAllByRole('button', { name: tx('common.cancel') })[0])

    typeInto(within(topDialog()).getByPlaceholderText('0'), '50')
    const save = within(topDialog()).getByRole('button', { name: tx('purchases.receive_confirm') })
    fireEvent.click(save)
    fireEvent.click(save)                                      // a double click saves once
    await waitFor(() => expect(screen.queryByRole('button', { name: tx('purchases.receive_confirm') })).toBeNull(), { timeout: 30_000 })
    await settle()
    check('purchases after receiving')

    const saved = await findDelivery('BL-UI-7')
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({ supplier_id: atlas.id, total: 120, paid: 50, due_remaining: 70, state: 'partial' })
    const days = (Date.parse(saved[0].due_date) - Date.parse(saved[0].doc_date)) / 86400000
    expect(days).toBe(30)
    const after = (await api('purchase_products', { p_org: org() })).find((p: any) => p.id === before.id)
    expect(after.stock).toBeCloseTo(Number(before.stock) + 10, 3)
    expect(after.last_cost).toBe(12)

    // Its page, then 30 more by transfer.
    const row = [...document.querySelectorAll<HTMLElement>('main tr.cursor-pointer')].find((r) => r.textContent?.includes('BL-UI-7'))!
    fireEvent.click(row)
    await settle()
    check('the delivery')
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('purchases.pay') }))
    await settle()
    d = topDialog()
    const amount = d.querySelector<HTMLInputElement>('input[inputmode=decimal]')!
    expect(amount.value).toBe('70')
    typeInto(amount, '30')
    fireEvent.change(selectWith(d, 'transfer'), { target: { value: 'transfer' } })
    fireEvent.click(within(d).getByRole('button', { name: tx('purchases.pay_confirm') }))
    await waitFor(() => expect(within(topDialog()).getByText(tx('purchases.went_on'))).toBeTruthy(), { timeout: 30_000 })
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('common.done') }))
    await settle()
    const paid = (await findDelivery('BL-UI-7'))[0]
    expect(paid).toMatchObject({ paid: 80, due_remaining: 40, state: 'partial' })
    const page = await api('get_purchase', { p_org: org(), p_purchase: paid.id })
    expect(page.payments.map((x: any) => [x.method, x.amount])).toEqual([['cash', 50], ['transfer', 30]])
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await settle()
  }, 120_000)

  it('prints a supplier’s statement on an A4 sheet', async () => {
    await openTab(tx('purchases.tab_suppliers'))
    const atlas = await api('supplier_statement', { p_org: org(), p_supplier: (await api('list_suppliers', { p_org: org() })).find((x: any) => x.name === 'Distribution Atlas').id })
    const row = [...document.querySelectorAll<HTMLElement>('main tr.cursor-pointer')].find((r) => r.textContent?.includes('Distribution Atlas'))!
    fireEvent.click(row)
    await waitFor(() => expect(within(topDialog()).getByText(tx('purchases.account'))).toBeTruthy(), { timeout: 30_000 })
    let printed = 0
    ;(window as unknown as { print: () => void }).print = () => { printed++ }
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('common.print') }))
    expect(printed).toBe(1)
    const sheet = document.querySelector('body > .print-sheet') as HTMLElement
    expect(sheet.textContent).toContain(tx('purchases.statement_title'))
    expect(sheet.textContent).toContain('Distribution Atlas')
    expect(sheet.textContent).toContain(tx('purchases.statement_total'))
    expect(sheet.querySelectorAll('tbody tr').length).toBeGreaterThanOrEqual(atlas.entries.length)
    const last = atlas.entries[atlas.entries.length - 1]
    expect(Number(last.balance_after)).toBe(Number(atlas.supplier.balance))
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await settle()
  }, 60_000)

  it('shows every tab without a refusal', async () => {
    for (const tab of ['dues', 'suppliers', 'cheques', 'deliveries']) {
      await openTab(tx(`purchases.tab_${tab}`))
      check(`purchases › ${tab}`)
    }
    await openTab(tx('purchases.tab_cheques'))
    expect(screen.getByText('0081452')).toBeTruthy()
  }, 60_000)

  it('is not shown to a caissier', async () => {
    await enterAs('caissier')
    expect(navLabels()).not.toContain(tx('nav.purchases'))
  }, 120_000)
})
