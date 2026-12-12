// @vitest-environment jsdom
//
// Buying, second round, by clicking: a delivery with a discount on a line, free goods and a discount on the invoice,
// whose totals before tax, VAT and with tax are shown as the paper has them and saved to the centime; new selling
// prices offered when a cost rises, saved only when ticked.
import { beforeAll, describe, expect, it } from 'vitest'
import { act } from 'react'
import { api, check, closeDialogs, enterAs, fireEvent, mountApp, open, openTab, org, screen, settle, sleep, topDialog, tx, typeInto, waitFor, watchPage, within } from './ui_helpers'
import { paperTotals } from '../src/screens/purchases/shared'

watchPage()
beforeAll(async () => { mountApp(); await enterAs('owner'); await open('purchases') }, 180_000)

const selectWith = (root: HTMLElement, value: string) => {
  const o = root.querySelector<HTMLOptionElement>(`select option[value="${value}"]`)
  if (!o) throw new Error(`no select offers ${value}`)
  return o.parentElement as HTMLSelectElement
}
const scan = async (code: string) => {
  await act(async () => { for (const k of [...code, 'Enter']) fireEvent.keyDown(document.body, { key: k }) })
  await sleep(30)
}
const product = async (id: string) => (await api('purchase_products', { p_org: org() })).find((p: any) => p.id === id)
const startDelivery = async (doc: string) => {
  fireEvent.click(screen.getAllByRole('button', { name: tx('purchases.receive') })[0])
  await settle()
  const d = topDialog()
  const atlas = (await api('list_suppliers', { p_org: org() })).find((x: any) => x.name === 'Distribution Atlas')
  fireEvent.change(selectWith(d, atlas.id), { target: { value: atlas.id } })
  typeInto(within(d).getByLabelText(tx('purchases.doc_no')), doc)
  return atlas
}
const save = async () => {
  fireEvent.click(within(topDialog()).getByRole('button', { name: tx('purchases.receive_confirm') }))
  await waitFor(() => expect(screen.queryByRole('button', { name: tx('purchases.receive_confirm') })).toBeNull(), { timeout: 30_000 })
  await settle()
}
const delivery = async (doc: string) => {
  const row = (await api('list_purchases', { p_org: org(), p_filter: { q: doc } }))[0]
  return api('get_purchase', { p_org: org(), p_purchase: row.id })
}

describe('a delivery as the paper has it', () => {
  it('takes a line discount, free goods and an invoice discount, before tax, and saves the paper’s total', async () => {
    const tea = (await api('purchase_products', { p_org: org() })).find((p: any) => p.barcodes.length > 0 && Number(p.vat_rate) === 20)
    const before = await product(tea.id)
    await startDelivery('F-REMISE-1')
    let d = topDialog()
    fireEvent.click(within(d).getByRole('tab', { name: tx('purchases.prices_ht') }))
    await scan(tea.barcodes[0])
    d = topDialog()
    typeInto(within(d).getByLabelText(tx('purchases.qty')), '12')
    typeInto(within(d).getByLabelText(tx('purchases.cost')), '10')
    typeInto(within(d).getByLabelText(tx('purchases.line_discount')), '5')
    typeInto(within(d).getByLabelText(tx('purchases.free_qty')), '1')
    typeInto(within(d).getByLabelText(tx('purchases.invoice_discount')), '2')
    await settle()
    // 12 × 10 = 120, − 5 % = 114, − 2 % = 111.72 before tax; VAT 20 % = 22.34; 134.06 with tax.
    const expected = paperTotals([{ qty: 12, cost: 10, disc: 5, free: 1, rate: 20, units: 1 }], true, { pct: 2 })
    expect(expected).toMatchObject({ ht: 111.72, vat: 22.34, ttc: 134.06, discount: 2.28 })
    d = topDialog()
    const ttc = d.querySelector('[data-ttc]')!.textContent!
    expect(ttc.replace(/\s/g, '')).toContain('134,06')
    expect(d.querySelector('[data-vat="20"]')!.textContent!.replace(/\s/g, '')).toContain('22,34')
    expect(d.querySelector('[data-real-cost]')).not.toBeNull()          // 134.06 ÷ 13 units, not the 10 typed
    // The paper says 134.06: the form says it matches; a wrong figure says how far it is.
    typeInto(within(d).getByLabelText(tx('purchases.paper_total')), '134.10')
    expect(within(d).getByText(tx('purchases.paper_differs', { gap: '' }).split(' ')[0], { exact: false })).toBeTruthy()
    typeInto(within(d).getByLabelText(tx('purchases.paper_total')), '134,06')
    expect(within(d).getByText(tx('purchases.paper_matches'))).toBeTruthy()
    check('receiving with discounts')
    await save()
    const p = await delivery('F-REMISE-1')
    expect(p).toMatchObject({ total: 134.06, total_ht: 111.72, total_vat: 22.34, discount_amount: 2.28, prices_ht: true })
    expect(p.lines[0]).toMatchObject({ qty: 13, free_qty: 1, discount_pct: 5 })
    expect((await product(tea.id)).stock).toBeCloseTo(Number(before.stock) + 13, 3)
  }, 120_000)

  it('offers new prices when a cost rises, and changes them only when ticked', async () => {
    const all = await api('purchase_products', { p_org: org() })
    const p = all.find((x: any) => x.barcodes.length > 0 && Number(x.price) > 2 && x.price_gros !== null && Number(x.vat_rate) === 20 && Number(x.cost_price) > 0)
    const cost = Math.ceil(Number(p.price) * 1.1)
    await startDelivery('F-PRIX-1')
    await scan(p.barcodes[0])
    let d = topDialog()
    typeInto(within(d).getByLabelText(tx('purchases.cost')), String(cost))
    await settle()
    d = topDialog()
    const box = d.querySelector(`[data-advice="${p.id}"]`) as HTMLElement
    expect(box).not.toBeNull()
    const detail = within(box).getByLabelText(tx('purchases.new_price', { level: tx('level.detail') })) as HTMLInputElement
    const suggested = Number(detail.value)
    expect(suggested).toBeGreaterThan(cost)
    // Kept the margin it had: price ÷ old cost.
    expect(suggested).toBeGreaterThanOrEqual(Math.floor(cost * (Number(p.price) / Number(p.cost_price)) * 10) / 10)
    fireEvent.click(within(box).getByLabelText(tx('purchases.apply_price_of', { level: tx('level.detail') })))
    expect(within(box).getByLabelText(tx('purchases.new_price', { level: tx('level.gros') }))).toBeTruthy()
    check('receiving with new prices')
    await save()
    const after = await product(p.id)
    expect(Number(after.price)).toBe(suggested)
    expect(Number(after.price_gros)).toBe(Number(p.price_gros))        // not ticked: unchanged
  }, 120_000)

  it('shows the paper’s totals on the delivery’s page', async () => {
    const row = [...document.querySelectorAll<HTMLElement>('main tr.cursor-pointer')].find((r) => r.textContent?.includes('F-REMISE-1'))!
    fireEvent.click(row)
    await waitFor(() => expect(topDialog().querySelector('[data-totals]')).not.toBeNull(), { timeout: 30_000 })
    const box = topDialog().querySelector('[data-totals]')!.textContent!.replace(/\s/g, '')
    expect(box).toContain('111,72')
    expect(box).toContain('134,06')
    expect(topDialog().textContent).toContain(tx('purchases.free_line', { qty: '' }).split(' ')[0])
    await closeDialogs()
  }, 60_000)
})

describe('credit notes', () => {
  it('records a credit note kept for later, then uses it when paying', async () => {
    await openTab(tx('purchases.tab_suppliers'))
    const atlas = (await api('list_suppliers', { p_org: org() })).find((x: any) => x.name === 'Distribution Atlas')
    fireEvent.click(within(document.querySelector('main') as HTMLElement).getByText('Distribution Atlas').closest('tr') as HTMLElement)
    await waitFor(() => expect(within(topDialog()).getByRole('button', { name: tx('purchases.credit_add') })).toBeTruthy(), { timeout: 30_000 })
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('purchases.credit_add') }))
    await settle()
    let d = topDialog()
    typeInto(within(d).getByLabelText(tx('common.amount')), '40')
    fireEvent.change(selectWith(d, 'price'), { target: { value: 'price' } })
    typeInto(within(d).getByLabelText(tx('purchases.credit_doc')), 'AV-UI-1')
    fireEvent.click(within(d).getByRole('tab', { name: tx('purchases.credit_keep') }))
    check('credit note form')
    fireEvent.click(within(d).getByRole('button', { name: tx('purchases.credit_confirm') }))
    await waitFor(() => expect(topDialog().querySelector('[data-credit-left]')).not.toBeNull(), { timeout: 30_000 })
    d = topDialog()
    expect(d.textContent).toContain(tx('purchases.entry_credit_note'))
    expect(d.textContent).toContain(tx('purchases.credit_reason_price'))
    const st = await api('supplier_statement', { p_org: org(), p_supplier: atlas.id })
    expect(Number(st.supplier.balance)).toBeCloseTo(Number(atlas.balance) - 40, 2)
    expect(st.credit_left).toBe(40)

    fireEvent.click(within(d).getByRole('button', { name: tx('purchases.pay') }))
    await settle()
    d = topDialog()
    // The credit waiting is used first, unless the reader switches it off.
    await waitFor(() => expect(d.querySelector('[role=switch][aria-checked=true]')).not.toBeNull(), { timeout: 30_000 })
    typeInto(within(d).getByLabelText(new RegExp(`^${tx('common.amount')}`)), '10')
    fireEvent.change(selectWith(d, 'transfer'), { target: { value: 'transfer' } })
    fireEvent.click(within(d).getByRole('button', { name: tx('purchases.pay_confirm') }))
    await waitFor(() => expect(within(topDialog()).queryByText(tx('purchases.went_on'))).not.toBeNull(), { timeout: 30_000 })
    expect(topDialog().textContent!.replace(/\s/g, '')).toContain(tx('purchases.credit_used', { amount: '40,00' }).replace(/\s/g, '').slice(0, 5))
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('common.done') }))
    await settle()
    const after = await api('supplier_statement', { p_org: org(), p_supplier: atlas.id })
    expect(after.credit_left).toBe(0)
    expect(Number(after.supplier.balance)).toBeCloseTo(Number(atlas.balance) - 50, 2)
    await closeDialogs()
  }, 120_000)
})

describe('deposits on crates', () => {
  it('shows both sides, takes a quick return and prints a slip', async () => {
    await openTab(tx('purchases.tab_deposits'))
    check('purchases › deposits')
    const main = document.querySelector('main') as HTMLElement
    expect(main.textContent).toContain(tx('purchases.dep_not_linked'))
    const sup = main.querySelector('[data-side="supplier"]') as HTMLElement
    const cus = main.querySelector('[data-side="customer"]') as HTMLElement
    expect(sup.textContent).toContain('Casier')
    expect(within(sup).getByText('12')).toBeTruthy()
    const row = [...cus.querySelectorAll('tbody tr')][0] as HTMLElement
    expect(row.textContent!.replace(/\s/g, '')).toContain('150,00')
    const before = (await api('deposit_overview', { p_org: org() })).open.find((x: any) => x.side === 'customer')

    fireEvent.click(within(row).getByRole('button', { name: tx('purchases.dep_back') }))
    await settle()
    let d = topDialog()
    typeInto(within(d).getByLabelText(tx('purchases.qty')), '2')
    fireEvent.click(within(d).getByRole('button', { name: tx('common.save') }))
    await waitFor(() => expect(document.querySelectorAll('[role=dialog]').length).toBe(0), { timeout: 30_000 })
    await settle()
    const after = (await api('deposit_overview', { p_org: org() })).open.find((x: any) => x.side === 'customer' && x.partner_id === before.partner_id)
    expect(Number(after.qty)).toBe(Number(before.qty) - 2)
    expect(Number(after.value)).toBe(Number(after.qty) * 30)

    let printed = 0
    ;(window as unknown as { print: () => void }).print = () => { printed++ }
    const again = [...(document.querySelector('main [data-side="customer"]') as HTMLElement).querySelectorAll('tbody tr')][0] as HTMLElement
    fireEvent.click(within(again).getByRole('button', { name: tx('purchases.dep_slip') }))
    await waitFor(() => expect(within(topDialog()).getByRole('button', { name: tx('common.print') })).toBeTruthy(), { timeout: 30_000 })
    d = topDialog()
    await waitFor(() => expect((within(d).getByRole('button', { name: tx('common.print') }) as HTMLButtonElement).disabled).toBe(false), { timeout: 30_000 })
    fireEvent.click(within(d).getByRole('button', { name: tx('common.print') }))
    expect(printed).toBe(1)
    const slip = document.querySelector('body > .print-sheet [data-slip]') as HTMLElement
    expect(slip.textContent).toContain('Casier')
    expect(slip.textContent).toContain(tx('purchases.dep_sign_partner'))
    await closeDialogs()
  }, 120_000)
})
