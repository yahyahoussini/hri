// @vitest-environment jsdom
// The screens of several tills and a phone: Réglages › Caisses et téléphones in the demo (made-up devices, the phone
// page on the demo's data, who sees the tab), then on a shop's own computer (the pairing code, the device list and
// "Retirer", the reasons it cannot pair), joining a shop from a new device, the phone page for a cashier, and a
// removed device's screen.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { api, check, cleanup, enterAs, fireEvent, mountApp, navLabels, open, openTab, org, render, screen, settle, sideNav, tx, waitFor, watchPage, within } from './ui_helpers'
import { HriError } from '../src/lib/api'
import { I18nProvider } from '../src/lib/i18n'
import { setRuntime } from '../src/lib/local/runtime'
import { statusLine, type DeviceRow, type MeshStatus } from '../src/lib/local/tills'
import { SessionContext, type Session } from '../src/lib/session'
import { ToastProvider } from '../src/ui/kit'
import TillsSettings, { JoinShop, PhonePage, RemovedDevice, TillsStatus } from '../src/screens/Tills'

watchPage()
beforeAll(async () => { mountApp(); await enterAs('owner') }, 180_000)

describe('in the demo', () => {
  it('shows made-up devices with a believable status, and the till\'s header says they are up to date', async () => {
    await open('settings')
    await openTab(tx('settings.tab_tills'))
    const list = screen.getByTestId('tills-devices')
    expect(within(list).getByText('Caisse comptoir')).toBeTruthy()
    expect(within(list).getByText('Téléphone dépôt')).toBeTruthy()
    expect(within(list).getAllByText(tx('tills.uptodate'))).toHaveLength(2)
    expect(screen.getByText(tx('tills.demo_note'))).toBeTruthy()
    check('demo tills tab')
    await open('till')
    expect(document.querySelector('[data-tills-status="ok"]')?.textContent).toBe(tx('tills.status_ok', { n: 2 }))
  })

  it('opens the phone page on the demo\'s data: three prices, stock per place, and a count that lands in Stock › Inventaire', async () => {
    await open('settings')
    await openTab(tx('settings.tab_tills'))
    fireEvent.click(screen.getByRole('button', { name: tx('tills.phone_demo') }))
    // the owner lands on "Ma boutique" (tests/live_ui.test.tsx); prices and stock are the second tab
    fireEvent.click(await screen.findByRole('tab', { name: tx('live.tab_prices') }))
    const page = await screen.findByTestId('phone-page')
    fireEvent.change(within(page).getByRole('textbox', { name: tx('tills.phone_search') }), { target: { value: 'Riz' } })
    fireEvent.click(within(page).getByRole('button', { name: tx('tills.phone_find') }))
    await within(page).findByText('Riz 1 kg', {}, { timeout: 30_000 })
    for (const k of ['tills.p_detail', 'tills.p_demi', 'tills.p_gros']) expect(within(page).getByText(tx(k))).toBeTruthy()
    const seen = await api<any>('phone_lookup', { p_org: org(), p_q: 'Riz' })
    const [first, place] = [seen.products[0], seen.warehouses[0]]
    const boxes = within(page).getAllByRole('textbox').filter((b) => (b.getAttribute('aria-label') ?? '').startsWith(tx('tills.count_qty')))
    expect(boxes.length).toBeGreaterThanOrEqual(2)                // the shop and the storeroom, for each product found
    expect(boxes[0].getAttribute('aria-label')).toBe(`${tx('tills.count_qty')} · ${place.name}`)
    fireEvent.change(boxes[0], { target: { value: '71' } })
    fireEvent.click(within(page).getAllByRole('button', { name: tx('tills.count_add') })[0])
    const count = within(page).getByTestId('phone-count')
    expect(count.textContent).toContain(first.name)
    fireEvent.click(within(count).getByRole('button', { name: tx('tills.count_send') }))
    await screen.findByText(tx('tills.count_sent'), {}, { timeout: 30_000 })
    // the count is the open count of that stock room, for the gérant to check and apply (Stock › Inventaire)
    const again = await api('start_count_draft', { p_org: org(), p_draft: { warehouse_id: place.id } }).catch((e) => e)
    expect(again).toBeInstanceOf(HriError)
    expect((again as HriError).code).toBe('count_already_open')
    const draft = await api<any>('get_count_draft', { p_org: org(), p_draft: (again as HriError).detail.id })
    expect(draft.products.find((l: any) => l.id === first.id)?.counted_qty).toBe(71)
    fireEvent.click(within(screen.getByRole('dialog')).getByLabelText('×'))
  })

  it('lets a gérant open the tab (and nothing else of the settings); a cashier does not see it', async () => {
    await enterAs('gerant')
    expect(navLabels()).toContain(tx('nav.settings'))
    await open('settings')
    expect(screen.getAllByRole('tab').map((b) => b.textContent)).toEqual([tx('settings.tab_tills')])
    expect(screen.getByTestId('tills-demo')).toBeTruthy()
    check('gérant tills tab')
    await enterAs('caissier')
    expect(navLabels()).not.toContain(tx('nav.settings'))
    expect(sideNav().length).toBeGreaterThan(0)
    cleanup()
  })
})

// ───────── On a shop's own computer, with the program's parts stood in for ─────────
const fakeSession = (role: 'owner' | 'gerant' | 'caissier'): Session => ({
  ctx: {} as Session['ctx'], m: { role, org_id: 'org-1' } as unknown as Session['m'], org: 'org-1', name: 'Hassan',
  can: () => true, has: () => true, register: null, reload: async () => {}, go: () => {}, signOut: () => {}, demoUsers: null, mode: 'local',
})
const listeners = new Set<() => void>()
function fakeShop(o: { unavailable?: 'no_server' | 'not_linked' | null; server?: string | null; fetcher?: typeof fetch } = {}) {
  const now = Date.now()
  const devices: DeviceRow[] = [
    { id: 'd-annex', kind: 'annex', name: 'Caisse comptoir', number: 2, code: 'C2', register_id: 'r2', paired_at: new Date(now - 86_400_000).toISOString(),
      last_contact: new Date(now - 30_000).toISOString(), done_seq: 12, waiting: 0, waiting_sales: 0, waiting_since: null,
      failed: [{ seq: 13, kind: 'sale', error: 'product_not_found', ticket: 'C2-000014', total: '27', made_at: null }], open_day: null, seen: null, to_main: 0, to_device: 0 },
  ]
  const mesh: any = {
    unavailable: o.unavailable ?? null,
    pairing: null,
    status: null,
    list: vi.fn(async () => ({ room: { max: 2, used: devices.length, tills: 3 }, devices: [...devices], server: true,
      flags: [{ id: 'f1', kind: 'over_limit', sale_id: 's1', device: 'Caisse comptoir', created_at: new Date(now).toISOString(), data: { ticket: 'C2-000003', customer: 'Épicerie Atlas', balance: 120, credit_limit: 100 } }] })),
    openPairing: vi.fn(async () => { mesh.pairing = { slot: '4821', code: '48 21 73 01 55', expires_at: new Date(now + 600_000).toISOString() }; shop.touch(); return mesh.pairing }),
    pollPairing: vi.fn(async () => {
      mesh.pairing = null
      devices.push({ ...devices[0], id: 'd-phone', kind: 'phone', name: 'Téléphone 1', code: null, failed: [] })
      shop.touch()
      return { state: 'done', device: { id: 'd-phone', kind: 'phone', name: 'Téléphone 1', number: 1, code: null } }
    }),
    closePairing: vi.fn(() => { mesh.pairing = null; shop.touch() }),
    remove: vi.fn(async (id: string) => { devices.splice(devices.findIndex((d) => d.id === id), 1) }),
    retry: vi.fn(async () => {}),
    flagSeen: vi.fn(async () => {}),
    loadStatus: vi.fn(async () => mesh.status),
  }
  const shop: any = {
    mesh, meshDevice: null, org: 'org-1', config: { server: o.server === undefined ? 'https://office.example.ma' : o.server },
    link: { fetcher: o.fetcher }, vault: { set: async () => {}, get: async () => null }, now: () => Date.now(),
    subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn) },
    touch: () => { for (const fn of listeners) fn() },
  }
  return shop
}
function show(node: React.ReactNode, role: 'owner' | 'gerant' | 'caissier' = 'owner') {
  return render(<I18nProvider><ToastProvider><SessionContext.Provider value={fakeSession(role)}>{node}</SessionContext.Provider></ToastProvider></I18nProvider>)
}

describe('on the main till', () => {
  it('says why it cannot pair: no seller\'s server, or the shop not linked yet', async () => {
    setRuntime({ shop: fakeShop({ unavailable: 'no_server' }), demo: null })
    show(<TillsSettings />)
    await screen.findByText(tx('tills.no_server'))
    expect((screen.getByRole('button', { name: tx('tills.add') }) as HTMLButtonElement).disabled).toBe(true)
    cleanup()
    setRuntime({ shop: fakeShop({ unavailable: 'not_linked' }), demo: null })
    show(<TillsSettings />)
    await screen.findByText(tx('tills.not_linked'))
    cleanup()
  })

  it('lists the devices with their last contact, what failed and what to look at, and removes one after a question', async () => {
    const shop = fakeShop()
    setRuntime({ shop, demo: null })
    show(<TillsSettings />)
    const list = await screen.findByTestId('tills-devices')
    expect(within(list).getByText('Caisse comptoir')).toBeTruthy()
    expect(list.textContent).toContain(tx('tills.what_sale', { ticket: 'C2-000014' }))
    expect(list.textContent).toContain(tx('err.product_not_found'))
    fireEvent.click(within(list).getByRole('button', { name: tx('tills.retry') }))
    await waitFor(() => expect(shop.mesh.retry).toHaveBeenCalledWith('d-annex'))
    expect(screen.getByText(tx('tills.room', { used: 1, max: 2 }))).toBeTruthy()
    expect(document.body.textContent).toContain('C2-000003')
    fireEvent.click(screen.getByRole('button', { name: tx('tills.flag_seen') }))
    await waitFor(() => expect(shop.mesh.flagSeen).toHaveBeenCalledWith('f1'))
    fireEvent.click(within(list).getByRole('button', { name: tx('tills.remove') }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain(tx('tills.remove_text'))
    expect(shop.mesh.remove).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: tx('tills.remove') }))
    await waitFor(() => expect(shop.mesh.remove).toHaveBeenCalledWith('d-annex'))
    await waitFor(() => expect(screen.queryByTestId('tills-devices')).toBeNull())
    cleanup()
  })

  it('shows a pairing code to read out, waits for the device, then lists it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const shop = fakeShop()
      setRuntime({ shop, demo: null })
      show(<TillsSettings />)
      fireEvent.click(await screen.findByRole('button', { name: tx('tills.add') }))
      const code = await screen.findByTestId('tills-code')
      expect(code.textContent).toContain('48 21 73 01 55')
      expect(code.textContent).toContain(tx('tills.code_wait'))
      await act(async () => { await vi.advanceTimersByTimeAsync(2_100) })
      await screen.findByText(tx('tills.paired', { name: 'Téléphone 1' }))
      await waitFor(() => expect(screen.queryByTestId('tills-code')).toBeNull())
      await waitFor(() => expect(within(screen.getByTestId('tills-devices')).getByText('Téléphone 1')).toBeTruthy())
    } finally { vi.useRealTimers() }
    cleanup()
  })

  it('a caissier who reaches the screen is refused by the database and told so', async () => {
    const shop = fakeShop()
    shop.mesh.list = vi.fn(async () => { throw new HriError('mesh_not_allowed') })
    setRuntime({ shop, demo: null })
    show(<TillsSettings />, 'caissier')
    await screen.findByText(tx('tills.for_gerant'))
    cleanup()
  })

  it('the status line names the first thing to look at', () => {
    const now = Date.parse('2027-01-15T10:00:00Z')
    const st = (over: Partial<MeshStatus['devices'][number]> = {}, flags = 0): MeshStatus => ({
      flags, devices: [{ id: 'a', name: 'Caisse 2', kind: 'annex', last_contact: new Date(now - 60_000).toISOString(), waiting_sales: 0, waiting_since: null, failed: 0, ...over }],
    })
    expect(statusLine(null, now)).toBeNull()
    expect(statusLine({ devices: [], flags: 0 }, now)).toBeNull()
    expect(statusLine(st(), now)).toEqual({ tone: 'ok', key: 'tills.status_ok', vars: { n: 1 } })
    expect(statusLine(st({ waiting_sales: 3, waiting_since: new Date(now - 10 * 60_000).toISOString() }), now))
      .toEqual({ tone: 'warn', key: 'tills.status_waiting', vars: { name: 'Caisse 2', n: 3, min: 10 } })
    expect(statusLine(st({ waiting_sales: 3, waiting_since: new Date(now - 60_000).toISOString() }), now)?.key).toBe('tills.status_ok')
    expect(statusLine(st({}, 1), now)?.key).toBe('tills.status_flag')
    expect(statusLine(st({ failed: 2 }, 1), now)).toEqual({ tone: 'bad', key: 'tills.status_failed', vars: { name: 'Caisse 2', n: 2 } })
    expect(statusLine(st({ last_contact: new Date(now - 3 * 3_600_000).toISOString() }), now)?.key).toBe('tills.status_silent')
    expect(tx('tills.status_waiting', { name: 'Caisse 2', n: 3, min: 10 })).toBe('Caisse 2 : ventes en attente : 3 (depuis 10 min)')
  })

  it('shows the status in the header for the owner, not for a caissier', async () => {
    const shop = fakeShop()
    shop.mesh.status = { flags: 0, devices: [{ id: 'a', name: 'Caisse 2', kind: 'annex', last_contact: new Date().toISOString(), waiting_sales: 0, waiting_since: null, failed: 0 }] }
    setRuntime({ shop, demo: null })
    show(<TillsStatus />)
    expect(document.querySelector('[data-tills-status="ok"]')?.textContent).toBe(tx('tills.status_ok', { n: 1 }))
    cleanup()
    show(<TillsStatus />, 'caissier')
    expect(document.querySelector('[data-tills-status]')).toBeNull()
    cleanup()
  })
})

describe('a new device', () => {
  it('joins with the code: a code too short is not sent, an unknown one says so', async () => {
    const calls: string[] = []
    const fetcher = (async (u: RequestInfo | URL) => { calls.push(String(u)); return new Response(JSON.stringify({ error: { code: 'srv_pair_unknown' } }), { status: 404 }) }) as typeof fetch
    const shop = fakeShop({ fetcher })
    setRuntime({ shop, demo: null })
    const back = vi.fn()
    show(<JoinShop shop={shop} onBack={back} />)
    const box = screen.getByRole('textbox', { name: (n) => n.startsWith(tx('tills.join_code')) })
    fireEvent.change(box, { target: { value: '48 21 73' } })
    const go = screen.getByRole('button', { name: tx('tills.join_go') }) as HTMLButtonElement
    expect(go.disabled).toBe(true)
    fireEvent.click(screen.getByRole('tab', { name: tx('tills.kind_phone') }))
    fireEvent.change(box, { target: { value: '48 21 73 01 55' } })
    fireEvent.click(go)
    await screen.findByText(tx('tills.join_unknown_code'), {}, { timeout: 20_000 })
    expect(calls).toEqual(['https://office.example.ma/shop/v1/pair/join'])
    fireEvent.click(screen.getByRole('button', { name: tx('common.back') }))
    expect(back).toHaveBeenCalled()
    cleanup()
  })

  it('says so when the installation has no seller\'s server', () => {
    const shop = fakeShop({ server: null })
    show(<JoinShop shop={shop} onBack={() => {}} />)
    expect(screen.getByText(tx('tills.join_no_server'))).toBeTruthy()
    cleanup()
  })
})

describe('the phone page and a removed device', () => {
  const found = {
    warehouses: [{ id: 'w1', name: 'Magasin', kind: 'shop' }],
    products: [{ id: 'p1', name: 'Thé vert 200 g', name_ar: 'أتاي 200 غ', unit: 'u', track_stock: true, price_detail: 16, price_demi_gros: 15, price_gros: 14.5, packs: [], stock: { w1: 120 } }],
  }

  it('a cashier checks prices and stock, and is not offered to count', async () => {
    const lookup = vi.fn(async () => found)
    show(<PhonePage canCount={false} lookup={lookup} sendCount={async () => {}} />, 'caissier')
    expect(screen.getByText(tx('tills.count_managers'))).toBeTruthy()
    fireEvent.change(screen.getByRole('textbox', { name: tx('tills.phone_search') }), { target: { value: '6111' } })
    fireEvent.click(screen.getByRole('button', { name: tx('tills.phone_find') }))
    await screen.findByText('Thé vert 200 g')
    expect(lookup).toHaveBeenCalledWith('6111')
    expect(screen.queryByRole('button', { name: tx('tills.count_add') })).toBeNull()
    expect(document.body.textContent).toContain('120')
    cleanup()
  })

  it('a gérant counts: the lines go out once, then the list is empty', async () => {
    const send = vi.fn(async () => {})
    show(<PhonePage canCount lookup={async () => found} sendCount={send} />, 'gerant')
    fireEvent.change(screen.getByRole('textbox', { name: tx('tills.phone_search') }), { target: { value: 'thé' } })
    fireEvent.click(screen.getByRole('button', { name: tx('tills.phone_find') }))
    await screen.findByText('Thé vert 200 g')
    fireEvent.change(screen.getByRole('textbox', { name: `${tx('tills.count_qty')} · Magasin` }), { target: { value: '118' } })
    fireEvent.click(screen.getByRole('button', { name: tx('tills.count_add') }))
    fireEvent.click(screen.getByRole('button', { name: tx('tills.count_send') }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send).toHaveBeenCalledWith([{ product_id: 'p1', warehouse_id: 'w1', counted_qty: 118, name: 'Thé vert 200 g', place: 'Magasin' }])
    await waitFor(() => expect(screen.queryByTestId('phone-count')).toBeNull())
    cleanup()
  })

  it('a removed device says what is lost, and erases itself only on a second press', async () => {
    const shop: any = { meshDevice: { waiting: { n: 3 } }, forgetDevice: vi.fn(async () => {}) }
    show(<RemovedDevice shop={shop} />)
    expect(screen.getByText(tx('tills.removed_title'))).toBeTruthy()
    expect(screen.getByText(tx('tills.removed_unsent', { n: 3 }))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: tx('tills.removed_erase') }))
    expect(shop.forgetDevice).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: tx('tills.removed_erase') }))
    await waitFor(() => expect(shop.forgetDevice).toHaveBeenCalled())
    cleanup()
    await settle().catch(() => {})
  })
})
