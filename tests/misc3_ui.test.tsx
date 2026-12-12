// @vitest-environment jsdom
//
// Round 3 fixes (misc3) on the screens of the demonstration shop.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Lang } from '../src/lib/types'
import { check, enterAs, fireEvent, mountApp, open, openTab, screen, setTestLang, settle, tx, waitFor, watchPage, within } from './ui_helpers'

watchPage()

beforeAll(async () => {
  mountApp()
  await enterAs('owner')
}, 180_000)

const LABEL: Record<Lang, string> = { fr: 'FR', ar: 'ع', en: 'EN' }
async function lang(l: Lang) {
  fireEvent.click(within(document.querySelector('aside') as HTMLElement).getByRole('button', { name: LABEL[l] }))
  setTestLang(l)
  await settle()
}
afterAll(async () => { await lang('fr') })

const showJournal = async () => {
  await open('dashboard')
  await open('team')
  await openTab(tx('team.tab_journal'))
  await waitFor(() => expect(document.querySelector('tbody tr')).toBeTruthy(), { timeout: 30_000 })
}

describe('1–2. the journal of sensitive actions', () => {
  for (const l of ['fr', 'ar', 'en'] as Lang[]) {
    it(`shows customer payments and reason codes in words (${l})`, async () => {
      await lang(l)
      await showJournal()
      check(`team › journal (${l})`)
      const body = document.querySelector('tbody')!.textContent ?? ''
      expect(body).toContain(tx('audit.customer.payment'))
      expect(body).toContain('Supérette Anfa')
      // Codes from fixed lists are shown in words, never raw (English words may hold the same word, as “rebate”).
      expect(body).toContain(tx('reason.breakage'))
      expect(body).toContain(tx('reason.expiry'))
      expect(body).toContain(tx('purchases.credit_reason_rebate'))
      if (l !== 'en') for (const raw of ['breakage', 'expiry', 'rebate']) expect(body.split(/[\s·]+/)).not.toContain(raw)
      // 4. Amounts keep a no-break space between the figure and the unit, in Arabic too.
      expect(body).toMatch(l === 'ar' ? /\d\u00A0درهم/ : /\d\u00A0DH/)
      expect(body).not.toMatch(/\dدرهم/)
      // Free text stays as typed.
      expect(body).toContain('Carton tombé de l’étagère')
    })
  }
})

describe('5. leaving, in the demonstration', () => {
  it('the phone’s top bar and the side bar say the same words', async () => {
    const top = document.querySelector('header button[aria-label]:last-of-type') as HTMLButtonElement
    expect(top.getAttribute('aria-label')).toBe(tx('nav.switch_role'))
    expect(within(document.querySelector('aside') as HTMLElement).getByRole('button', { name: tx('nav.switch_role') })).toBeTruthy()
    expect(screen.queryByRole('button', { name: tx('nav.sign_out') })).toBeNull()
  })
})

describe('6. Réglages › Appareils with nothing plugged in', () => {
  it('says tickets go through the Windows print window and that no device is plugged in directly', async () => {
    await open('settings')
    await openTab(tx('settings.tab_devices'))
    const box = await screen.findByTestId('devices-summary')
    check('settings › devices summary')
    expect(box.textContent).toContain(tx('devx.direct_none'))
    expect(box.textContent).toContain(tx('devx.sum_system_print'))
    expect(box.textContent).not.toContain(tx('devx.ready_count', { n: 0 }))
  })
})

describe('7. Réglages: the row of tabs', () => {
  it('sits on its own row, inside a box that may not grow past the page, and scrolls itself', async () => {
    await open('settings')
    for (const tab of ['settings.tab_licence', 'settings.tab_backup', 'settings.tab_reports']) {
      await openTab(tx(tab))
      const row = document.querySelector('[data-settings-tabs]') as HTMLElement
      expect(row).toBeTruthy()
      expect(row.closest('h1')).toBeNull()
      expect(row.className).toContain('max-w-full')
      const list = row.querySelector('[role=tablist]') as HTMLElement
      for (const c of ['max-w-full', 'overflow-x-auto']) expect(list.className).toContain(c)
      expect(list.querySelector('[aria-selected=true]')!.textContent).toBe(tx(tab))
    }
  })
})
