// @vitest-environment jsdom
//
// The till at a real hri's counter, used by clicking and typing on the real screens against the demo shop:
// a ticket that is never lost (another screen, a reload, an earlier day), the article "divers" and the
// unknown code, fast quantities on a long ticket, a price level per line, loose goods by amount and scale
// labels, a big catalogue, a small expense from the till, and the cash limit of the tax code.
import { beforeAll, describe, expect, it } from 'vitest'
import { createEvent } from '@testing-library/react'
import {
  api, check, closeDialogs, dialogs, enterAs, fireEvent, latestSale, mountApp, open, org, payButton, problems, screen, settle, sleep, tap, topDialog, tx, typeInto, typePin,
  waitFor, watchPage, within,
} from './ui_helpers'

watchPage()

const scan = (code: string) => {
  let at = createEvent.keyDown(document.body, { key: 'Shift' }).timeStamp
  for (const k of [...code, 'Enter']) {
    const e = createEvent.keyDown(document.body, { key: k })
    Object.defineProperty(e, 'timeStamp', { value: (at += 8) })
    fireEvent(document.body, e)
  }
}
const key = (k: string) => fireEvent.keyDown(document.body, { key: k })
const ticketLines = () => [...document.querySelectorAll<HTMLElement>('main ul.divide-y > li')]
const lineText = () => ticketLines().map((li) => li.textContent ?? '')
const qtyOf = (i: number) => ticketLines()[i].querySelector<HTMLInputElement>('input[data-qty]')!
const emptyTicket = () => fireEvent.click(screen.getByText(tx('till.empty_ticket')))
const ctx = async () => (await api('my_context')).memberships[0]
const keptKeys = () => Object.keys(localStorage).filter((k) => k.startsWith('hri.till.ticket:'))
const pay = async () => {
  fireEvent.click(payButton())
  fireEvent.click(within(topDialog()).getByRole('button', { name: tx('pay.confirm') }))
  await screen.findByRole('button', { name: tx('till.next_customer') }, { timeout: 30_000 })
  fireEvent.click(screen.getByRole('button', { name: tx('till.next_customer') }))
  await settle()
}

describe('a ticket is never lost', () => {
  beforeAll(async () => {
    (window as unknown as { print: () => void }).print = () => {}
    mountApp()
    await enterAs('caissier')
  }, 180_000)

  it('comes back as it was after the cashier went to Clients, and is gone once paid', async () => {
    await open('till')
    check('till')
    tap('Sucre pain 2 kg')
    tap('Huile de table 1 L')
    typeInto(qtyOf(1), '3')
    typeInto(document.querySelector<HTMLInputElement>('main input[placeholder="0"]')!, '2')
    fireEvent.click(screen.getByText(tx('till.add_note')))
    typeInto(screen.getByLabelText(tx('common.note')), 'Livrer chez Si Ahmed')
    fireEvent.click(screen.getByText(tx('till.pick_customer')))
    await settle()
    fireEvent.click(within(topDialog()).getByText('Snack Bab Marrakech'))
    await settle()
    expect(keptKeys()).toHaveLength(1)

    await open('customers')
    await open('till')
    expect(lineText()).toHaveLength(2)
    expect(lineText()[0]).toContain('Sucre pain 2 kg')
    expect(qtyOf(1).value).toBe('3')
    expect(document.querySelector<HTMLInputElement>('main input[placeholder="0"]')!.value).toBe('2')
    expect(screen.getByLabelText<HTMLInputElement>(tx('common.note')).value).toBe('Livrer chez Si Ahmed')
    expect(document.querySelector('main')!.textContent).toContain('Snack Bab Marrakech')
    check('till, kept ticket back')

    await pay()
    const sale = await api('get_sale', { p_org: org(), p_sale_id: (await latestSale()).id })
    expect(sale.note).toBe('Livrer chez Si Ahmed')
    expect(Number(sale.discount_total)).toBe(2)
    expect(keptKeys()).toHaveLength(0)
    await open('tickets')
    await open('till')
    expect(lineText()).toHaveLength(0)
  })

  it('is kept for one person only, and emptying it on purpose forgets it', async () => {
    tap('Thé vert 200 g')
    expect(keptKeys()).toHaveLength(1)
    await enterAs('owner')
    await open('till')
    expect(lineText()).toHaveLength(0)                           // the owner's till is the owner's
    await enterAs('caissier')
    await open('till')
    expect(lineText()[0]).toContain('Thé vert 200 g')
    emptyTicket()
    await settle()
    expect(keptKeys()).toHaveLength(0)
  })

  it('offers a ticket of an earlier till day instead of putting it back by itself', async () => {
    const m = await ctx()
    const reg = m.registers[0]
    const cat = await api('pos_catalog', { p_org: org(), p_register: reg.id })
    const tea = cat.products.find((p: any) => p.name === 'Thé vert 200 g')
    const me = (await api('my_context')).user_id
    localStorage.setItem(`hri.till.ticket:${org()}:${me}:${reg.id}`, JSON.stringify({
      v: 1, session: '00000000-0000-0000-0000-000000000000', saved_at: '2026-12-01T10:00:00Z', customer: null, discount: '', note: '',
      lines: [{ product_id: tea.id, packaging_id: null, qty: 4, price: null }],
    }))
    await open('tickets')
    await open('till')
    expect(lineText()).toHaveLength(0)
    expect(document.body.textContent).toContain(tx('till.kept_title', { date: '01/12/2026', n: 1 }).split('·')[0].trim().slice(0, 12))
    fireEvent.click(screen.getByRole('button', { name: tx('till.kept_take') }))
    await settle()
    expect(lineText()[0]).toContain('Thé vert 200 g')
    expect(qtyOf(0).value).toBe('4')
    expect(screen.queryByRole('button', { name: tx('till.kept_take') })).toBeNull()
    emptyTicket()
    await settle()
    expect(keptKeys()).toHaveLength(0)
    expect(problems).toEqual([])
  })
})

describe('a product that is not in the system, customer waiting', () => {
  it('sells an article "divers" with a price and a quantity, with no stock movement', async () => {
    fireEvent.click(screen.getByRole('button', { name: tx('till.misc') }))
    const d = topDialog()
    expect(d.textContent).toContain(tx('till.misc_title'))
    typeInto(within(d).getByLabelText(tx('till.misc_price')), '7,5')
    typeInto(within(d).getByLabelText(tx('till.qty')), '2')
    fireEvent.click(within(d).getByRole('button', { name: new RegExp(tx('till.weight_add')) }))
    await settle()
    expect(lineText()[0]).toContain(tx('till.misc'))
    expect(lineText()[0]).toContain(tx('till.misc_badge'))
    expect(document.body.textContent).toContain('15,00')
    check('till, misc line')
    await pay()
    const sale = await api('get_sale', { p_org: org(), p_sale_id: (await latestSale()).id })
    expect(sale.lines).toEqual([expect.objectContaining({ product_id: null, label: tx('till.misc'), qty: 2, unit_price: 7.5 })])
  })

  it('offers to sell an unknown code as "divers" at once, the code kept on the line, without leaving the till', async () => {
    scan('6119999999990')
    await sleep(30)
    const d = topDialog()
    expect(d.textContent).toContain(tx('till.unknown_title'))
    expect(d.textContent).toContain(tx('till.unknown_sub_misc'))
    expect(within(d).queryByRole('button', { name: tx('till.unknown_create') })).toBeNull()   // a caissier creates no product
    fireEvent.click(within(d).getByRole('button', { name: new RegExp(tx('till.unknown_misc')) }))
    await settle()
    const m = topDialog()
    expect(m.textContent).toContain('6119999999990')
    typeInto(m.querySelector('input[maxlength="50"]')!, 'Bougies')
    typeInto(within(m).getByLabelText(tx('till.misc_price')), '3')
    fireEvent.keyDown(within(m).getByLabelText(tx('till.misc_price')), { key: 'Enter' })
    await settle()
    expect(dialogs()).toHaveLength(0)
    expect(lineText()[0]).toContain(`${tx('till.misc')} · Bougies`)
    await pay()
    const sess = (await ctx()).registers[0].open_session.id
    const sum = await api('till_misc_summary', { p_org: org(), p_session: sess })
    expect(sum.items.at(-1)).toMatchObject({ label: `${tx('till.misc')} · Bougies`, code: '6119999999990' })
  })

  it('shows the day’s "divers" in the closing figures', async () => {
    fireEvent.click(screen.getByRole('button', { name: tx('till.close') }))
    await settle()
    const d = topDialog()
    const sess = (await ctx()).registers[0].open_session.id
    const sum = await api('till_misc_summary', { p_org: org(), p_session: sess })
    expect(sum.lines).toBeGreaterThanOrEqual(2)
    expect(d.textContent).toContain(tx('z.misc', { n: sum.lines, amount: 'X' }).split(',')[0])
    fireEvent.click(within(d).getByRole('button', { name: tx('common.cancel') }))
    await settle()
  })

  it('lets someone who manages products create the product right there; it goes on the ticket', async () => {
    await enterAs('owner')
    await open('till')
    scan('6119999999983')
    await sleep(30)
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('till.unknown_create') }))
    await settle()
    const d = topDialog()
    expect(within(d).getByDisplayValue('6119999999983')).toBeTruthy()
    typeInto(within(d).getByLabelText(tx('catalog.name')), 'Bougies blanches x6')
    typeInto(within(d).getByLabelText(tx('till.misc_price')), '9')
    const fam = within(d).getByLabelText<HTMLSelectElement>(tx('catalog.family'))
    fireEvent.change(fam, { target: { value: fam.options[1].value } })
    fireEvent.click(within(d).getByRole('button', { name: tx('till.quick_save') }))
    await waitFor(() => expect(lineText()[0] ?? '').toContain('Bougies blanches x6'), { timeout: 30_000 })
    expect(dialogs()).toHaveLength(0)
    const found = await api('find_barcode', { p_org: org(), p_code: '6119999999983' })
    expect(found).toMatchObject({ found: true, name: 'Bougies blanches x6' })
    check('till, product created')
    // Scanned again, it is a product like any other.
    scan('6119999999983')
    await sleep(30)
    expect(qtyOf(0).value).toBe('2')
    emptyTicket()
    await settle()
  })

  it('takes a "divers" line back as goods returned', async () => {
    const target = (await api('list_sales', { p_org: org(), p_filter: { limit: 20 } })).find((x: any) => x.line_count === 1)
    const sale = await api('get_sale', { p_org: org(), p_sale_id: target.id })
    expect(sale.lines[0].product_id).toBeNull()
    key('F8')
    await settle()
    typeInto(within(topDialog()).getByPlaceholderText(tx('tickets.search')), target.ticket_code)
    await settle()
    fireEvent.click(within(topDialog()).getByText(target.ticket_code))
    await settle()
    const d = topDialog()                                                     // the ticket opens on its goods back
    typeInto(d.querySelector('td input')!, '1')
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('tickets.return_confirm') }))
    await waitFor(async () => expect(Number((await api('get_sale', { p_org: org(), p_sale_id: target.id })).lines[0].returned_qty)).toBe(1), { timeout: 30_000 })
    await closeDialogs()
    expect(problems).toEqual([])
  })
})

describe('fast quantities on a long ticket', () => {
  const SUGAR = '6111000000014'
  // A person types: each key carries a time well apart from the one before (a scanner's are 8 ms apart).
  let clock = 0
  const typeKeys = (text: string | string[]) => {
    clock = Math.max(clock, createEvent.keyDown(document.body, { key: 'Shift' }).timeStamp) + 1000
    for (const k of Array.isArray(text) ? text : [...text]) {
      const e = createEvent.keyDown(document.body, { key: k })
      Object.defineProperty(e, 'timeStamp', { value: (clock += 150) })
      fireEvent(document.body, e)
    }
  }
  const enter = () => typeKeys(['Enter'])
  const selectedIndex = () => ticketLines().findIndex((li) => li.getAttribute('aria-selected') === 'true')

  it('adds 12 of the next article after 12*, scanned or tapped, and from the search box with 3x', async () => {
    await open('till')
    expect(lineText()).toHaveLength(0)
    typeKeys('12*')
    await sleep(100)
    expect(document.querySelector('[data-testid=qty-keys]')!.textContent).toContain('12')
    await sleep(300)                                                        // a person, then the scanner
    scan(SUGAR)
    await sleep(100)
    expect(qtyOf(0).value).toBe('12')
    expect(document.querySelector('[data-testid=qty-keys]')).toBeNull()
    typeKeys('6x')
    tap('Huile de table 1 L')
    expect(qtyOf(1).value).toBe('6')
    const search = screen.getByPlaceholderText(tx('till.search'))
    typeInto(search, '3×')
    expect((search as HTMLInputElement).value).toBe('')
    tap('Thé vert 200 g')
    expect(qtyOf(2).value).toBe('3')
    expect(selectedIndex()).toBe(2)                                        // the last line added is in hand
    check('till, fast quantities')
  })

  it('sets the quantity of the line in hand with a number and Enter, moves with the arrows, removes with Delete', async () => {
    key('ArrowUp')
    expect(selectedIndex()).toBe(1)
    typeKeys('24')
    await sleep(100)
    expect(document.querySelector('[data-testid=qty-keys]')!.textContent).toContain('24')
    enter()
    await sleep(20)
    expect(qtyOf(1).value).toBe('24')
    key('+')
    expect(qtyOf(1).value).toBe('25')
    key('-')
    key('-')
    expect(qtyOf(1).value).toBe('23')
    key('ArrowUp')
    key('ArrowUp')                                                          // stays on the first line
    expect(selectedIndex()).toBe(0)
    key('ArrowDown')
    key('Delete')
    expect(lineText()).toHaveLength(2)
    expect(lineText().join()).not.toContain('Huile de table 1 L')
    // In the search box, a number and Enter does the same.
    key('ArrowUp')
    const search = screen.getByPlaceholderText(tx('till.search'))
    typeInto(search, '7')
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(qtyOf(0).value).toBe('7')
  })

  it('never takes keys from a field the person types in, nor a scanner’s digits', async () => {
    const before = lineText().length
    const discount = document.querySelector<HTMLInputElement>('main input[placeholder="0"]')!
    for (const k of '50') fireEvent.keyDown(discount, { key: k })
    fireEvent.keyDown(discount, { key: 'Delete' })
    await sleep(300)
    expect(document.querySelector('[data-testid=qty-keys]')).toBeNull()
    expect(lineText()).toHaveLength(before)
    scan(SUGAR)                                                             // a scan is one more, not a quantity
    await sleep(100)
    expect(qtyOf(0).value).toBe('8')
    expect(document.querySelector('[data-testid=qty-keys]')).toBeNull()
    emptyTicket()
    await settle()
  })

  it('keeps decimal quantities for goods sold by weight', async () => {
    tap('Pois chiches (vrac)')
    await settle()
    typeInto(within(topDialog()).getByPlaceholderText('0,000'), '1')
    fireEvent.keyDown(within(topDialog()).getByPlaceholderText('0,000'), { key: 'Enter' })
    await settle()
    typeKeys('2,5')
    enter()
    expect(qtyOf(0).value).toBe('2.5')
    typeKeys('1,250*')
    tap('Pois chiches (vrac)')                                              // no scale window: the weight was typed
    expect(dialogs()).toHaveLength(0)
    expect(qtyOf(0).value).toBe('3.75')
    emptyTicket()
    await settle()
    expect(problems).toEqual([])
  })
})

describe('a price level per line', () => {
  // The line in hand shows three keys (التقسيط, نصف الجملة, الجملة), each with the article's price.
  const levelKeys = (i: number) => ticketLines()[i].querySelector<HTMLElement>('[data-line-levels]')
  const levelKey = (i: number, lv: string) => levelKeys(i)!.querySelector<HTMLButtonElement>(`[data-level="${lv}"]`)!
  const lit = (i: number) => [...levelKeys(i)!.querySelectorAll('[role=radio]')].filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.getAttribute('data-level'))

  it('is offered to a caissier, who holds the right to choose levels by default', async () => {
    await enterAs('caissier')
    await open('till')
    tap('Sucre pain 2 kg')
    expect(lit(0)).toEqual(['detail'])
    emptyTicket()
    await settle()
  })

  it('gives a walk-in the gros price on the cartons only', async () => {
    await enterAs('owner')
    await open('till')
    tap('Sucre pain 2 kg')
    tap('Huile de table 1 L')
    expect(levelKeys(0)).toBeNull()                                        // a line not in hand stays short: no price keys
    fireEvent.click(ticketLines()[0])                                      // the sugar comes in hand and opens
    expect(lit(0)).toEqual(['detail'])
    expect(levelKey(0, 'gros').textContent).toContain('13,00')             // the key carries the gros price of the sugar
    fireEvent.click(levelKey(0, 'gros'))
    expect(lit(0)).toEqual(['gros'])
    expect(lineText()[1]).toContain('19,00')                               // the oil stays at the detail price
    check('till, line level')
    await pay()
    const sale = await api('get_sale', { p_org: org(), p_sale_id: (await latestSale()).id })
    expect(sale.lines.map((l: any) => [Number(l.unit_price), Number(l.list_price)])).toEqual([[13, 13], [19, 19]])
    expect(Number(sale.total)).toBe(32)
  })

  it('keeps a price edited by hand when the customer is chosen afterwards, still marked as edited', async () => {
    tap('Sucre pain 2 kg')
    tap('Huile de table 1 L')
    const price = [...ticketLines()[1].querySelectorAll('button')].find((b) => b.className.includes('underline'))!
    fireEvent.click(price)
    const edit = ticketLines()[1].querySelector<HTMLInputElement>('input.w-24')!
    typeInto(edit, '17,5')
    fireEvent.keyDown(edit, { key: 'Enter' })
    await settle()
    fireEvent.click(screen.getByText(tx('till.pick_customer')))
    await settle()
    fireEvent.click(within(topDialog()).getByText('Supérette Anfa'))           // a gros customer
    await settle()
    expect(lineText()[0]).toContain('13,00')                               // the sugar follows the customer
    expect(lineText()[1]).toContain('17,50')                               // the oil keeps its price…
    expect(lineText()[1]).toContain(tx('till.price_changed'))               // …marked as changed
    emptyTicket()
    await settle()
    expect(problems).toEqual([])
  })
})

describe('loose goods', () => {
  it('works out the weight to the gram for an amount ("10 DH de lentilles") and shows both', async () => {
    tap('Lentilles (vrac)')                                                // 16 DH a kilo at the detail price
    await settle()
    const d = topDialog()
    typeInto(within(d).getByLabelText(tx('till.weight_amount')), '10')
    expect(within(d).getByLabelText<HTMLInputElement>(tx('till.weight')).value).toBe('0,625')
    expect(d.textContent).toContain('10,00')
    fireEvent.keyDown(within(d).getByLabelText(tx('till.weight_amount')), { key: 'Enter' })
    await settle()
    expect(qtyOf(0).value).toBe('0.625')
    expect(lineText()[0]).toContain('10,00')
    emptyTicket()
    await settle()
  })

  it('reads a shop scale’s label when a product’s own code is its item code: weight for loose goods, price for pieces', async () => {
    const fam = (await api('pos_catalog', { p_org: org(), p_register: (await ctx()).registers[0].id })).families[0].id
    await api('upsert_product', { p_org: org(), p_product: { name: 'Olives noires (vrac)', sku: '12345', unit: 'kg', sold_by_weight: true, price_detail: 30, family_id: fam } })
    await api('upsert_product', { p_org: org(), p_product: { name: 'Fromage portion', sku: '00777', price_detail: 2.5, family_id: fam } })
    await open('tickets')
    await open('till')
    const { withCheckDigit } = await import('../src/lib/barcode')
    scan(withCheckDigit('201234500750'))                                   // 750 g of olives
    await sleep(60)
    expect(dialogs()).toHaveLength(0)
    expect(lineText()[0]).toContain('Olives noires (vrac)')
    expect(qtyOf(0).value).toBe('0.75')
    expect(lineText()[0]).toContain('22,50')
    scan(withCheckDigit('210077700750'))                                   // 7,50 DH of cheese: 3 portions
    await sleep(60)
    expect(lineText()[1]).toContain('Fromage portion')
    expect(qtyOf(1).value).toBe('3')
    scan(withCheckDigit('210077700760'))                                   // 7,60 DH is no whole number of portions
    await sleep(60)
    expect(document.body.textContent).toContain(tx('till.scale_bad', { product: 'Fromage portion' }))
    expect(qtyOf(1).value).toBe('3')
    emptyTicket()
    await settle()
    expect(problems).toEqual([])
  })
})

describe('a small expense from the till', () => {
  beforeAll(() => { if (document.body.children.length === 0) mountApp() })
  it('a caissier pays the porter from the drawer with the manager’s code, and it lands with the charges', async () => {
    await enterAs('caissier')
    await open('till')
    fireEvent.click(screen.getByRole('button', { name: tx('till.cash_move') }))
    const move = topDialog()
    fireEvent.click(within(move).getByRole('tab', { name: tx('till.expense') }))
    expect(within(move).queryByRole('button', { name: tx('expense.salary') })).toBeNull()   // no salaries from the drawer
    fireEvent.click(within(move).getByRole('button', { name: tx('expense.transport') }))
    typeInto(within(move).getByLabelText(tx('common.amount')), '35')
    typeInto(within(move).getByLabelText(tx('common.reason')), 'Porteur pour la livraison')
    fireEvent.click(within(move).getByRole('button', { name: tx('common.save') }))
    await screen.findByText(tx('approval.title'), undefined, { timeout: 30_000 })
    const ask = topDialog()
    expect(within(ask).getByTestId('approval-step').textContent).toContain('35,00')
    await within(ask).findByText('Salma Bennani')
    fireEvent.click(within(ask).getByText('Salma Bennani'))
    await typePin('2222')
    await waitFor(() => expect(dialogs().length).toBe(0), { timeout: 30_000 })
    await settle()
    await enterAs('owner')
    const list = await api('list_expenses', { p_org: org() })
    const rows: any[] = list.items ?? list.rows ?? list.expenses ?? list
    const row = rows.find((x) => x.note === 'Porteur pour la livraison')
    expect(row).toMatchObject({ category: 'transport', method: 'cash_till' })
    expect(Number(row.amount)).toBe(35)
    expect(problems).toEqual([])
  }, 120_000)
})

describe('the cash limit of the tax code', () => {
  beforeAll(() => { if (document.body.children.length === 0) mountApp() })
  it('warns, without blocking, when a sale takes 20 000 DH or more in cash', async () => {
    await enterAs('caissier')
    await open('till')
    tap('Huile de table 5 L')
    fireEvent.click(payButton())
    let box = topDialog()
    expect(within(box).queryByTestId('cash-limit')).toBeNull()
    fireEvent.click(within(box).getByRole('button', { name: tx('common.cancel') }))
    const qty = qtyOf(0)
    typeInto(qty, '250')                                              // 250 × 92 DH = 23 000 DH
    fireEvent.click(payButton())
    box = topDialog()
    expect(within(box).getByTestId('cash-limit')).toBeTruthy()
    const before = await latestSale()
    fireEvent.click(within(box).getByRole('button', { name: tx('pay.confirm') }))
    await screen.findByRole('button', { name: tx('till.next_customer') }, { timeout: 30_000 })
    const sale = await latestSale()
    expect(sale.id).not.toBe(before.id)                               // it never blocks the sale
    fireEvent.click(screen.getByRole('button', { name: tx('till.next_customer') }))
    await settle()
    expect(problems).toEqual([])
  }, 120_000)
})
