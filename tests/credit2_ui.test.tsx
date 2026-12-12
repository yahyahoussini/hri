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
