// @vitest-environment jsdom
//
// The credit notebook, second round, used by clicking in the demo shop: a payment and its receipt,
// the statement of account, a reminder, the collecting round, an effet, and payments with no till day open.
import { beforeAll, describe, expect, it } from 'vitest'
import { api, check, closeDialogs, dialogs, enterAs, fireEvent, mountApp, open, openTab, org, screen, settle, topDialog, tx, typeInto, waitFor, watchPage, within } from './ui_helpers'

watchPage()

let printed = 0
let paper = ''   // what was on paper at the last print
beforeAll(async () => {
  ;(window as unknown as { print: () => void }).print = () => {
    printed++
    paper = [...document.querySelectorAll('body > .print-sheet, body > .print-area')].map((e) => e.textContent).join('\n')
  }
  mountApp()
  await enterAs('owner')
  await open('customers')
}, 180_000)

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** The field whose label starts with this text (a hint may follow it). */
const field = (d: HTMLElement, key: string) => within(d).getByLabelText(new RegExp(`^${esc(tx(key))}`))
const button = (d: HTMLElement, key: string, vars?: Record<string, string | number>) => within(d).getByRole('button', { name: tx(key, vars) })
const closed = (n = 0) => waitFor(() => expect(dialogs().length).toBe(n), { timeout: 30_000 })
/** Opens a customer's page from the list. */
async function openCustomer(name: string) {
  fireEvent.click(within(document.querySelector('main') as HTMLElement).getByText(name))
  await settle()
  return topDialog()
}
const waHref = (d: HTMLElement) => decodeURIComponent((within(d).getByRole('link', { name: new RegExp(esc(tx('acct.send_wa'))) }) as HTMLAnchorElement).href)

describe('1. the receipt of a payment', () => {
  it('shows the receipt after a payment, prints it, sends it by WhatsApp, and prints it again from the history', async () => {
    check('customers')
    const before = (await api('list_customers', { p_org: org() })).find((c: any) => c.name === 'Épicerie Al Amal')
    const d = await openCustomer('Épicerie Al Amal')
    fireEvent.click(button(d, 'customers.collect'))
    const p = topDialog()
    typeInto(field(p, 'common.amount'), '150')
    fireEvent.click(within(p).getByRole('tab', { name: tx('method.transfer') }))
    fireEvent.click(button(p, 'customers.collect_confirm'))
    await waitFor(() => expect(topDialog().querySelector('[data-receipt]')).not.toBeNull(), { timeout: 30_000 })
    const r = topDialog()
    const text = r.querySelector('[data-receipt]')!.textContent!
    expect(text).toContain(tx('acct.receipt_title'))
    expect(text).toMatch(/RC-\d{6}/)
    expect(text).toContain(tx('acct.balance_before'))
    check('customers › receipt')
    // WhatsApp to the customer's phone, in French (the customer has no language, the shop reads French).
    const href = waHref(r)
    expect(href).toContain('wa.me/212661203040')
    expect(href).toContain('Reçu de règlement RC-')
    expect(href).toContain('150,00 DH')
    // Printed through the browser: the copy for paper is the receipt.
    fireEvent.click(button(r, 'acct.print_receipt'))
    expect(printed).toBe(1)
    expect(document.querySelector('body > .print-area [data-receipt]')?.textContent).toContain(tx('acct.receipt_title'))
    fireEvent.click(button(r, 'common.done'))
    await closed(1)
    await settle()

    const after = (await api('list_customers', { p_org: org() })).find((c: any) => c.name === 'Épicerie Al Amal')
    expect(after.balance).toBe(before.balance - 150)
    const st = await api('customer_statement', { p_org: org(), p_customer: after.id })
    const code = st.ledger.find((l: any) => l.kind === 'payment').receipt_code
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('acct.reprint', { code }) }))
    await settle()
    expect(topDialog().textContent).toContain(code)
    expect(topDialog().querySelector('[data-receipt]')!.textContent).toContain(tx('method.transfer'))
    check('customers › receipt again')
    await closeDialogs()
  })
})

describe('2. the statement of account', () => {
  it('shows a period with its opening and closing balance, prints it on A4, sends it, and saves it as CSV', async () => {
    const amal = (await api('list_customers', { p_org: org() })).find((c: any) => c.name === 'Épicerie Al Amal')
    const d = await openCustomer('Épicerie Al Amal')
    fireEvent.click(button(d, 'acct.statement'))
    await settle()
    const a = topDialog()
    check('customers › statement')
    fireEvent.click(within(a).getByRole('tab', { name: tx('acct.period_all') }))
    await settle()
    // Everything: from nothing to today's balance, the old book first and the payment of the test above last.
    const lines = [...a.querySelectorAll('tr[data-line]')].map((r) => r.getAttribute('data-line'))
    expect(lines[0]).toBe('opening')
    expect(lines.at(-1)).toBe('payment')
    expect(a.textContent).toContain(tx('acct.closing'))
    const href = waHref(a)
    expect(href).toContain('Relevé de compte — Épicerie Al Amal')
    expect(href).toContain(`Solde dû au`)

    fireEvent.click(button(a, 'acct.print_a4'))
    await waitFor(() => expect(printed).toBe(2))
    expect(paper).toContain(tx('acct.statement'))
    expect(paper).toContain('Épicerie Al Amal')
    expect(paper).toContain(tx('acct.closing'))

    let blob: Blob | null = null
    const url = URL as unknown as { createObjectURL: (b: Blob) => string; revokeObjectURL: (u: string) => void }
    url.createObjectURL = (b: Blob) => { blob = b; return 'blob:statement' }
    url.revokeObjectURL = () => {}
    fireEvent.click(button(a, 'acct.download_csv'))
    expect(blob).not.toBeNull()
    const csv = await new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsText(blob!) })
    expect(csv).toContain('Épicerie Al Amal')
    expect(csv).toContain(tx('acct.opening'))
    expect(csv.trim().split('\n').at(-1)).toContain(`;${amal.balance}`)

    // Between two dates with nothing in them.
    fireEvent.click(within(a).getByRole('tab', { name: tx('acct.period_range') }))
    typeInto(field(a, 'acct.from'), '2020-01-01')
    typeInto(field(a, 'acct.to'), '2020-01-31')
    await settle()
    expect(a.textContent).toContain(tx('acct.no_rows'))
    check('customers › statement between two dates')
    await closeDialogs()
  })
})

describe('3. reminders', () => {
  it('prepares a WhatsApp message in the chosen tone, keeps who reminded, and asks before a second one the same day', async () => {
    const reminded = async () => (await api('list_audit', { p_org: org() })).filter((a: any) => a.action === 'customer.reminded').length
    const before = await reminded()
    const d = await openCustomer('Hanout Si Brahim')
    fireEvent.click(button(d, 'acct.remind'))
    const r = topDialog()
    check('customers › remind')
    expect(r.textContent).toContain(tx('acct.remind_how'))
    fireEvent.click(within(r).getByRole('tab', { name: tx('acct.tone_firm') }))
    const text = (r.querySelector('[data-reminder-text]') as HTMLTextAreaElement).value
    expect(text).toContain('Hanout Si Brahim')
    expect(text).toContain('reste impayé depuis le')
    expect(text).toMatch(/\d{2}\/\d{2}\/\d{4}/)
    const link = within(r).getByRole('link', { name: new RegExp(esc(tx('acct.open_wa'))) }) as HTMLAnchorElement
    expect(decodeURIComponent(link.href)).toContain('wa.me/212670441973')
    fireEvent.click(link)
    await closed(1)
    await settle()
    const brahim = (await api('list_customers', { p_org: org() })).find((c: any) => c.name === 'Hanout Si Brahim')
    expect(brahim.last_reminder).toMatchObject({ tone: 'firm' })
    expect(topDialog().querySelector('[data-reminded]')).not.toBeNull()

    // A second time today: the program says so and asks first.
    fireEvent.click(button(topDialog(), 'acct.remind'))
    const again = topDialog()
    expect(again.textContent).toContain(tx('acct.already_today', { time: '', name: '' }).slice(0, 12))
    expect(within(again).queryByRole('link', { name: new RegExp(esc(tx('acct.open_wa'))) })).toBeNull()
    fireEvent.click(button(again, 'acct.remind_again'))
    fireEvent.click(within(again).getByRole('link', { name: new RegExp(esc(tx('acct.open_wa'))) }))
    await closed(1)
    await settle()
    await closeDialogs()
    expect(await reminded()).toBe(before + 2)
    // The list shows who reminded.
    expect(document.querySelector('main [data-reminded]')).not.toBeNull()
  })

  it('writes to a customer in Arabic in Arabic, and gives the text to copy when there is no phone', async () => {
    await api('upsert_customer', { p_org: org(), p_customer: { name: 'Hanout Bouchra', lang: 'ar', credit_limit: 1000, opening_balance: 420 } })
    typeInto(screen.getByPlaceholderText(tx('customers.search')), 'Bouchra')
    await settle()
    const d = await openCustomer('Hanout Bouchra')
    fireEvent.click(button(d, 'acct.remind'))
    const r = topDialog()
    expect(r.textContent).toContain(tx('acct.remind_copy_how'))
    const text = (r.querySelector('[data-reminder-text]') as HTMLTextAreaElement).value
    expect(text).toContain('السلام عليكم Hanout Bouchra')
    expect(text).toContain('420,00 درهم')
    fireEvent.click(button(r, 'acct.copy'))
    await closed(1)
    await settle()
    await closeDialogs()
    typeInto(screen.getByPlaceholderText(tx('customers.search')), '')
    await settle()
  })
})

describe('4. the collecting round', () => {
  it('lists debtors by oldest debt with the debt split by age, the cheques due this week, a city filter and a list to print', async () => {
    await openTab(tx('acct.tab_round'))
    check('customers › to collect')
    const r = await api('collect_round', { p_org: org() })
    const names = [...document.querySelectorAll('main tr[data-debtor]')].map((e) => e.getAttribute('data-debtor'))
    expect(names).toEqual(r.debtors.map((d: any) => d.name))
    expect(names.length).toBeGreaterThan(2)
    // Oldest first, and each debt split by age adds up to the balance.
    const days = r.debtors.map((d: any) => d.days)
    expect([...days].sort((a: number, b: number) => b - a)).toEqual(days)
    for (const d of r.debtors) expect(Math.round((d.d30 + d.d60 + d.d90 + d.d90p) * 100) / 100).toBe(d.balance)
    // The demo's two cheques that fall due this week.
    expect(document.querySelectorAll('main tr[data-due]').length).toBe(r.due_week.length)
    expect(r.due_week.length).toBeGreaterThanOrEqual(2)

    const select = screen.getByLabelText(tx('acct.city')) as HTMLSelectElement
    fireEvent.change(select, { target: { value: 'Mohammedia' } })
    await settle()
    expect([...document.querySelectorAll('main tr[data-debtor]')].map((e) => e.getAttribute('data-debtor'))).toEqual(['Hanout Si Brahim'])
    fireEvent.click(screen.getByRole('button', { name: tx('acct.print_round') }))
    await waitFor(() => expect(paper).toContain(tx('acct.round_title')))
    expect(paper).toContain('Hanout Si Brahim')
    expect(paper).toContain(tx('acct.collected'))
    expect(paper).not.toContain('Supérette Anfa')
    check('customers › to collect in Mohammedia')
    fireEvent.change(select, { target: { value: '' } })
    await settle()
    // A customer's page opens from the round.
    fireEvent.click(within(document.querySelector('main tr[data-debtor="Supérette Anfa"]') as HTMLElement).getByRole('button', { name: 'Supérette Anfa' }))
    await settle()
    expect(topDialog().textContent).toContain('Supérette Anfa')
    await closeDialogs()
  })
})

describe('5. effets from customers', () => {
  it('takes an effet in the payment window and shows it with the cheques of the till days', async () => {
    await openTab(tx('acct.tab_list'))
    const d = await openCustomer('Supérette Anfa')
    fireEvent.click(button(d, 'customers.collect'))
    const p = topDialog()
    typeInto(field(p, 'common.amount'), '500')
    fireEvent.click(within(p).getByRole('tab', { name: tx('acct.method_effet') }))
    expect((button(p, 'customers.collect_confirm') as HTMLButtonElement).disabled).toBe(true)
    typeInto(field(p, 'acct.effet_number'), 'LCN-7781')
    typeInto(field(p, 'cheque.bank'), 'BMCE Bank')
    typeInto(field(p, 'cheque.due'), '2027-03-15')
    fireEvent.click(button(p, 'customers.collect_confirm'))
    await waitFor(() => expect(topDialog().querySelector('[data-receipt]')).not.toBeNull(), { timeout: 30_000 })
    expect(topDialog().querySelector('[data-receipt]')!.textContent).toContain(`${tx('acct.kind_effet')} n° LCN-7781`)
    expect(waHref(topDialog())).toContain('Effet (LCN) n° LCN-7781, BMCE Bank, échéance 15/03/2027')
    fireEvent.click(button(topDialog(), 'common.done'))
    await closed(1)
    await closeDialogs()

    await open('cash')
    await openTab(tx('cash.tab_cheques'))
    check('cash › cheques with an effet')
    const row = document.querySelector('main tr[data-cheque="LCN-7781"]') as HTMLElement
    expect(row.textContent).toContain(tx('acct.kind_effet'))
    fireEvent.click(within(row).getByRole('button', { name: tx('cheques.deposit') }))
    await settle()
    const list = await api('list_cheques', { p_org: org() })
    expect(list.find((c: any) => c.number === 'LCN-7781')).toMatchObject({ kind: 'effet', status: 'deposited', amount: 500 })
    await open('customers')
  })
})

describe('6. payments with no till day open', () => {
  it('lets a caissier take a cheque with the till closed, and refuses only cash', async () => {
    const live = (await api('list_cash_sessions', { p_org: org(), p_limit: 5 })).find((z: any) => z.status === 'open')
    await api('close_cash_session', { p_org: org(), p_session: live.session_id, p_counted_cash: live.expected_cash ?? 0 })
    await enterAs('caissier')
    await open('customers')
    const d = await openCustomer('Café Atlas')
    fireEvent.click(button(d, 'customers.collect'))
    const p = topDialog()
    typeInto(field(p, 'common.amount'), '40')
    expect(p.textContent).toContain(tx('customers.till_closed'))
    expect((button(p, 'customers.collect_confirm') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(within(p).getByRole('tab', { name: tx('acct.method_cheque') }))
    expect(p.textContent).toContain(tx('acct.no_till_needed'))
    typeInto(field(p, 'cheque.number'), '5512090')
    typeInto(field(p, 'cheque.due'), '2027-01-20')
    fireEvent.click(button(p, 'customers.collect_confirm'))
    await waitFor(() => expect(topDialog().querySelector('[data-receipt]')).not.toBeNull(), { timeout: 30_000 })
    check('customers › cheque with the till closed')
    fireEvent.click(button(topDialog(), 'common.done'))
    await closed(1)
    await closeDialogs()
    // The caissier sees the round's debtors, not the cheques (those are the gérant's).
    await openTab(tx('acct.tab_round'))
    check('customers › to collect, as caissier')
    expect(document.querySelectorAll('main tr[data-debtor]').length).toBeGreaterThan(0)
    expect(screen.queryByText(tx('acct.due_week'))).toBeNull()
  })
})
