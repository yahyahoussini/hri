// @vitest-environment jsdom
// A new computer: the welcome screen opens the demonstration in memory, and comes back to it.
import { beforeAll, describe, expect, it } from 'vitest'
import { fireEvent, mountApp, problems, screen, tx, waitFor, watchPage, within } from './ui_helpers'
import { runtime } from '../src/lib/local/runtime'

watchPage()
beforeAll(async () => {
  ;(globalThis as { __HRI_CONFIG__?: unknown }).__HRI_CONFIG__ = { mode: 'local', storage: 'memory' }
  mountApp()
  await screen.findByText(tx('local.welcome_title'), {}, { timeout: 120_000 })
}, 180_000)

describe('welcome screen', () => {
  it('opens the demonstration and comes back to the welcome screen', async () => {
    fireEvent.click(screen.getAllByRole('button', { name: tx('local.welcome_demo') })[0])
    const owner = await screen.findByRole('button', { name: tx('signin.enter_as', { role: tx('role.owner') }) }, { timeout: 120_000 })
    fireEvent.click(owner)
    await waitFor(() => expect(document.querySelector('aside nav')).not.toBeNull(), { timeout: 30_000 })
    fireEvent.click(within(document.querySelector('aside') as HTMLElement).getByText(tx('nav.switch_role')))
    fireEvent.click(await screen.findByRole('button', { name: tx('local.demo_back') }))
    await screen.findByText(tx('local.welcome_title'))
    expect(runtime.shop?.org).toBeNull()
    expect(runtime.demo).toBeNull()
    expect(problems).toEqual([])
  })
})
