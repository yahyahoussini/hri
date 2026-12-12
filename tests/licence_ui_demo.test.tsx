// @vitest-environment jsdom
// The licence tab in the demonstration: it shows the demo shop's state and accepts codes made with the demo key.
import { beforeAll, describe, expect, it } from 'vitest'
import { check, enterAs, fireEvent, mountApp, navLabels, open, openTab, screen, settle, tx, watchPage, within } from './ui_helpers'
import { addPeriod, signLicence, today, type Licence } from '../src/lib/licence'
import { DEMO_PRIVATE_JWK } from '../src/lib/licenceDemoKey'

watchPage()
beforeAll(async () => { mountApp(); await enterAs('owner') }, 180_000)

describe('licence tab in the demo', () => {
  it('shows the demo shop’s licence and applies a demo-key code at once', async () => {
    await open('settings')
    await openTab(tx('settings.tab_licence'))
    check('demo licence tab')
    expect(screen.getByText(tx('local.demo_key'))).toBeTruthy()
    expect(navLabels()).toContain(tx('nav.purchases'))
    const code: Licence = {
      v: 1, id: 'HRI-DEMO-0001', client: 'Démo', kind: 'yearly', issued: today(), until: addPeriod(today(), 'yearly'),
      grace: 7, tills: 2, modules: ['credit', 'stock', 'reports'], device: null, service_until: null,
    }
    fireEvent.change(screen.getByRole('textbox', { name: tx('local.code_title') }), { target: { value: await signLicence(code, DEMO_PRIVATE_JWK) } })
    fireEvent.click(within(document.querySelector('main') as HTMLElement).getByRole('button', { name: tx('local.code_apply') }))
    await screen.findByText('HRI-DEMO-0001', {}, { timeout: 30_000 })
    await settle()
    expect(screen.getByText(tx('local.state_ok'))).toBeTruthy()
    expect(navLabels()).not.toContain(tx('nav.purchases'))
    check('demo licence applied')
  })
})
