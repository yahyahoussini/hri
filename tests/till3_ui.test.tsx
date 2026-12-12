// @vitest-environment jsdom
//
// The till's third round of fixes, used by clicking and typing on the real screens against the demo shop:
// an unknown code typed by hand opens the same choice as a scanned one.
import { beforeAll, describe, expect, it } from 'vitest'
import {
  check, closeDialogs, dialogs, enterAs, fireEvent, mountApp, open, screen, settle, tap, topDialog, tx, typeInto,
  watchPage, within,
} from './ui_helpers'

watchPage()

const ticketLines = () => [...document.querySelectorAll<HTMLElement>('main ul.divide-y > li')]
const qtyOf = (i: number) => ticketLines()[i].querySelector<HTMLInputElement>('input[data-qty]')!
const searchBox = () => screen.getByPlaceholderText<HTMLInputElement>(tx('till.search'))
const typeCode = (code: string) => {
  const box = searchBox()
  box.focus()
  typeInto(box, code)
  // A real key press, not wrapped by the test library: the screen reacts while the press is still on its way
  // up to the window, as in a browser.
  box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
}
const emptyTicket = () => fireEvent.click(screen.getByText(tx('till.empty_ticket')))

describe('an unknown code typed by hand', () => {
  beforeAll(async () => {
    (window as unknown as { print: () => void }).print = () => {}
    mountApp()
    await enterAs('owner')
  }, 180_000)

  it('opens the choice window for the owner, with "create the product" offered, and is never a quantity', async () => {
    await open('till')
    check('till')
    tap('Sucre pain 2 kg')
    typeCode('6119999000017')
    await settle()
    expect(dialogs()).toHaveLength(1)
    const d = topDialog()
    expect(d.textContent).toContain(tx('till.unknown_title'))
    expect(d.textContent).toContain('6119999000017')
    expect(d.textContent).not.toContain(tx('till.misc_title'))
    expect(within(d).getByRole('button', { name: tx('till.unknown_create') })).toBeTruthy()
    expect(within(d).getByRole('button', { name: new RegExp(tx('till.unknown_misc')) })).toBeTruthy()
    expect(searchBox().value).toBe('')
    expect(qtyOf(0).value).toBe('1')                                   // the selected line kept its quantity
    await closeDialogs()
    emptyTicket()
    await settle()
  })

  it('opens the same window for a cashier, without "create the product"', async () => {
    await enterAs('caissier')
    await open('till')
    typeCode('6119999000017')
    await settle()
    const d = topDialog()
    expect(d.textContent).toContain(tx('till.unknown_title'))
    expect(d.textContent).toContain(tx('till.unknown_sub_misc'))
    expect(within(d).queryByRole('button', { name: tx('till.unknown_create') })).toBeNull()
    await closeDialogs()
  })
})
