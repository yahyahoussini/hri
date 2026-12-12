// @vitest-environment jsdom
//
// The credit notebook, second round, used by clicking in the demo shop: a payment and its receipt,
// the statement of account, a reminder, the collecting round, an effet, and payments with no till day open.
import { beforeAll, describe, expect, it } from 'vitest'
import { api, check, closeDialogs, dialogs, enterAs, fireEvent, mountApp, open, openTab, org, screen, settle, topDialog, tx, typeInto, waitFor, watchPage, within } from './ui_helpers'

watchPage()

let printed = 0
beforeAll(async () => {
  ;(window as unknown as { print: () => void }).print = () => { printed++ }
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
