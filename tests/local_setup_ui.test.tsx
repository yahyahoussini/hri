// @vitest-environment jsdom
// Setting a shop up in a few clicks, by clicking: the seller's invitation opens "Créer mon magasin" pre-filled
// (the owner types only a name and a PIN), the code of this computer goes to the seller by WhatsApp, and the
// licence code the seller sends back in the address is offered, shown and applied. An invitation opened on a
// computer that already has its shop only offers to keep the reference and the seller's contact.
import { beforeAll, describe, expect, it } from 'vitest'
import { api, fireEvent, mountApp, problems, render, screen, settle, setTestLang, topDialog, tx, waitFor, watchPage, within } from './ui_helpers'
import { addPeriod, signLicence, today, type Licence } from '../src/lib/licence'
import { DEMO_PRIVATE_JWK } from '../src/lib/licenceDemoKey'
import { I18nProvider } from '../src/lib/i18n'
import { runtime } from '../src/lib/local/runtime'
import { DEVICES_KEY, inviteText, readInvite } from '../src/lib/local/setup'
import { PinSignIn } from '../src/screens/SignIn'
import { ToastProvider } from '../src/ui/kit'

const shop = () => runtime.shop!
const invite = {
  ref: 'SOUSS7', lang: 'ar',
  shop: { name: 'Hri Souss', city: 'Inezgane', phone: '0528 33 44 55', ice: '002233445000011' },
  seller: { name: 'HRI Distribution', whatsapp: '0661 23 45 67', email: 'ventes@hri.example' },
  devices: { printer: { width: 58, link: 'serial' }, drawer: true, scanner: true },
}
const opened: string[] = []

function field(label: string): HTMLInputElement {
  const span = [...document.querySelectorAll('label > span')].find((s) => s.textContent === label)
  const input = span?.closest('label')?.querySelector('input')
  if (!input) throw new Error(`no field "${label}"`)
  return input
}
const type = (el: Element, value: string) => fireEvent.change(el, { target: { value } })
const licence = (over: Partial<Licence> = {}): Licence => ({
  v: 1, id: 'HRI-2026-0300', client: 'Hri Souss', kind: 'yearly', issued: today(), until: addPeriod(today(), 'yearly'),
  grace: 7, tills: 2, modules: ['credit', 'stock', 'reports'], device: shop().device, service_until: null, ...over,
})

watchPage()
beforeAll(async () => {
  ;(globalThis as { __HRI_CONFIG__?: unknown }).__HRI_CONFIG__ = { mode: 'local', storage: 'memory', trialDays: 14, demoKey: true }
  window.open = ((u: string) => { opened.push(u); return null }) as typeof window.open
  localStorage.removeItem(DEVICES_KEY)
  window.history.replaceState(null, '', `/#invite=${inviteText(invite)}`)
  setTestLang('ar')
  mountApp()
  await screen.findByText(tx('local.invite_prefilled'), {}, { timeout: 120_000 })
}, 180_000)

describe('first start from the seller’s invitation', () => {
  it('opens "Créer mon magasin" pre-filled, in the shop’s language, and takes the link out of the address', () => {
    expect(window.location.hash).toBe('')
    expect(field(tx('onboard.shop_name')).value).toBe('Hri Souss')
    expect(field(tx('common.city')).value).toBe('Inezgane')
    expect(field(tx('common.phone')).value).toBe('0528 33 44 55')
    expect(field(tx('local.ice')).value).toBe('002233445000011')
    expect(field(tx('onboard.your_name')).value).toBe('')
    expect(JSON.parse(localStorage.getItem(DEVICES_KEY) ?? 'null')).toEqual(invite.devices)
  })

  it('needs only the owner’s name and PIN, keeps the reference and the seller with the shop', async () => {
    type(field(tx('onboard.your_name')), 'Brahim Ait Lahcen')
    type(field(tx('local.pin')), '2468')
    type(field(tx('local.pin_again')), '2468')
    fireEvent.click(screen.getByRole('button', { name: tx('local.create_go') }))
    await screen.findByText(tx('local.ready_title', { shop: 'Hri Souss' }), {}, { timeout: 60_000 })
    const o = (await shop().db.query<{ ice: string; default_lang: string; phone: string }>('select ice, default_lang, phone from hri.organizations')).rows[0]
    expect(o).toEqual({ ice: '002233445000011', default_lang: 'ar', phone: '0528 33 44 55' })
    expect(shop().setup.client_ref).toBe('SOUSS7')
    expect(shop().seller?.whatsapp).toBe('0661 23 45 67')
  })

  it('sends this computer’s code to the seller by WhatsApp, in the shop’s language, naming the shop', async () => {
    expect(document.body.textContent).toContain(shop().device)
    expect(screen.getByText(tx('local.req_by_whatsapp', { name: 'HRI Distribution' }))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: tx('local.req_send') }))
    await waitFor(() => expect(opened.length).toBe(1))
    const url = new URL(opened[0])
    expect(url.origin + url.pathname).toBe('https://wa.me/212661234567')
    const text = url.searchParams.get('text')!
    expect(text).toContain(tx('local.req_message', { shop: 'Hri Souss' }))
    expect(text.split('\n')).toContain(`HRI-REQ:SOUSS7:${shop().device}`)
    fireEvent.click(screen.getByRole('button', { name: tx('local.ready_enter') }))
    await waitFor(() => expect(document.querySelector('aside nav')).not.toBeNull(), { timeout: 30_000 })
    await settle()
  })
})

describe('the licence code sent back in the address', () => {
  it('a bad code says why in plain words and changes nothing', async () => {
    window.location.hash = '#code=HRI1.abimé'
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    const d = await waitFor(() => { const x = topDialog(); if (!x) throw new Error('no dialog'); return x }, { timeout: 30_000 })
    expect(d.textContent).toContain(tx('local.code_offer_title'))
    await within(d).findByText(tx('local.code_format'))
    expect(window.location.hash).toBe('')
    fireEvent.click(within(d).getByRole('button', { name: tx('local.close') }))
    await settle()
    expect((await api('my_context')).memberships[0].licence.state).toBe('trial')
  })

  it('a code for another computer is refused, saying so', async () => {
    window.location.hash = `#code=${await signLicence(licence({ device: 'ZZZZ-ZZZZ' }), DEMO_PRIVATE_JWK)}`
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    const d = await waitFor(() => { const x = topDialog(); if (!x) throw new Error('no dialog'); return x }, { timeout: 30_000 })
    await within(d).findByText(tx('local.code_device'))
    fireEvent.click(within(d).getByRole('button', { name: tx('local.close') }))
    await settle()
  })

  it('a good one shows what it carries and is activated with one click', async () => {
    window.location.hash = `#code=${await signLicence(licence(), DEMO_PRIVATE_JWK)}`
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    const d = await waitFor(() => { const x = topDialog(); if (!x) throw new Error('no dialog'); return x }, { timeout: 30_000 })
    await within(d).findByText(tx('local.kind_yearly'))
    expect(d.textContent).toContain(tx('module.credit'))
    expect(window.location.hash).toBe('')
    fireEvent.click(within(d).getByRole('button', { name: tx('local.code_apply') }))
    await waitFor(async () => expect((await api('my_context')).memberships[0].licence.state).toBe('ok'), { timeout: 30_000 })
    await waitFor(() => expect(document.querySelector('[role=dialog]')).toBeNull())
    expect(problems).toEqual([])
  })
})

describe('an invitation opened where the shop already exists', () => {
  it('changes nothing, but offers to keep the reference and the seller’s contact the shop does not have', async () => {
    await shop().db.query(`select hri_local.forget('client_ref'), hri_local.forget('seller')`)
    await shop().refresh()
    const inv = readInvite(inviteText({ ref: 'SOUSS8', shop: { name: 'Autre magasin' }, seller: { name: 'HRI Sud', phone: '0662 00 00 00' } }))!
    const host = document.createElement('div')
    document.body.appendChild(host)
    let done = false
    render(<I18nProvider><ToastProvider><PinSignIn shop={shop()} onSignedIn={async () => {}} invite={inv} onInviteDone={() => { done = true }} /></ToastProvider></I18nProvider>, { container: host })
    await within(host).findByText(tx('local.invite_existing'))
    fireEvent.click(within(host).getByRole('button', { name: tx('local.invite_keep') }))
    await waitFor(() => expect(done).toBe(true), { timeout: 30_000 })
    expect(shop().setup.client_ref).toBe('SOUSS8')
    expect(shop().setup.seller?.name).toBe('HRI Sud')
    expect((await shop().db.query<{ name: string }>('select name from hri.organizations')).rows[0].name).toBe('Hri Souss')
  })
})
