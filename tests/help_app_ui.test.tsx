// @vitest-environment jsdom
//
// The help videos in the real program, on the demo shop: the "Vidéo" button beside each screen's title and
// in the payment dialog, its panel with the steps and "La vidéo arrive bientôt" (the demo ships no video),
// the cashier's one-time hint at the till, and the switch in Réglages › Appareils that hides every button.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { loadPrefs } from '../src/lib/devices/prefs'
import { check, closeDialogs, enterAs, fireEvent, mountApp, open, openTab, payButton, screen, settle, tap, topDialog, tx, waitFor, watchPage, within } from './ui_helpers'

watchPage()

// The shop's site answers with the manifest shipped in public/videos/ (an empty list); nothing else is asked.
const shipped = readFileSync(join(process.cwd(), 'public', 'videos', 'videos.json'), 'utf8')
const realFetch = globalThis.fetch
const asked: string[] = []
beforeAll(() => {
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (/\/videos\//.test(url)) {
      asked.push(url)
      return Promise.resolve(new Response(url.endsWith('videos/videos.json') ? shipped : '', { status: url.endsWith('videos/videos.json') ? 200 : 404 }))
    }
    return realFetch(input as RequestInfo, init)
  })
  ;(window as unknown as { print: () => void }).print = () => {}
})
afterAll(() => { vi.unstubAllGlobals() })

const helpButtons = () => [...document.querySelectorAll<HTMLButtonElement>('[data-help]')]
const panel = () => document.querySelector<HTMLElement>('[data-help-panel]')

async function openPanel(id: string) {
  const b = document.querySelector<HTMLButtonElement>(`[data-help="${id}"]`)
  expect(b, `the button ${id}`).not.toBeNull()
  fireEvent.click(b!)
  await waitFor(() => expect(panel()?.querySelector('[data-help-steps]')).toBeTruthy())
  return panel()!
}

describe('the help videos in the demo shop', () => {
  beforeAll(async () => { mountApp(); await enterAs('caissier') }, 180_000)

  it('greets the cashier at the till once, beside the help button', async () => {
    await open('till')
    const hint = document.querySelector('[data-help-hint]')
    expect(hint?.textContent).toContain(tx('help.hint_guide'))
    expect(document.querySelector('[data-testid=till-head] [data-help="till"]')).not.toBeNull()
    expect(document.querySelector('[data-help="till"]')!.textContent).toBe(tx('help.guide'))
    check('till with the hint')
    fireEvent.click(screen.getByRole('button', { name: tx('help.hint_close') }))
    expect(document.querySelector('[data-help-hint]')).toBeNull()
  })

  it('opens the till’s panel: the written steps, no video promised', async () => {
    const p = await openPanel('till')
    expect(p.textContent).not.toMatch(/vidéo/i)
    expect(p.querySelectorAll('[data-help-steps] li')).toHaveLength(5)
    expect(p.querySelector('video, iframe')).toBeNull()
    fireEvent.click(within(p).getAllByRole('button', { name: tx('help.close') })[1])
    expect(panel()).toBeNull()
    expect(asked.some((u) => u.endsWith('videos/videos.json'))).toBe(true)
  })

  it('has its button in the payment dialog, and Escape closes the panel only', async () => {
    tap('Sucre pain 2 kg')
    await settle()
    fireEvent.click(payButton())
    await waitFor(() => expect(document.querySelector('[role=dialog] [data-help="till.pay"]')).not.toBeNull())
    const pay = topDialog()
    await openPanel('till.pay')
    expect(panel()!.textContent).toContain(tx('help.till.pay.s1'))
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    expect(panel()).toBeNull()
    expect(document.body.contains(pay)).toBe(true)                      // the payment is still open
    check('till › payment with its help button')
    await closeDialogs()
  })

  it('shows a button on the owner’s screens and hides them all with the switch in Réglages › Appareils', async () => {
    await enterAs('owner')
    for (const [screenId, helpId] of [['dashboard', 'dashboard'], ['stock', 'stock'], ['customers', 'customers'], ['purchases', 'purchases']] as const) {
      await open(screenId)
      expect(document.querySelector(`main h1 + [data-help="${helpId}"]`), `${screenId}: its button beside the title`).not.toBeNull()
    }
    expect(document.querySelector('[data-help-hint]')).toBeNull()        // the hint is the cashier's
    await open('settings')
    await openTab(tx('settings.tab_devices'))
    expect(document.querySelector('[data-help="settings.devices"]')).not.toBeNull()
    const sw = screen.getByRole('switch', { name: tx('help.pref_show') })
    expect(sw.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(sw)
    await waitFor(() => expect(helpButtons()).toHaveLength(0))
    expect(loadPrefs().helpVideos).toBe(false)
    await open('stock')
    expect(helpButtons()).toHaveLength(0)
    await open('settings')
    await openTab(tx('settings.tab_devices'))
    fireEvent.click(screen.getByRole('switch', { name: tx('help.pref_show') }))
    await waitFor(() => expect(helpButtons().length).toBeGreaterThan(0))
    check('settings › devices, buttons shown again')
  })
})
