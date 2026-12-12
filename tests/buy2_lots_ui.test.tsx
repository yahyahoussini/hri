// @vitest-environment jsdom
//
// Buying, second round, by clicking: the lots near their expiry date in Stock (the demo's two, one thrown away,
// one marked sold) and the warning when too much cash goes to one supplier in a day (never a block).
import { beforeAll, describe, expect, it } from 'vitest'
import { api, check, closeDialogs, enterAs, fireEvent, mountApp, open, openTab, org, screen, settle, topDialog, tx, typeInto, waitFor, watchPage, within } from './ui_helpers'
import { CASH_LIMIT_DAY } from '../src/screens/purchases/shared'

watchPage()
beforeAll(async () => { mountApp(); await enterAs('owner') }, 180_000)

const selectWith = (root: HTMLElement, value: string) => {
  const o = root.querySelector<HTMLOptionElement>(`select option[value="${value}"]`)
  if (!o) throw new Error(`no select offers ${value}`)
  return o.parentElement as HTMLSelectElement
}
const stockOf = async (productId: string) =>
  (await api('purchase_products', { p_org: org() })).find((p: any) => p.id === productId)

describe('expiry dates', () => {
  it('the demo delivery came with free milk, and both lots show on the Péremptions tab', async () => {
    const row = (await api('list_purchases', { p_org: org(), p_filter: { q: 'BL-88213' } }))[0]
    const bl = await api('get_purchase', { p_org: org(), p_purchase: row.id })
    const milk = bl.lines.find((l: any) => Number(l.free_qty) > 0)
    expect(Number(milk.free_qty)).toBe(12)
    expect(Number(milk.qty)).toBe(156)
    expect(milk.expiry_date).toBeTruthy()

    await open('stock')
    await openTab(tx('stock.tab_expiry'))
    check('stock › expiry')
    const main = document.querySelector('main') as HTMLElement
    expect(main.textContent).toContain(tx('expiry.not_picked'))
    await waitFor(() => expect(main.querySelectorAll('[data-lot]').length).toBe(2), { timeout: 30_000 })
    expect(main.textContent).toContain('Lait UHT 1 L')
    expect(main.textContent).toContain(tx('expiry.in_days', { n: 9 }))
    // Only seven days: the semolina (24 days away) leaves the list.
    fireEvent.click(within(main).getByRole('tab', { name: tx('expiry.days', { n: 7 }) }))
    await waitFor(() => expect(main.querySelectorAll('[data-lot]').length).toBe(0), { timeout: 30_000 })
    fireEvent.click(within(main).getByRole('tab', { name: tx('expiry.days', { n: 30 }) }))
    await waitFor(() => expect(main.querySelectorAll('[data-lot]').length).toBe(2), { timeout: 30_000 })
  }, 120_000)

  it('throws a lot away (out of the stock as a loss) and marks the other as sold', async () => {
    const main = document.querySelector('main') as HTMLElement
    const lots = (await api('list_lots', { p_org: org(), p_days: 30 })).rows
    const milkLot = lots.find((l: any) => l.name === 'Lait UHT 1 L')
    const before = await stockOf(milkLot.product_id)
    const milkRow = main.querySelector(`[data-lot="${milkLot.id}"]`) as HTMLElement
    fireEvent.click(within(milkRow).getByRole('button', { name: tx('expiry.mark_thrown') }))
    await settle()
    const d = topDialog()
    typeInto(within(d).getByLabelText(tx('expiry.thrown_qty')), '6')
    fireEvent.click(within(d).getByRole('button', { name: tx('expiry.mark_thrown') }))
    await waitFor(() => expect(document.querySelectorAll('[role=dialog]').length).toBe(0), { timeout: 30_000 })
    await waitFor(() => expect(main.querySelectorAll('[data-lot]').length).toBe(1), { timeout: 30_000 })
    const after = await stockOf(milkLot.product_id)
    expect(Number(after.stock)).toBeCloseTo(Number(before.stock) - 6, 3)

    const other = main.querySelector('[data-lot]') as HTMLElement
    fireEvent.click(within(other).getByRole('button', { name: tx('expiry.mark_sold') }))
    await waitFor(() => expect(main.querySelectorAll('[data-lot]').length).toBe(0), { timeout: 30_000 })
    expect(main.textContent).toContain(tx('expiry.none'))
    expect((await api('list_lots', { p_org: org(), p_days: 30 })).rows).toHaveLength(0)
  }, 120_000)
})

describe('cash paid to one supplier', () => {
  it('warns above the day’s limit in cash, and not by transfer', async () => {
    await open('purchases')
    await openTab(tx('purchases.tab_suppliers'))
    fireEvent.click(within(document.querySelector('main') as HTMLElement).getByText('Distribution Atlas').closest('tr') as HTMLElement)
    await waitFor(() => expect(within(topDialog()).getByRole('button', { name: tx('purchases.pay') })).toBeTruthy(), { timeout: 30_000 })
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('purchases.pay') }))
    await settle()
    const d = topDialog()
    typeInto(within(d).getByLabelText(new RegExp(`^${tx('common.amount')}`)), String(CASH_LIMIT_DAY + 500))
    fireEvent.change(selectWith(d, 'cash'), { target: { value: 'cash' } })
    await waitFor(() => expect(d.querySelector('[data-cash-limit]')).not.toBeNull(), { timeout: 30_000 })
    check('pay › cash limit')
    // A warning, never a block: the button is as it would be without it.
    const confirm = () => (within(d).getByRole('button', { name: tx('purchases.pay_confirm') }) as HTMLButtonElement).disabled
    const inCash = confirm()
    fireEvent.change(selectWith(d, 'transfer'), { target: { value: 'transfer' } })
    await waitFor(() => expect(d.querySelector('[data-cash-limit]')).toBeNull(), { timeout: 30_000 })
    expect(confirm()).toBe(inCash)
    // Under the limit in cash: no warning.
    typeInto(within(d).getByLabelText(new RegExp(`^${tx('common.amount')}`)), '100')
    fireEvent.change(selectWith(d, 'cash'), { target: { value: 'cash' } })
    await settle()
    expect(d.querySelector('[data-cash-limit]')).toBeNull()
    expect(confirm()).toBe(false)
    expect(screen.queryAllByRole('dialog').length).toBeGreaterThan(0)
    await closeDialogs()
  }, 120_000)
})
