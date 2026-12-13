// @vitest-environment jsdom
// The program installed on the shop's own computer, used by clicking, with its database in memory:
// first start to first sale, PIN sign-in, adding a person, licence codes, the licence bar,
// backup then restore.
import { beforeAll, describe, expect, it } from 'vitest'
import {
  api, check, fireEvent, mountApp, navLabels, open, openTab, payButton, problems, screen, settle, tap, topDialog, tx, waitFor, watchPage, within, latestSale,
} from './ui_helpers'
import { addPeriod, generateKeyPair, signLicence, signStatusList, today, type Licence } from '../src/lib/licence'
import { DEMO_PRIVATE_JWK } from '../src/lib/licenceDemoKey'
import { runtime } from '../src/lib/local/runtime'

const DAY = 86_400_000
const day = (offset: number) => today(new Date(Date.now() + offset * DAY))
const SHOP = 'Épicerie Atlas'
const shop = () => runtime.shop!

const licence = (over: Partial<Licence> = {}): Licence => ({
  v: 1, id: 'HRI-2026-0100', client: SHOP, kind: 'yearly', issued: day(0), until: addPeriod(day(0), 'yearly'),
  grace: 7, tills: 1, modules: ['credit', 'stock', 'reports', 'backup'], device: null, service_until: null, ...over,
})

/** The input inside the form field whose label starts with this text. */
function field(label: string, root: HTMLElement = document.body): HTMLInputElement {
  const span = [...root.querySelectorAll('label > span')].find((s) => s.textContent === label)
  const input = span?.closest('label')?.querySelector('input')
  if (!input) throw new Error(`no field "${label}"`)
  return input
}
const type = (el: Element, value: string) => fireEvent.change(el, { target: { value } })
const button = (name: string, root: HTMLElement = document.body) => within(root).getByRole('button', { name })
const pressPin = (pin: string) => { for (const k of pin) fireEvent.click(screen.getByRole('button', { name: k })) }

async function signInAs(name: string, pin: string) {
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(name) }, { timeout: 30_000 }))
  pressPin(pin)
  fireEvent.click(button(tx('local.pin_enter')))
  await waitFor(() => expect(document.querySelector('aside nav')).not.toBeNull(), { timeout: 30_000 })
  await settle()
}
async function switchPerson() {
  fireEvent.click(within(document.querySelector('aside') as HTMLElement).getByText(tx('local.switch_person')))
  await screen.findByText(tx('local.who_title'), {}, { timeout: 30_000 })
}

watchPage()
beforeAll(async () => {
  ;(globalThis as { __HRI_CONFIG__?: unknown }).__HRI_CONFIG__ = { mode: 'local', storage: 'memory', trialDays: 14, demoKey: true, seller: { name: 'HRI Distribution', phone: '0522 00 00 00' } }
  mountApp()
  await screen.findByText(tx('local.welcome_title'), {}, { timeout: 120_000 })
}, 180_000)

describe('first start on a new computer', () => {
  it('welcomes in three languages and creates the shop with its owner and a trial', async () => {
    expect(document.body.textContent).toContain('مرحبا بكم')
    expect(screen.getByRole('button', { name: tx('local.welcome_demo') })).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: tx('local.welcome_create') })[0])
    await screen.findByText(tx('local.create_sub', { n: 14 }))
    type(field(tx('onboard.shop_name')), SHOP)
    type(field(tx('common.city')), 'Agadir')
    type(field(tx('onboard.your_name')), 'Youssef Alaoui')
    type(field(tx('local.pin')), '1234')
    type(field(tx('local.pin_again')), '1243')
    expect(screen.getByText(tx('local.pin_mismatch'))).toBeTruthy()
    expect((button(tx('local.create_go')) as HTMLButtonElement).disabled).toBe(true)
    type(field(tx('local.pin_again')), '1234')
    fireEvent.click(button(tx('local.create_go')))
    // The shop is ready: this computer's code can go to the seller at once, or later from the licence tab.
    await screen.findByText(tx('local.ready_title', { shop: SHOP }), {}, { timeout: 60_000 })
    expect(button(tx('local.req_send'))).toBeTruthy()
    fireEvent.click(button(tx('local.ready_enter')))
    await waitFor(() => expect(document.querySelector('aside nav')).not.toBeNull(), { timeout: 60_000 })
    await settle()
    check('owner after the first start')
    const ctx = await api('my_context')
    expect(ctx.memberships[0].org_name).toBe(SHOP)
    expect(ctx.memberships[0].licence.state).toBe('trial')
    expect(document.body.textContent).toContain(tx('local.switch_person'))
  })

  it('makes the first sale by clicking', async () => {
    await api('upsert_product', { p_org: shop().org, p_product: { name: 'Thé vert 200 g', price_detail: 12, track_stock: false } })
    await open('till')
    fireEvent.click(await screen.findByRole('button', { name: tx('till.open') }))
    await screen.findByText('Thé vert 200 g', { exact: false }, { timeout: 30_000 })
    await settle()
    tap('Thé vert 200 g')
    tap('Thé vert 200 g')
    fireEvent.click(payButton())
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('pay.confirm') }))
    await screen.findByRole('button', { name: tx('till.next_customer') }, { timeout: 30_000 })
    expect(Number((await latestSale()).total)).toBe(24)
    fireEvent.click(screen.getByRole('button', { name: tx('till.next_customer') }))
    await settle()
    expect(problems).toEqual([])
  })
})

describe('people and PINs', () => {
  it('adds a caissier by name, role and PIN, with no e-mail', async () => {
    await open('team')
    fireEvent.click(button(tx('local.add_person')))
    const d = topDialog()
    type(field(tx('local.person_name'), d), 'Karima Idrissi')
    type(field(tx('local.pin'), d), '2468')
    type(field(tx('local.pin_again'), d), '2468')
    fireEvent.click(button(tx('local.add_person_go'), d))
    await screen.findByText('Karima Idrissi', {}, { timeout: 30_000 })
    await settle()
    check('team with a new person')
    expect(screen.getByText(tx('local.idle_title'))).toBeTruthy()
  })

  it('switches person in one tap, refuses a wrong PIN and lets the right one in', async () => {
    await switchPerson()
    fireEvent.click(await screen.findByRole('button', { name: /Karima Idrissi/ }))
    pressPin('1111')
    fireEvent.click(button(tx('local.pin_enter')))
    await screen.findByText(tx('local.pin_wrong', { n: 4 }))
    pressPin('2468')
    fireEvent.click(button(tx('local.pin_enter')))
    await waitFor(() => expect(document.querySelector('aside nav')).not.toBeNull(), { timeout: 30_000 })
    await settle()
    expect(navLabels()).toContain(tx('nav.till'))
    expect(navLabels()).not.toContain(tx('nav.settings'))
    check('caissier')
    await switchPerson()
    await signInAs('Youssef Alaoui', '1234')
  })
})

describe('licence codes', () => {
  it('shows the trial, this computer’s code, the seller and the demonstration key warning', async () => {
    await open('settings')
    await openTab(tx('settings.tab_licence'))
    expect(screen.getAllByText(tx('local.state_trial')).length).toBeGreaterThan(0)
    // a trial of 14 days, started today, has 14 days left (not 13), counted without "(s)"
    const left = tx('local.lic_trial_left', { n: 14, date: '§' }).split('§')[0]
    expect(document.querySelector('main')!.textContent).toContain(left)
    expect(document.querySelector('main')!.textContent).not.toContain('(s)')
    expect(document.querySelector('main')!.textContent).not.toContain('hri-config')
    expect(screen.getByText(shop().device)).toBeTruthy()
    expect(screen.getByText('HRI Distribution')).toBeTruthy()
    expect(screen.getByText(tx('local.demo_key'))).toBeTruthy()
    check('licence tab')
  })

  it('refuses a malformed, a forged and another computer’s code with a clear sentence', async () => {
    const box = screen.getByRole('textbox', { name: tx('local.code_title') })
    const tryCode = async (code: string, problem: string) => {
      type(box, code)
      fireEvent.click(button(tx('local.code_apply')))
      await screen.findByText(tx(`local.code_${problem}`), {}, { timeout: 30_000 })
    }
    await tryCode('HRI1.pas-un-code', 'format')
    const other = await generateKeyPair()
    await tryCode(await signLicence(licence(), other.privateJwk), 'signature')
    await tryCode(await signLicence(licence({ device: 'ZZZZ-ZZZZ' }), DEMO_PRIVATE_JWK), 'device')
    expect((await api('my_context')).memberships[0].licence.state).toBe('trial')
  })

  it('applies a good code at once: the parts change the menu, and a near end shows the bar', async () => {
    expect(navLabels()).toContain(tx('nav.purchases'))
    const box = screen.getByRole('textbox', { name: tx('local.code_title') })
    type(box, await signLicence(licence({ until: day(5), device: shop().device }), DEMO_PRIVATE_JWK))
    fireEvent.click(button(tx('local.code_apply')))
    await screen.findByText(tx('local.state_ok'), {}, { timeout: 30_000 })
    await settle()
    expect(navLabels()).not.toContain(tx('nav.purchases'))
    expect(navLabels()).not.toContain(tx('nav.staff'))
    expect(navLabels()).toContain(tx('nav.customers'))
    expect([...document.querySelectorAll('[role=status]')].some((b) => b.textContent?.startsWith(tx('local.bar_paid', { n: 5, date: '' }).split('(')[0].trim()))).toBe(true)
    expect(screen.getByRole('button', { name: tx('local.bar_open_licence') })).toBeTruthy()
    check('licence applied')
  })

  it('shows the days of grace, and the way to the licence tab from the bar', async () => {
    const box = screen.getByRole('textbox', { name: tx('local.code_title') })
    type(box, await signLicence(licence({ kind: 'monthly', until: day(-3) }), DEMO_PRIVATE_JWK))
    fireEvent.click(button(tx('local.code_apply')))
    await screen.findByText(tx('local.state_grace'), {}, { timeout: 30_000 })
    await settle()
    expect([...document.querySelectorAll('[role=status]')].some((b) => b.textContent?.startsWith(tx('local.bar_grace', { n: 4 }).split(':')[0]))).toBe(true)
    await open('dashboard')
    fireEvent.click(screen.getByRole('button', { name: tx('local.bar_open_licence') }))
    await settle()
    expect(screen.getByRole('textbox', { name: tx('local.code_title') })).toBeTruthy()
  })
})

describe('backups', () => {
  it('backs up, then a restore brings back the same counts', async () => {
    await openTab(tx('settings.tab_backup'))
    check('backup tab')
    let saved = ''
    ;(window as any).showSaveFilePicker = async () => ({ createWritable: async () => ({ write: async (d: string) => { saved = d }, close: async () => {} }) })
    fireEvent.click(button(tx('local.backup_now')))
    await screen.findByText(tx('local.backup_saved'), {}, { timeout: 60_000 })
    const label = JSON.parse(saved)
    expect(label.shop.name).toBe(SHOP)
    expect(label.counts.sales).toBe(1)
    expect(shop().summary!.last_backup?.kind).toBe('manual')

    await api('upsert_customer', { p_org: shop().org, p_customer: { name: 'Hamid Berrada' } })
    await shop().refresh()
    expect(shop().summary!.counts.customers).toBe(label.counts.customers + 1)

    const input = document.querySelector<HTMLInputElement>('main input[type=file]')!
    fireEvent.change(input, { target: { files: [new File([saved], 'atlas.hribak')] } })
    const d = await waitFor(() => { const x = topDialog(); if (!x?.textContent?.includes(SHOP)) throw new Error('label not shown yet'); return x })
    expect(d.textContent).toContain(tx('local.count_sales', { n: 1 }))
    const go = button(tx('local.restore_go'), d) as HTMLButtonElement
    expect(go.disabled).toBe(true)
    type(field(tx('local.restore_confirm', { name: SHOP }), d), SHOP.toUpperCase())
    fireEvent.click(go)
    await screen.findByText(tx('local.who_title'), {}, { timeout: 120_000 })
    expect(shop().summary!.counts).toEqual(label.counts)
    await signInAs('Youssef Alaoui', '1234')
    expect((await api('my_context')).memberships[0].licence.state).toBe('grace')
    expect(problems).toEqual([])
  }, 240_000)

  it('says where the products’ pictures are kept, and a restore brings them back with the data', async () => {
    const [tea] = await api('list_products', { p_org: shop().org, p_search: null, p_include_inactive: false })
    const bytes = new Uint8Array(new ArrayBuffer(2000))
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    await shop().pictures.put(tea.id, { type: 'image/png', w: 320, h: 320, at: new Date().toISOString(), bytes })
    await open('settings')
    await openTab(tx('settings.tab_backup'))
    const line = await screen.findByTestId('backup-pictures')
    expect(line.textContent).toContain(tx('pic.backup_line', { n: 1, size: tx('pic.kb', { v: '2' }) }))
    expect(line.textContent).toContain(tx('pic.backup_where'))
    check('backup tab with pictures')

    let saved = ''
    ;(window as any).showSaveFilePicker = async () => ({ createWritable: async () => ({ write: async (d: string) => { saved = d }, close: async () => {} }) })
    fireEvent.click(button(tx('local.backup_now')))
    await waitFor(() => expect(saved).not.toBe(''), { timeout: 60_000 })   // the first backup's message may still be on the screen
    const file = JSON.parse(saved)
    expect(file.counts.pictures).toBe(1)
    expect(typeof file.pictures).toBe('string')

    await shop().pictures.remove(tea.id)                              // lost since the backup
    await waitFor(() => expect(screen.queryByTestId('backup-pictures')).toBeNull())
    const input = document.querySelector<HTMLInputElement>('main input[type=file]')!
    fireEvent.change(input, { target: { files: [new File([saved], 'atlas.hribak')] } })
    const d = await waitFor(() => { const x = topDialog(); if (!x?.textContent?.includes(SHOP)) throw new Error('label not shown yet'); return x })
    expect(d.textContent).toContain(tx('local.count_pictures', { n: 1 }))
    type(field(tx('local.restore_confirm', { name: SHOP }), d), SHOP)
    fireEvent.click(button(tx('local.restore_go'), d))
    await screen.findByText(tx('local.who_title'), {}, { timeout: 120_000 })
    // The sign-in screen shows as soon as the data is back; the pictures follow within the same restore.
    await waitFor(() => expect(shop().restoredPictures).toEqual({ state: 'back', n: 1 }), { timeout: 30_000 })
    expect(shop().pictures.has(tea.id)).toBe(true)
    await screen.findByText(tx('pic.restore_back', { n: 1 }), {}, { timeout: 30_000 })
    await signInAs('Youssef Alaoui', '1234')
    expect(problems).toEqual([])
  }, 240_000)
})

describe('the frame follows the clock and the seller’s list', () => {
  const statusBars = () => [...document.querySelectorAll('[role=status]')].map((b) => b.textContent ?? '')

  it('shows one plain screen while the computer’s date is behind, and goes on where it was once it is right', async () => {
    const real = shop().now
    // Small steps back (a winter-time change, a clock a few hours off) never block.
    shop().now = () => Date.now() - 23 * 3_600_000
    expect(await shop().checkClock()).toBe(true)
    await settle()
    expect(screen.queryByText(tx('local.clock_title'))).toBeNull()

    // An old computer whose battery died starts years back.
    shop().now = () => Date.parse('2019-01-01T08:00:00Z')
    await shop().checkClock()
    await screen.findByText(tx('local.clock_title'))
    expect(screen.getByText(tx('local.clock_fix'))).toBeTruthy()
    expect(document.body.textContent).toContain('2019')
    expect(document.body.textContent).toContain(String(new Date().getFullYear()))
    expect(document.querySelector('aside nav')).toBeNull()
    await expect(api('upsert_customer', { p_org: shop().org, p_customer: { name: 'Said Tazi' } })).rejects.toMatchObject({ code: 'clock_back' })
    fireEvent.click(button(tx('local.clock_retry')))
    await screen.findByText(tx('local.clock_still'))

    shop().now = real
    fireEvent.click(button(tx('local.clock_retry')))
    await waitFor(() => expect(document.querySelector('aside nav')).not.toBeNull(), { timeout: 30_000 })
    await settle()
    expect(statusBars().some((b) => b.startsWith(tx('local.hold_clock')))).toBe(false)
    await api('upsert_customer', { p_org: shop().org, p_customer: { name: 'Said Tazi' } })
    expect(problems).toEqual([])
  })

  it('suspends the licence named in the seller’s list, and brings it back with a newer list', async () => {
    const list = (serial: number, ids: string[]) => signStatusList({ serial, issued: new Date().toISOString(), stopped: ids.map((id) => ({ id, reason: 'Facture impayée' })) }, DEMO_PRIVATE_JWK)
    const answer = (text: string) => (async () => new Response(text, { status: 200 })) as unknown as typeof fetch
    expect(await shop().checkStopList(answer(await list(5, ['HRI-2026-0100'])))).toBe('checked')
    await waitFor(() => expect(statusBars()).toContain(tx('local.bar_suspended') + tx('local.bar_open_licence')), { timeout: 30_000 })
    expect(await shop().checkStopList(answer(await list(4, [])))).toBe('stale')
    expect((await api('my_context')).memberships[0].licence.state).toBe('suspended')
    expect(await shop().checkStopList(answer(await list(6, [])))).toBe('checked')
    await waitFor(() => expect(statusBars().some((b) => b.startsWith(tx('local.bar_suspended')))).toBe(false), { timeout: 30_000 })
    expect(problems).toEqual([])
  })
})

describe('a forgotten PIN', () => {
  it('sends a caissier to the owner, and lets the owner back in only with a new code from the seller', async () => {
    await switchPerson()
    fireEvent.click(await screen.findByRole('button', { name: /Karima Idrissi/ }))
    fireEvent.click(button(tx('local.forgot')))
    expect(screen.getByText(tx('local.forgot_ask_owner'))).toBeTruthy()
    expect(screen.queryByText(tx('local.forgot_title'))).toBeNull()
    fireEvent.click(button(tx('local.not_me')))

    fireEvent.click(await screen.findByRole('button', { name: /Youssef Alaoui/ }))
    fireEvent.click(button(tx('local.forgot')))
    await screen.findByText(tx('local.forgot_title'))
    expect(screen.getByText(shop().device)).toBeTruthy()
    expect(screen.getByText('0522 00 00 00')).toBeTruthy()
    const box = screen.getByRole('textbox', { name: tx('local.code_title') })
    type(field(tx('local.forgot_new_pin')), '9753')
    type(field(tx('local.pin_again')), '9735')
    expect(screen.getByText(tx('local.pin_mismatch'))).toBeTruthy()
    type(field(tx('local.pin_again')), '9753')
    const tryCode = async (code: string, problem: string) => {
      type(box, code)
      fireEvent.click(button(tx('local.forgot_go')))
      await screen.findByText(tx(`local.code_${problem}`), {}, { timeout: 30_000 })
    }
    const other = await generateKeyPair()
    await tryCode(await signLicence(licence({ id: 'HRI-2026-0101', device: shop().device }), other.privateJwk), 'signature')
    await tryCode(await signLicence(licence({ id: 'HRI-2026-0101', device: 'ZZZZ-ZZZZ' }), DEMO_PRIVATE_JWK), 'device')
    await tryCode(await signLicence(licence({ id: 'HRI-2026-0101', issued: day(-30), device: shop().device }), DEMO_PRIVATE_JWK), 'older')
    await tryCode(shop().summary!.licence!.code, 'in_use')
    expect(await shop().signIn((await shop().people()).find((p) => p.role === 'owner')!.user_id, '9753')).toMatchObject({ ok: false })

    type(box, await signLicence(licence({ id: 'HRI-2026-0101', device: shop().device }), DEMO_PRIVATE_JWK))
    fireEvent.click(button(tx('local.forgot_go')))
    await waitFor(() => expect(document.querySelector('aside nav')).not.toBeNull(), { timeout: 30_000 })
    await settle()
    expect(navLabels()).toContain(tx('nav.settings'))
    expect((await api('my_context')).memberships[0].licence.state).toBe('ok')
    await switchPerson()
    await signInAs('Youssef Alaoui', '9753')
    expect(problems).toEqual([])
  }, 120_000)
})
