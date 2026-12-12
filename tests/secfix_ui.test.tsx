// @vitest-environment jsdom
//
// The window that asks a manager's PIN says, in words, what the PIN is for: the act, its till or
// ticket, the sum and who asks. The approval it gets is good for that step only.
import { beforeAll, describe, expect, it } from 'vitest'
import { dialogs, enterAs, fireEvent, mountApp, open, problems, screen, settle, sleep, topDialog, tx, typeInto, typePin, waitFor, watchPage, within } from './ui_helpers'

watchPage()

describe('the approval window', () => {
  beforeAll(async () => {
    mountApp()
    await enterAs('caissier')
  }, 180_000)

  it('tells the manager what they approve, and the approval goes through for that step', async () => {
    await open('till')
    fireEvent.click(screen.getByRole('button', { name: tx('till.cash_move') }))
    const move = topDialog()
    const [amount, reason] = within(move).getAllByRole('textbox')
    typeInto(amount, '50')
    typeInto(reason, 'Achat de sacs')
    fireEvent.click(within(move).getByRole('button', { name: tx('common.save') }))
    await screen.findByText(tx('approval.title'), undefined, { timeout: 30_000 })
    const ask = topDialog()
    const step = within(ask).getByTestId('approval-step').textContent ?? ''
    expect(step).toContain(tx('till.cash_out'))                       // the act
    expect(step).toContain('50,00')                                   // the sum
    expect(step).toContain(tx('common.amount'))
    expect(step).toContain(tx('ticket.cashier'))                      // who asks
    await within(ask).findByText('Salma Bennani')
    fireEvent.click(within(ask).getByText('Salma Bennani'))
    await typePin('2222')
    await waitFor(() => expect(dialogs().length).toBe(0), { timeout: 30_000 })
    await settle()
    await sleep(30)
    expect(problems).toEqual([])
  }, 120_000)
})
