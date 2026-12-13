// @vitest-environment jsdom
//
// Faster till moments, used by clicking in the demo shop: a debt payment taken at the till with the ticket kept as
// it was, old credit paid from a sale's change, the right that hides both, and the drawer counted note by note at
// closing (blind for a caissier, with the gap for the owner), the single total instead, tomorrow's float, and the
// count in Journées & chèques.
import { beforeAll, describe, expect, it } from 'vitest'
import {
  api, check, closeDialogs, dialogs, enterAs, fireEvent, mountApp, open, org, payButton, problems, screen, settle, tap, topDialog, tx, typeInto, waitFor, watchPage, within,
} from './ui_helpers'

watchPage()

let printed = 0
let paper = ''
beforeAll(async () => {
  ;(window as unknown as { print: () => void }).print = () => {
    printed++
    paper = [...document.querySelectorAll('body > .print-area')].map((e) => e.textContent).join('\n')
  }
  localStorage.setItem('hri.device.auto_print', '1')       // tickets and receipts print by themselves on this computer
  mountApp()
  await enterAs('caissier')
  await open('till')
}, 180_000)

const fmt = new Intl.NumberFormat('fr-MA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const money = (n: number) => `${fmt.format(n)}\u00a0DH`              // as the screens write it, with a no-break space
const typed = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', ','))   // an amount as a box shows it
const key = (k: string) => fireEvent.keyDown(document.body, { key: k })
const lines = () => [...document.querySelectorAll<HTMLElement>('main [data-testid=till-lines] > li')]
const ticketState = () => ({
  lines: lines().map((li) => li.querySelector('[title]')?.getAttribute('title')),
  qty: lines().map((li) => li.querySelector<HTMLInputElement>('input[data-qty]')!.value),
  total: document.querySelector('main [data-testid=till-count]')?.parentElement?.parentElement?.textContent,
})
const button = (d: HTMLElement, k: string, vars?: Record<string, string | number>) => within(d).getByRole('button', { name: tx(k, vars) })
const input = (d: HTMLElement, label: string) => d.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!
const customer = async (name: string) => (await api('list_customers', { p_org: org() })).find((c: any) => c.name === name)
const session = async () => (await api('my_context')).memberships[0].registers[0].open_session.id as string
const versementButton = () => screen.queryByRole('button', { name: new RegExp(`^${tx('tillfast.versement')}`) })
async function chooseCustomer(name: string) {
  key('F4')
  await settle()
  fireEvent.click(within(topDialog()).getByText(name))
  await settle()
}
const emptyTicket = async () => {
  fireEvent.click(screen.getByText(tx('till.empty_ticket')))
  if (screen.queryByText(tx('till.empty_sure', { n: lines().length }))) fireEvent.click(screen.getByText(tx('till.empty_sure', { n: lines().length })))
  await settle()
}

describe('a debt payment without leaving the till', () => {
  it('takes it for the ticket’s customer, prints the receipt, and gives the ticket back exactly as it was', async () => {
    tap('Farine 5 kg')
    tap('Farine 5 kg')
    tap('Riz 1 kg')
    await chooseCustomer('Supérette Anfa')
    const ticket = ticketState()
    expect(ticket.lines).toHaveLength(2)
    const anfa = await customer('Supérette Anfa')
    expect(anfa.balance).toBeGreaterThan(500)
    const day = await api('cash_session_summary', { p_org: org(), p_session: await session() })

    key('F10')
    await settle()
    const d = topDialog()
    check('till › versement')
    expect(within(d).getByTestId('versement-name').textContent).toBe('Supérette Anfa')
    expect(within(d).getByTestId('versement-balance').textContent).toBe(money(anfa.balance))
    expect(d.textContent).toContain(money(anfa.credit_limit))
    // The whole balance is proposed; a round amount is one tap.
    expect(input(d, tx('common.amount')).value).toBe(typed(anfa.balance))
    fireEvent.click(within(d).getByRole('button', { name: '500,00' }))
    expect(within(d).getByTestId('versement-after').textContent).toBe(money(anfa.balance - 500))
    // More than the debt cannot be saved.
    typeInto(input(d, tx('common.amount')), String(anfa.balance + 1))
    expect(button(d, 'customers.collect_confirm')).toHaveProperty('disabled', true)
    typeInto(input(d, tx('common.amount')), '500')
    // A cheque needs its number and date, as everywhere.
    fireEvent.click(within(d).getByRole('radio', { name: tx('acct.method_cheque') }))
    expect(within(d).getByLabelText(tx('cheque.number'))).toBeTruthy()
    expect(button(d, 'customers.collect_confirm')).toHaveProperty('disabled', true)
    fireEvent.click(within(d).getByRole('radio', { name: tx('acct.method_cash') }))
    const before = printed
    fireEvent.click(button(d, 'customers.collect_confirm'))
    await waitFor(() => expect(topDialog().querySelector('[data-receipt]')).not.toBeNull(), { timeout: 30_000 })

    // The receipt: old balance, amount, new balance, the cashier, the date.
    const r = topDialog()
    const paid = (await api('customer_statement', { p_org: org(), p_customer: anfa.id })).ledger.find((l: any) => l.kind === 'payment')
    const rec = await api('payment_receipt', { p_org: org(), p_payment: paid.ref_id })
    const text = r.querySelector('[data-receipt]')!.textContent!
    expect(text).toContain(tx('acct.receipt_title'))
    expect(text).toContain(rec.receipt_code)
    expect(text).toContain(`${tx('acct.balance_before')}${money(anfa.balance)}`)
    expect(text).toContain(`${tx('acct.received')}${money(500)}`)
    expect(text).toContain(`${tx('acct.balance_after')}${money(anfa.balance - 500)}`)
    expect(text).toContain(`${tx('acct.received_by')} : Youssef Idrissi`)
    expect(text).toContain(new Intl.DateTimeFormat('fr-MA', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', numberingSystem: 'latn' }).format(new Date(rec.created_at)))
    check('till › versement receipt')
    // Printed by itself (this computer prints through the browser): the paper is the receipt.
    await waitFor(() => expect(printed).toBe(before + 1), { timeout: 5_000 })
    expect(paper).toContain(rec.receipt_code)
    expect(paper).toContain(money(anfa.balance - 500))

    fireEvent.click(button(r, 'tillfast.back_to_ticket'))
    await settle()
    expect(dialogs()).toHaveLength(0)
    // The ticket is exactly as it was; its customer shows the new balance.
    expect(ticketState()).toEqual(ticket)
    expect(document.querySelector('main')!.textContent).toContain(`${tx('customers.owes')} ${money(anfa.balance - 500)}`)
    expect((await customer('Supérette Anfa')).balance).toBe(anfa.balance - 500)
    // In the cash day, like any payment taken in Clients & crédit.
    const after = await api('cash_session_summary', { p_org: org(), p_session: await session() })
    expect(after.debt_payments).toBe(day.debt_payments + 500)
    expect(after.debt_payments_by_method.cash).toBe((day.debt_payments_by_method.cash ?? 0) + 500)
    await emptyTicket()
  }, 90_000)

  it('asks who pays when the ticket has no customer, among those who owe only', async () => {
    expect(lines()).toHaveLength(0)
    fireEvent.click(versementButton()!)
    await settle()
    let d = topDialog()
    expect(d.textContent).toContain(tx('tillfast.pick_debtor'))
    expect(d.textContent).not.toContain(tx('till.walk_in'))
    const debtors = (await api('list_customers', { p_org: org(), p_only_debtors: true })).map((c: any) => c.name)
    const all = (await api('list_customers', { p_org: org() })).map((c: any) => c.name)
    expect(debtors.length).toBeLessThan(all.length)
    for (const name of all) expect(d.textContent!.includes(name)).toBe(debtors.includes(name))
    fireEvent.click(within(d).getByText('Épicerie Al Amal'))
    await settle()
    d = topDialog()
    expect(within(d).getByTestId('versement-name').textContent).toBe('Épicerie Al Amal')
    // Another customer, then cancel: nothing is saved and the ticket stays empty.
    fireEvent.click(button(d, 'tillfast.change_customer'))
    await settle()
    fireEvent.click(within(topDialog()).getByText('Hanout Si Brahim'))
    await settle()
    expect(within(topDialog()).getByTestId('versement-name').textContent).toBe('Hanout Si Brahim')
    fireEvent.click(button(topDialog(), 'common.cancel'))
    await settle()
    expect(dialogs()).toHaveLength(0)
    expect(lines()).toHaveLength(0)
  })

  it('pays part of the old credit from a sale’s change: one visit, one paper', async () => {
    tap('Farine 5 kg')
    await chooseCustomer('Épicerie Al Amal')
    const amal = await customer('Épicerie Al Amal')
    fireEvent.click(payButton())
    await settle()
    const d = topDialog()
    typeInto(input(d, tx('pay.received')) ?? d.querySelector('input.num')!, '100')
    const total = Number((await api('pos_catalog', { p_org: org(), p_register: (await api('my_context')).memberships[0].registers[0].id })).products.find((p: any) => p.name === 'Farine 5 kg').prices[amal.price_level])
    const change = 100 - total
    expect(within(d).getByTestId('pay-change').textContent).toContain(money(change))
    // The offer is there because the customer owes and there is change to give.
    fireEvent.click(within(within(d).getByTestId('pay-old-credit')).getByRole('button', { name: tx('tillfast.also_debt') }))
    expect(input(d, tx('tillfast.on_old_credit')).value).toBe(typed(change))
    typeInto(input(d, tx('tillfast.on_old_credit')), '50')
    expect(within(d).getByTestId('pay-change').textContent).toContain(money(change - 50))
    expect(within(d).getByTestId('pay-debt-move').textContent).toBe(tx('tillfast.balance_move', { before: money(amal.balance), after: money(amal.balance - 50) }))
    check('till › pay with old credit')
    fireEvent.click(button(d, 'pay.confirm'))
    await screen.findByRole('button', { name: tx('till.next_customer') }, { timeout: 30_000 })
    const sold = topDialog()
    expect(within(sold).getByTestId('sold-change').textContent).toBe(money(change - 50))
    expect(within(sold).getByTestId('sold-versement').textContent).toBe(tx('tillfast.sold_versement', { amount: money(50), balance: money(amal.balance - 50) }))
    expect(sold.textContent).toContain(tx('tillfast.paper_versement'))
    check('till › sold with old credit')
    fireEvent.click(screen.getByRole('button', { name: tx('till.next_customer') }))
    await settle()
    const sale = (await api('list_sales', { p_org: org(), p_filter: { limit: 1 } }))[0]
    const full = await api('get_sale', { p_org: org(), p_sale_id: sale.id })
    expect([full.total, full.change_given, full.credit_amount]).toEqual([total, change - 50, 0])
    expect((await customer('Épicerie Al Amal')).balance).toBe(amal.balance - 50)
  }, 60_000)

  it('counts blind for a caissier, by note or as one total, and remembers the choice on this computer', async () => {
    fireEvent.click(screen.getByRole('button', { name: tx('till.close') }))
    await settle()
    const d = topDialog()
    expect(d.querySelectorAll('[data-coin]')).toHaveLength(12)
    expect(d.textContent).toContain(tx('z.blind'))
    expect(within(d).queryByTestId('count-expected')).toBeNull()
    fireEvent.click(button(d, 'tillfast.one_more', { value: '200 DH' }))
    fireEvent.click(button(d, 'tillfast.one_more', { value: '200 DH' }))
    typeInto(input(d, tx('tillfast.count_of', { value: '10 DH' })), '3')
    fireEvent.click(button(d, 'tillfast.one_more', { value: '0,50 DH' }))
    expect(within(d).getByTestId('count-total').textContent).toBe(money(430.5))
    fireEvent.click(button(d, 'tillfast.one_less', { value: '200 DH' }))
    expect(within(d).getByTestId('count-total').textContent).toBe(money(230.5))
    expect(within(d).queryByTestId('count-gap')).toBeNull()                  // no gap before closing: the count is blind
    check('till › closing, blind')
    fireEvent.click(within(d).getByRole('tab', { name: tx('tillfast.mode_total') }))
    expect(localStorage.getItem('hri.device.count_grid')).toBe('0')
    expect(d.querySelectorAll('[data-coin]')).toHaveLength(0)
    typeInto(input(d, tx('z.counted')), '612.40')
    expect(within(d).getByTestId('count-total').textContent).toBe(money(612.4))
    fireEvent.click(within(d).getByRole('tab', { name: tx('tillfast.mode_grid') }))
    expect(localStorage.getItem('hri.device.count_grid')).toBe('1')
    expect(within(d).getByTestId('count-total').textContent).toBe(money(230.5))
    fireEvent.click(button(d, 'common.cancel'))
    await settle()
  })

  it('hides both from a caissier whose shop took the right to take payments away', async () => {
    await enterAs('owner')
    await api('set_role_permission', { p_org: org(), p_role: 'caissier', p_permission: 'payments.collect', p_allowed: false })
    await enterAs('caissier')
    await open('till')
    expect(versementButton()).toBeNull()
    key('F10')
    await settle()
    expect(dialogs()).toHaveLength(0)
    tap('Farine 5 kg')
    await chooseCustomer('Hanout Si Brahim')
    fireEvent.click(payButton())
    await settle()
    typeInto(topDialog().querySelector('input.num')!, '100')
    expect(within(topDialog()).queryByTestId('pay-old-credit')).toBeNull()
    fireEvent.click(button(topDialog(), 'common.cancel'))
    await settle()
    await emptyTicket()
    await enterAs('owner')
    await api('set_role_permission', { p_org: org(), p_role: 'caissier', p_permission: 'payments.collect', p_allowed: true })
  }, 90_000)
})

describe('closing with the drawer counted note by note', () => {
  let deposit = 0
  let z = 0
  it('shows the owner the expected cash and the gap in words, then closes with the count and tomorrow’s float', async () => {
    await open('till')
    fireEvent.click(screen.getByRole('button', { name: tx('till.close') }))
    await settle()
    const d = topDialog()
    const sum = await api('cash_session_summary', { p_org: org(), p_session: await session() })
    const expected = Number(sum.expected_cash)
    expect(within(d).getByTestId('count-expected').textContent).toBe(tx('z.expected_now', { amount: money(expected) }))
    // As one total: 20 short, 10 too much, right.
    fireEvent.click(within(d).getByRole('tab', { name: tx('tillfast.mode_total') }))
    typeInto(input(d, tx('z.counted')), (expected - 20).toFixed(2))
    expect(within(d).getByTestId('count-gap').textContent).toBe(tx('tillfast.short', { amount: money(20) }))
    typeInto(input(d, tx('z.counted')), (expected + 10).toFixed(2))
    expect(within(d).getByTestId('count-gap').textContent).toBe(tx('tillfast.over', { amount: money(10) }))
    typeInto(input(d, tx('z.counted')), expected.toFixed(2))
    expect(within(d).getByTestId('count-gap').textContent).toBe(tx('tillfast.right'))
    // Note by note: the drawer as it is, down to 5 centimes.
    fireEvent.click(within(d).getByRole('tab', { name: tx('tillfast.mode_grid') }))
    let left = Math.floor(Math.round(expected * 100) / 5) * 5
    const counted = left / 100
    const want: Array<{ value: number; count: number }> = []
    for (const c of [20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5]) {
      const n = Math.floor(left / c)
      left -= n * c
      if (n > 0) want.push({ value: c / 100, count: n })
      const name = `${Number.isInteger(c / 100) ? String(c / 100) : (c / 100).toFixed(2).replace('.', ',')} DH`
      typeInto(input(d, tx('tillfast.count_of', { value: name })), n ? String(n) : '')
    }
    expect(within(d).getByTestId('count-total').textContent).toBe(money(counted))
    const gap = Math.round((counted - expected) * 100) / 100
    expect(within(d).getByTestId('count-gap').textContent).toBe(gap === 0 ? tx('tillfast.right') : tx('tillfast.short', { amount: money(-gap) }))
    // Tomorrow's float: the day's own float is proposed; the rest is to deposit.
    expect(input(d, tx('tillfast.keep')).value).toBe(typed(Math.min(Number(sum.opening_float), counted)))
    typeInto(input(d, tx('tillfast.keep')), String(counted + 1))
    expect(d.textContent).toContain(tx('err.keep_over_counted'))
    expect(button(d, 'till.close_confirm')).toHaveProperty('disabled', true)
    typeInto(input(d, tx('tillfast.keep')), '250')
    deposit = Math.round((counted - 250) * 100) / 100
    expect(within(d).getByTestId('count-deposit').textContent).toBe(money(deposit))
    check('till › closing, owner')
    const id = await session()
    fireEvent.click(button(d, 'till.close_confirm'))
    await waitFor(() => expect(topDialog().querySelector('[data-testid=count-block]')).not.toBeNull(), { timeout: 30_000 })
    const block = topDialog().querySelector<HTMLElement>('[data-testid=count-block]')!
    expect(block.textContent).toContain(`${want[0].count} × ${want[0].value} DH`)
    expect(block.textContent).toContain(`${tx('tillfast.deposit')}${money(deposit)}`)
    check('till › Z with the count')
    const saved = (await api('cash_session_count', { p_org: org(), p_session: id })).count
    expect(saved).toEqual({ by_note: true, counted, keep: 250, deposit, lines: want.map((w) => ({ ...w, amount: Math.round(w.value * w.count * 100) / 100 })) })
    z = (await api('list_cash_sessions', { p_org: org(), p_limit: 1 }))[0].z_no
    fireEvent.click(button(topDialog(), 'common.done'))
    await settle()
    // The next day opens with what was left in the drawer.
    const float = document.querySelector<HTMLInputElement>('main input.num')!
    expect(float.value).toBe('250')
    expect(document.querySelector('main')!.textContent).toContain(tx('tillfast.float_left', { amount: money(250) }))
  }, 90_000)

  it('shows the count with the day in Journées & chèques', async () => {
    await open('cash')
    const row = [...document.querySelectorAll<HTMLElement>('main tr.cursor-pointer')].find((tr) => tr.textContent?.startsWith(`Z${z}`))!
    fireEvent.click(row)
    await settle()
    const block = topDialog().querySelector<HTMLElement>('[data-testid=count-block]')!
    expect(block.textContent).toContain(tx('tillfast.count_title'))
    expect(block.textContent).toContain(`${tx('tillfast.keep')}${money(250)}`)
    expect(block.textContent).toContain(`${tx('tillfast.deposit')}${money(deposit)}`)
    check('cash days › count')
    await closeDialogs()
    // A day of the demo's week counted as one total says so.
    const older = [...document.querySelectorAll<HTMLElement>('main tr.cursor-pointer')].at(-1)!
    fireEvent.click(older)
    await settle()
    expect(topDialog().querySelector('[data-testid=count-block]')!.textContent).toContain(tx('tillfast.count_total_only'))
    await closeDialogs()
    expect(problems).toEqual([])
  })
})
