// @vitest-environment jsdom
// What a tired shopkeeper trips on, by clicking: a locked person hears why the moment they pick their name;
// the owner who forgot their PIN can send this computer's code to the seller from the same screen, and can
// paste the seller's whole message (greeting, code cut over two lines, thanks): only the code is taken.
// The shop's name typed to confirm a restore does not care about accents, apostrophes or spaces.
import { beforeAll, describe, expect, it } from 'vitest'
import { fireEvent, mountApp, problems, screen, settle, tx, waitFor, watchPage, within } from './ui_helpers'
import { addPeriod, signLicence, today, type Licence } from '../src/lib/licence'
import { DEMO_PRIVATE_JWK } from '../src/lib/licenceDemoKey'
import { runtime } from '../src/lib/local/runtime'
import { pickCode } from '../src/lib/local/setup'
import { sameName } from '../src/screens/settings/Backup'

const shop = () => runtime.shop!
const NAME = 'L’Épicerie  Zitoun'
const licence = (over: Partial<Licence> = {}): Licence => ({
  v: 1, id: 'HRI-2026-0300', client: NAME, kind: 'yearly', issued: today(), until: addPeriod(today(), 'yearly'),
  grace: 7, tills: 1, modules: ['credit', 'stock', 'reports', 'backup'], device: null, service_until: null, ...over,
})

describe('the code inside a pasted message', () => {
  it('takes the code alone, whole or cut over lines, and leaves other text as it was', async () => {
    const code = await signLicence(licence(), DEMO_PRIVATE_JWK)
    expect(pickCode(code)).toBe(code)
    expect(pickCode(`Bonjour,\nvoici votre code : ${code}.\nMerci et bonne journée`)).toBe(code)
    expect(pickCode(`Bonjour,\n${code.slice(0, 70)}\n${code.slice(70, 140)}\n${code.slice(140)}\nActivation réussie bientôt`)).toBe(code)
    expect(pickCode('pas de code ici')).toBe('pas de code ici')
  })

  it('compares a typed shop name without accents, curly apostrophes, doubled spaces or capitals', () => {
    expect(sameName("l'epicerie zitoun ")).toBe(sameName(NAME))
    expect(sameName('Épicerie Atlas')).not.toBe(sameName('Epicerie Atlass'))
  })
})

watchPage()
beforeAll(async () => {
  ;(globalThis as { __HRI_CONFIG__?: unknown }).__HRI_CONFIG__ = {
    mode: 'local', storage: 'memory', trialDays: 14, demoKey: true,
    seller: { name: 'HRI Distribution', phone: '0522 00 00 00', whatsapp: '0661 23 45 67' },
  }
  mountApp()
  await screen.findByText(tx('local.welcome_title'), {}, { timeout: 120_000 })
  const { user_id } = await shop().createShop({ name: NAME, city: 'Safi', phone: '', owner: 'Nadia Chraibi', pin: '1357' })
  shop().setUser(null)
  for (let i = 0; i < 10; i++) {
    const r = await shop().signIn(user_id, '0000')
    if (!r.ok && r.reason === 'locked') break
  }
  await shop().refresh()
  await screen.findByText(tx('local.who_title'), {}, { timeout: 30_000 })
}, 240_000)

describe('a locked owner at the sign-in', () => {
  it('says the lock at once on picking the name, and the forgotten-PIN screen sends the code to the seller', async () => {
    fireEvent.click(await screen.findByRole('button', { name: /Nadia Chraibi/ }, { timeout: 30_000 }))
    const locked = tx('local.pin_locked', { time: '§' }).split('§')[0]
    expect(await screen.findByText((t) => t.startsWith(locked))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: tx('local.forgot') }))
    await screen.findByText(tx('local.forgot_title'))
    expect(screen.getByRole('button', { name: new RegExp(tx('local.req_send')) })).toBeTruthy()
  })

  it('takes the seller’s whole pasted message and lets the owner in with the new PIN', async () => {
    const code = await signLicence(licence({ id: 'HRI-2026-0301', device: shop().device }), DEMO_PRIVATE_JWK)
    const box = screen.getByRole('textbox', { name: tx('local.code_title') })
    fireEvent.change(box, { target: { value: `Bonjour Nadia,\nvoici votre code :\n${code.slice(0, 90)}\n${code.slice(90)}\nMerci, HRI Distribution` } })
    const pinField = (label: string) => [...document.querySelectorAll('label > span')].find((s) => s.textContent === label)!.closest('label')!.querySelector('input')!
    fireEvent.change(pinField(tx('local.forgot_new_pin')), { target: { value: '8642' } })
    fireEvent.change(pinField(tx('local.pin_again')), { target: { value: '8642' } })
    fireEvent.click(within(document.body).getByRole('button', { name: tx('local.forgot_go') }))
    await waitFor(() => expect(document.querySelector('aside nav')).not.toBeNull(), { timeout: 30_000 })
    await settle()
    expect(shop().summary!.licence!.code).toBe(code)
    expect(problems).toEqual([])
  }, 120_000)
})
