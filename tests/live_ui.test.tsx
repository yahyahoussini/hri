// @vitest-environment jsdom
// The screens of the owner's live view on their phone ("Ma boutique"): the demo's "Voir la page téléphone" opening on
// the demo shop's own figures for the owner; the view itself in French and in Arabic (how old the figures are, the main
// till silent, the phone without internet, nothing yet, the margin and the drawers' cash hidden without the rights); the
// phone after sign-in (the tab first for the owner, "Actualiser" asks the main till, a gérant only with figures made for
// them, a caissier never); and the owner's switch for the gérants in Réglages › Caisses et téléphones.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { api, check, cleanup, enterAs, fireEvent, mountApp, open, openTab, org, render, screen, setTestLang, tx, waitFor, watchPage, within } from './ui_helpers'
import { I18nProvider } from '../src/lib/i18n'
import { setRuntime } from '../src/lib/local/runtime'
import type { LiveData, LiveKept } from '../src/lib/local/live'
import { SessionContext, type Session } from '../src/lib/session'
import { ToastProvider } from '../src/ui/kit'
import { LiveView } from '../src/screens/Live'
import { LiveSwitch, PhoneHome } from '../src/screens/Tills'

const digits = (s: string | null | undefined) => String(s ?? '').replace(/\D/g, '')
const cents = (n: number) => Number(n).toFixed(2).replace(/\D/g, '')
/** A sentence with a value inside: both of its sides are on the page. */
const around = (key: string, name: string) => tx(key, { [name]: '@@' }).split('@@')

watchPage()
beforeAll(async () => { mountApp(); await enterAs('owner') }, 180_000)

describe('in the demo', () => {
  it('"Voir la page téléphone" opens on "Ma boutique" with the demo shop\'s own figures, as the owner', async () => {
    await open('settings')
    await openTab(tx('settings.tab_tills'))
    fireEvent.click(screen.getByRole('button', { name: tx('tills.phone_demo') }))
    const tabs = await screen.findByTestId('phone-tabs')
    const [first, second] = within(tabs).getAllByRole('tab')
    expect(first.textContent).toBe(tx('live.tab'))
    expect(first.getAttribute('aria-selected')).toBe('true')
    expect(second.textContent).toBe(tx('live.tab_prices'))
    const view = screen.getByTestId('live-view')
    expect(view.textContent).toContain(tx('live.demo_note'))
    const d = await api<LiveData>('live_summary', { p_org: org() })
    expect(Number(d.sales.tickets)).toBeGreaterThan(0)
    await waitFor(() => expect(digits(within(view).getByTestId('live-total').textContent)).toBe(cents(d.sales.total)), { timeout: 30_000 })
    expect(d.margin).not.toBeNull()                                         // the owner sees the costs
    expect(digits(within(view).getByTestId('live-margin').textContent)).toBe(cents(Number(d.margin)))
    expect(within(view).getByTestId('live-tills').querySelectorAll(':scope > li')).toHaveLength(d.tills.length)
    expect(within(view).getByTestId('live-last').querySelectorAll(':scope > li')).toHaveLength(d.last.length)
    expect(view.textContent).toContain(tx('live.updated_now'))
    check('demo Ma boutique')
    fireEvent.click(within(view).getByRole('button', { name: tx('live.refresh') }))
    await waitFor(() => expect(digits(screen.getByTestId('live-total').textContent)).toBe(cents(d.sales.total)))
    fireEvent.click(second)
    expect(await screen.findByTestId('phone-page')).toBeTruthy()
    expect(screen.queryByTestId('live-view')).toBeNull()
    fireEvent.click(within(screen.getByRole('dialog')).getByLabelText('×'))
  })

  it('the owner\'s switch for the gérants is in Caisses et téléphones, off at first; a gérant sees it but cannot change it, nor "Ma boutique"', async () => {
    const sw = within(screen.getByTestId('tills-demo')).getByRole('switch', { name: tx('live.set_gerant') }) as HTMLButtonElement
    expect(sw.getAttribute('aria-checked')).toBe('false')
    expect(sw.disabled).toBe(false)
    fireEvent.click(sw)
    await waitFor(() => expect(sw.getAttribute('aria-checked')).toBe('true'))
    await enterAs('gerant')
    await open('settings')
    const sw2 = await within(screen.getByTestId('tills-demo')).findByRole('switch', { name: tx('live.set_gerant') }) as HTMLButtonElement
    expect(sw2.disabled).toBe(true)
    expect(screen.getByText(tx('live.set_owner_only'))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: tx('tills.phone_demo') }))
    expect(await screen.findByTestId('phone-page')).toBeTruthy()
    expect(screen.queryByTestId('phone-tabs')).toBeNull()
    expect(screen.queryByTestId('live-view')).toBeNull()
    fireEvent.click(within(screen.getByRole('dialog')).getByLabelText('×'))
    cleanup()
  })
})

// ───────── The view itself, with made-up figures ─────────
const NOW = Date.parse('2027-01-15T15:00:00Z')
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString()
function data(over: Partial<LiveData> = {}): LiveData {
  return {
    v: 1, at: ago(2), day: '2027-01-15', shop: 'Hanout Al Baraka',
    sales: { total: 4820.5, tickets: 37, avg: 130.28 },
    by_method: { cash: 3100, card: 950.5, cheque: 0 },
    credit: { given: 770, collected: 300, owed: 12450, customers: 18, over_limit: 1 },
    margin: 812.4,
    cash_shown: true,
    tills: [
      { code: 'C1', name: 'Caisse principale', open: true, opened_at: ago(400), cashier: 'Khadija', closed_at: null, total: 3600.5, tickets: 28, expected_cash: 2950 },
      { code: 'C2', name: 'Caisse comptoir', open: false, opened_at: null, cashier: null, closed_at: ago(60), total: 1220, tickets: 9, expected_cash: null },
    ],
    last: [
      { at: ago(3), till: 'C1', ticket: 'C1-000231', total: 86, voided: false, credit: false, cashier: 'Khadija' },
      { at: ago(9), till: 'C2', ticket: 'C2-000045', total: 240, voided: false, credit: true, cashier: 'Youssef' },
      { at: ago(20), till: 'C1', ticket: 'C1-000229', total: 55, voided: true, credit: false, cashier: 'Khadija' },
    ],
    stock: { low: 2, out: 1, alerts: [{ name: 'Huile 5 L', name_ar: 'زيت 5 ل', total: 0, min_stock: 6, unit: 'piece' }, { name: 'Sucre 1 kg', name_ar: 'سكر 1 كلغ', total: 4, min_stock: 20, unit: 'piece' }] },
    watch: {
      returns: { count: 0, total: 0 }, voided: { count: 1, total: 55 }, discounts: { tickets: 0, total: 0 }, prices_typed: 0, prices_changed: 1,
      events: [{ at: ago(20), kind: 'voided', ticket: 'C1-000229', amount: 55, name: null, count: null, note: 'erreur de produit', who: 'Khadija' }],
    },
    ...over,
  }
}
const keep = (d: LiveData): LiveKept => ({ for: '00000000-0000-4000-8000-000000000001', data: d, got_at: d.at })
function inLang(lang: 'fr' | 'ar', node: React.ReactNode, role: 'owner' | 'gerant' | 'caissier' = 'owner') {
  localStorage.setItem('hri.lang', lang)
  setTestLang(lang)
  return render(<I18nProvider><ToastProvider><SessionContext.Provider value={fakeSession(role)}>{node}</SessionContext.Provider></ToastProvider></I18nProvider>)
}

describe('the view', () => {
  afterEach(() => cleanup())
  it('in French: the day\'s total, by till with the drawer\'s cash, credit, what to watch, the last tickets and the stock', () => {
    const refresh = vi.fn()
    inLang('fr', <LiveView kept={keep(data())} now={NOW} onRefresh={refresh} />)
    expect(screen.getByTestId('live-when').textContent).toBe('Mis à jour il y a 2 min')
    expect(digits(screen.getByTestId('live-total').textContent)).toBe('482050')
    expect(digits(screen.getByTestId('live-margin').textContent)).toBe('81240')
    const tills = screen.getByTestId('live-tills')
    expect(tills.textContent).toContain('Caisse principale')
    expect(tills.textContent).toContain(tx('live.till_open'))
    expect(tills.textContent).toContain(tx('live.till_closed'))
    expect(tills.textContent).toContain(tx('live.expected'))
    expect(within(tills).getAllByText(tx('live.expected'))).toHaveLength(1)   // a closed drawer holds no expected cash
    expect(screen.getByTestId('live-last').textContent).toContain(tx('live.voided'))
    expect(screen.getByTestId('live-last').textContent).toContain(tx('live.on_credit'))
    expect(screen.getByTestId('live-watch').textContent).toContain(tx('live.w_voided'))
    expect(document.body.textContent).toContain(tx('live.e_voided', { ticket: 'C1-000229' }))
    expect(document.body.textContent).toContain('erreur de produit')
    expect(document.body.textContent).toContain(tx('live.stock_out', { n: 1 }))
    expect(document.body.textContent).toContain('Huile 5 L')
    expect(document.body.textContent).not.toContain(around('live.main_silent', 'time')[0])
    fireEvent.click(screen.getByRole('button', { name: 'Actualiser' }))
    expect(refresh).toHaveBeenCalledTimes(1)
    cleanup()
  })

  it('without the rights: no margin and no drawer\'s cash', () => {
    inLang('fr', <LiveView kept={keep(data({ margin: null, cash_shown: false, tills: data().tills.map((r) => ({ ...r, expected_cash: null })) }))} now={NOW} />, 'gerant')
    expect(screen.queryByTestId('live-margin')).toBeNull()
    expect(screen.queryByText(tx('live.expected'))).toBeNull()
    expect(digits(screen.getByTestId('live-total').textContent)).toBe('482050')
    cleanup()
  })

  it('says since when the main till has sent nothing, that the phone has no internet, or that nothing came yet', () => {
    inLang('fr', <LiveView kept={keep(data({ at: ago(35) }))} now={NOW} />)
    const [a, b] = around('live.main_silent', 'time')
    const note = screen.getByText((t) => t.startsWith(a))
    expect(note.textContent!.endsWith(b)).toBe(true)
    expect(note.textContent).toMatch(/\d{2}:\d{2}/)
    expect(screen.getByTestId('live-when').textContent).toBe(tx('live.updated_min', { n: 35 }))
    cleanup()
    inLang('fr', <LiveView kept={keep(data({ at: ago(35) }))} now={NOW} offline />)
    expect(document.body.textContent).toContain(around('live.phone_offline', 'time')[0])
    expect(document.body.textContent).not.toContain(a)
    expect(screen.getByTestId('live-total')).toBeTruthy()                   // the last figures stay on screen
    cleanup()
    inLang('fr', <LiveView kept={null} now={NOW} asking />)
    expect(screen.getByText(tx('live.none_yet'))).toBeTruthy()
    expect(document.body.textContent).toContain(tx('live.asking'))
    expect(screen.queryByTestId('live-total')).toBeNull()
    cleanup()
  })

  it('in Arabic, right to left, with the Arabic forms of "minutes" and the products\' Arabic names', async () => {
    inLang('ar', <LiveView kept={keep(data())} now={NOW} />)
    await waitFor(() => expect(document.documentElement.dir).toBe('rtl'))
    expect(screen.getByTestId('live-when').textContent).toBe('آخر تحديث قبل دقيقتين')
    expect(document.body.textContent).toContain(tx('live.sales'))
    expect(document.body.textContent).toContain('زيت 5 ل')
    expect(digits(screen.getByTestId('live-total').textContent)).toBe('482050')
    cleanup()
    inLang('ar', <LiveView kept={keep(data({ at: ago(7) }))} now={NOW} />)
    expect(screen.getByTestId('live-when').textContent).toBe('آخر تحديث قبل 7 دقائق')
    cleanup()
    localStorage.setItem('hri.lang', 'fr')
    setTestLang('fr')
  })
})

// ───────── The phone after sign-in, with the program's parts stood in for ─────────
const fakeSession = (role: 'owner' | 'gerant' | 'caissier'): Session => ({
  ctx: { user_id: 'u-1' } as Session['ctx'], m: { role, org_id: 'org-1' } as unknown as Session['m'], org: 'org-1', name: 'Hassan',
  can: () => true, has: () => true, register: null, reload: async () => {}, go: () => {}, signOut: () => {}, demoUsers: null, mode: 'local',
})
function fakePhone(kept: LiveKept | null) {
  const listeners = new Set<() => void>()
  let version = 0
  const dev: any = { waiting: { n: 0 }, lastRound: { at: NOW, ok: true }, liveAskedAt: null, askLive: vi.fn(async () => { dev.liveAskedAt = Date.now() }) }
  const shop: any = {
    org: 'org-1', meshDevice: dev, mesh: {},
    local: vi.fn(async (fn: string) => (fn === 'live_read' ? kept : null)),
    subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn) },
    getVersion: () => version,
    touch: () => { version += 1; for (const fn of listeners) fn() },
  }
  setRuntime({ shop, demo: null })
  return shop
}

describe('the phone', () => {
  afterEach(() => cleanup())
  it('the owner: "Ma boutique" first, with the figures kept on the phone; "Actualiser" asks the main till', async () => {
    const shop = fakePhone(keep(data({ at: new Date(Date.now() - 2 * 60_000).toISOString() })))
    inLang('fr', <PhoneHome shop={shop} />)
    const tabs = screen.getByTestId('phone-tabs')
    expect(within(tabs).getAllByRole('tab')[0].getAttribute('aria-selected')).toBe('true')
    await waitFor(() => expect(digits(screen.getByTestId('live-total').textContent)).toBe('482050'))
    expect(shop.local).toHaveBeenCalledWith('live_read', { p_org: 'org-1' })
    fireEvent.click(screen.getByRole('button', { name: tx('live.refresh') }))
    await waitFor(() => expect(shop.meshDevice.askLive).toHaveBeenCalledTimes(1))
    await screen.findByText(tx('live.asking'))
    cleanup()
  })

  it('the owner, before any figures came: the tab says so', async () => {
    const shop = fakePhone(null)
    inLang('fr', <PhoneHome shop={shop} />)
    expect(await screen.findByText(tx('live.none_yet'))).toBeTruthy()
    cleanup()
  })

  it('a gérant: the tab only once the main till sent figures made for them', async () => {
    const shop = fakePhone(null)
    inLang('fr', <PhoneHome shop={shop} />, 'gerant')
    await waitFor(() => expect(shop.local).toHaveBeenCalledWith('live_read', { p_org: 'org-1' }))
    expect(screen.queryByTestId('phone-tabs')).toBeNull()
    expect(screen.getByTestId('phone-page')).toBeTruthy()
    cleanup()
    const allowed = fakePhone(keep(data({ margin: null })))
    inLang('fr', <PhoneHome shop={allowed} />, 'gerant')
    await screen.findByTestId('phone-tabs')
    await waitFor(() => expect(screen.getByTestId('live-total')).toBeTruthy())
    expect(screen.queryByTestId('live-margin')).toBeNull()
    cleanup()
  })

  it('a caissier never sees the tab, and the phone does not even read the figures', async () => {
    const shop = fakePhone(keep(data()))
    inLang('fr', <PhoneHome shop={shop} />, 'caissier')
    expect(screen.getByTestId('phone-page')).toBeTruthy()
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByTestId('phone-tabs')).toBeNull()
    expect(screen.queryByTestId('live-view')).toBeNull()
    expect(shop.local).not.toHaveBeenCalledWith('live_read', expect.anything())
    cleanup()
  })

  it('in Arabic: the tabs and the view read right to left', async () => {
    const shop = fakePhone(keep(data({ at: new Date(Date.now() - 60_000).toISOString() })))
    inLang('ar', <PhoneHome shop={shop} />)
    await waitFor(() => expect(document.documentElement.dir).toBe('rtl'))
    expect(within(screen.getByTestId('phone-tabs')).getAllByRole('tab').map((b) => b.textContent)).toEqual(['متجري', 'الأثمنة والمخزون'])
    await waitFor(() => expect(screen.getByTestId('live-when').textContent).toBe('آخر تحديث قبل دقيقة واحدة'))
    cleanup()
    localStorage.setItem('hri.lang', 'fr')
    setTestLang('fr')
  })
})

describe('the owner\'s switch', () => {
  afterEach(() => cleanup())
  it('the owner turns it on; the change is written once', async () => {
    const write = vi.fn(async () => ({}))
    inLang('fr', <LiveSwitch read={async () => ({ gerant: false, can_change: true })} write={write} />)
    const sw = await screen.findByRole('switch', { name: tx('live.set_gerant') })
    expect(screen.getByText(tx('live.set_hint'))).toBeTruthy()
    fireEvent.click(sw)
    await waitFor(() => expect(sw.getAttribute('aria-checked')).toBe('true'))
    expect(write).toHaveBeenCalledTimes(1)
    expect(write).toHaveBeenCalledWith(true)
    cleanup()
  })

  it('a gérant reads it but cannot change it; read once, not at each render', async () => {
    const read = vi.fn(async () => ({ gerant: true, can_change: false }))
    const write = vi.fn(async () => ({}))
    inLang('fr', <LiveSwitch read={read} write={write} />, 'gerant')
    const sw = await screen.findByRole('switch', { name: tx('live.set_gerant') }) as HTMLButtonElement
    expect(sw.disabled).toBe(true)
    expect(sw.getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText(tx('live.set_owner_only'))).toBeTruthy()
    fireEvent.click(sw)
    await new Promise((r) => setTimeout(r, 50))
    expect(write).not.toHaveBeenCalled()
    expect(read).toHaveBeenCalledTimes(1)
    cleanup()
  })
})
