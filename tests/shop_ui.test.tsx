// @vitest-environment jsdom
//
// Settings › Shop and Settings › Devices, used by clicking as the owner, then read back from the
// database (the shop's details, its legal identifiers, the tills) and from this browser's storage
// (the devices). No real device is here: every device action must fail with a clear sentence.
import { beforeAll, describe, expect, it } from 'vitest'
import { loadPrefs } from '../src/lib/devices/prefs'
import { api, check, enterAs, fireEvent, mountApp, open, openTab, org, problems, screen, settle, sleep, tx, typeInto, waitFor, watchPage, within } from './ui_helpers'

watchPage()

/** The field whose label reads `label`. */
const field = (label: string) => {
  const l = [...document.querySelectorAll('main label')].find((x) => x.querySelector('span')?.textContent === label)
  const input = l?.querySelector<HTMLInputElement>('input, textarea, select')
  if (!input) throw new Error(`no field "${label}"`)
  return input
}
const ctx = async () => (await api('my_context')).memberships[0]

describe('the shop settings', () => {
  beforeAll(async () => {
    (window as unknown as { print: () => void }).print = () => {}
    mountApp()
    await enterAs('owner')
  }, 180_000)

  it('saves the shop, its legal identifiers and the till rules', async () => {
    await open('settings')
    check('settings › shop')
    // One shop tab, the tabs in a sensible order, and the closing time only in the Reports tab.
    expect(screen.getAllByRole('tab').map((x) => x.textContent))
      .toEqual(['settings.tab_shop', 'settings.tab_devices', 'settings.tab_reports', 'settings.tab_tills', 'promo.loyalty_tab', 'settings.tab_licence', 'settings.tab_backup'].map((k) => tx(k)))
    expect(document.querySelector('main input[type=time]')).toBeNull()
    expect(document.querySelector('main')!.textContent).not.toContain('Heure de fermeture')
    expect(field(tx('shop.tax_id')).value).toBe('40123456')                 // from the demo
    typeInto(field(tx('shop.city')), 'Mohammedia')
    typeInto(field(tx('shop.address')), '7, avenue Hassan II')
    typeInto(field(tx('shop.rc')), '512 044')
    typeInto(field(tx('shop.cnss')), '8890123')
    typeInto(field(tx('shop.max_discount')), '8')
    typeInto(field(tx('shop.vat')), '14')
    // A wrong ICE is refused before anything is sent.
    typeInto(field(tx('shop.ice')), '12345')
    expect(document.body.textContent).toContain(tx('shop.ice_bad'))
    expect((screen.getByRole('button', { name: tx('common.save') }) as HTMLButtonElement).disabled).toBe(true)
    typeInto(field(tx('shop.ice')), '009988776000055')
    const negative = screen.getByRole('switch', { name: tx('shop.negative') })
    const wasNegative = negative.getAttribute('aria-checked') === 'true'
    fireEvent.click(negative)
    fireEvent.click(screen.getByRole('button', { name: tx('common.save') }))
    await screen.findByText(tx('common.saved'), undefined, { timeout: 30_000 })
    await settle()
    const m = await ctx()
    expect(m.city).toBe('Mohammedia')
    expect(m.settings).toMatchObject({ address: '7, avenue Hassan II', ice: '009988776000055', cashier_max_discount_pct: 8,
      default_vat_rate: 14, allow_negative_stock: !wasNegative })
    expect(await api('get_shop_identity', { p_org: org() })).toMatchObject({ rc: '512 044', cnss: '8890123', tax_id: '40123456', legal_name: 'Hri Al Baraka SARL' })
    check('settings › shop, saved')
  })

  it('renames a till, and says plainly when the licence allows no more', async () => {
    const before = await ctx()
    const till = before.registers[0]
    const rename = screen.getByRole('textbox', { name: tx('shop.till_name') })
    typeInto(rename, 'Comptoir principal')
    fireEvent.click(screen.getByRole('button', { name: tx('shop.rename') }))
    await waitFor(async () => expect((await ctx()).registers[0].name).toBe('Comptoir principal'), { timeout: 30_000 })
    expect((await ctx()).registers[0].code).toBe(till.code)
    await settle()
    typeInto(screen.getByPlaceholderText(tx('shop.new_till_ph')), 'Caisse gros')
    fireEvent.click(screen.getByRole('button', { name: tx('shop.add_till') }))
    await sleep(100)
    await settle()
    const after = await ctx()
    if (before.registers.length >= Number(before.licence.max_registers)) {
      expect(after.registers).toHaveLength(before.registers.length)
      expect(document.body.textContent).toContain(tx('shop.till_limit', { max: before.licence.max_registers }))
    } else {
      expect(after.registers.map((r: any) => r.name)).toContain('Caisse gros')
    }
    expect(problems).toEqual([])
  })

  it('keeps the devices of this computer, and every device fails softly when it is not there', async () => {
    await openTab(tx('settings.tab_devices'))
    check('settings › devices')
    // No WebUSB in this browser: the choice is kept, and the reason is said.
    fireEvent.click(screen.getByRole('tab', { name: tx('devices.via_usb') }))
    await sleep(20)
    expect(loadPrefs().printer).toBe('usb')
    expect(document.body.textContent).toContain(tx('device.err.no_usb'))
    fireEvent.click(screen.getByRole('tab', { name: '58 mm' }))
    fireEvent.click(screen.getByRole('tab', { name: '2' }))
    fireEvent.click(screen.getByRole('switch', { name: tx('devices.auto_print') }))
    fireEvent.click(screen.getByRole('switch', { name: tx('devices.ref_required') }))
    await sleep(20)
    expect(loadPrefs()).toMatchObject({ printer: 'usb', paper: 58, copies: 2, autoPrint: true, cardRefRequired: true })
    fireEvent.click(screen.getByRole('button', { name: tx('devices.print_test') }))
    const toasts = () => document.querySelector('[aria-live=polite]')?.textContent ?? ''
    await waitFor(() => expect(toasts()).toContain(tx('device.err.no_usb')), { timeout: 10_000 })
    // Back to the print dialog: the drawer cannot be driven, and its test says why.
    fireEvent.click(screen.getByRole('tab', { name: tx('devices.via_system') }))
    await sleep(20)
    expect(document.body.textContent).toContain(tx('devices.drawer_needs_direct'))
    fireEvent.click(screen.getByRole('button', { name: tx('devices.open_drawer') }))
    await waitFor(() => expect(toasts()).toContain(tx('device.err.no_direct')), { timeout: 10_000 })
    // The scanner's test box shows the code, its check digit and the product it matches.
    const box = within(document.querySelector('main') as HTMLElement).getByText(tx('devices.scan_here')).closest('label')!.querySelector('input')!
    typeInto(box, '6111000000014')
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(document.body.textContent).toContain('Sucre pain 2 kg'), { timeout: 10_000 })
    expect(document.body.textContent).toContain('6111000000014')
    expect(document.body.textContent).toContain(tx('devices.check_ok'))
    typeInto(box, '4006381333931')                                          // a right EAN-13 that no product carries
    fireEvent.keyDown(box, { key: 'Enter' })
    await screen.findByText(tx('devices.no_product'), undefined, { timeout: 10_000 })
    expect(document.body.textContent).toContain(tx('devices.check_ok'))
    check('settings › devices, used')
  })
})
