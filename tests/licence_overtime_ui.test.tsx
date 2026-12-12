// @vitest-environment jsdom
// By clicking, on the shop's own computer: the trial ends while the till day is open. The bar says the day may
// be finished and until when; a sale goes through at the till; once the day is closed the bar says the trial
// has ended and opening the till again is refused in plain words.
import { beforeAll, describe, expect, it } from 'vitest'
import { api, fireEvent, mountApp, open, payButton, problems, screen, settle, tap, topDialog, tx, waitFor, watchPage, within } from './ui_helpers'
import { runtime } from '../src/lib/local/runtime'

const shop = () => runtime.shop!
const bars = () => [...document.querySelectorAll('[role=status]')].map((b) => b.textContent ?? '')
const overtimeStart = tx('local.bar_overtime_trial', { date: '§' }).split('§')[0]

watchPage()
beforeAll(async () => {
  ;(globalThis as { __HRI_CONFIG__?: unknown }).__HRI_CONFIG__ = { mode: 'local', storage: 'memory', trialDays: 14 }
  mountApp()
  await screen.findByText(tx('local.welcome_title'), {}, { timeout: 120_000 })
  const { org_id: org } = await shop().createShop({ name: 'Épicerie du Souk', city: 'Meknès', phone: '', owner: 'Rachid Bennani', pin: '4321' })
  await shop().rpc('upsert_product', { p_org: org, p_product: { name: 'Thé vert 200 g', price_detail: 12, track_stock: false } })
  const reg = (await shop().rpc('my_context')).memberships[0].registers[0].id
  await shop().rpc('open_cash_session', { p_org: org, p_register: reg, p_opening_float: 0 })
  // The trial ended an hour ago, in the middle of a till day opened three hours ago.
  await shop().db.query(`update hri.organizations set trial_ends_at = now() - interval '1 hour' where id = $1`, [org])
  await shop().db.query(`update hri.cash_sessions set opened_at = now() - interval '3 hours' where org_id = $1`, [org])
  shop().setUser(null)
  await shop().refresh()
  fireEvent.click(await screen.findByRole('button', { name: /Rachid Bennani/ }, { timeout: 30_000 }))
  for (const k of '4321') fireEvent.click(screen.getByRole('button', { name: k }))
  fireEvent.click(screen.getByRole('button', { name: tx('local.pin_enter') }))
  await waitFor(() => expect(document.querySelector('aside nav')).not.toBeNull(), { timeout: 30_000 })
  await settle()
}, 240_000)

describe('a trial that ends during the rush', () => {
  it('lets the open till day finish, under a clear bar', async () => {
    await waitFor(() => expect(bars().some((b) => b.startsWith(overtimeStart))).toBe(true), { timeout: 30_000 })
    expect(bars().some((b) => b.startsWith(tx('local.bar_trial_ended')))).toBe(false)
    await open('till')
    tap('Thé vert 200 g')
    fireEvent.click(payButton())
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('pay.confirm') }))
    await screen.findByRole('button', { name: tx('till.next_customer') }, { timeout: 30_000 })
    const sales = await api('list_sales', { p_org: shop().org, p_filter: { limit: 5 } })
    expect(sales).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: tx('till.next_customer') }))
    await settle()
  })

  it('once the day is closed, says the trial has ended and refuses a new day', async () => {
    const session = (await shop().db.query<{ id: string }>(`select id from hri.cash_sessions where status = 'open'`)).rows[0].id
    await api('close_cash_session', { p_org: shop().org, p_session: session, p_counted_cash: 12 })
    await shop().refresh()
    await waitFor(() => expect(bars().some((b) => b.startsWith(tx('local.bar_trial_ended')))).toBe(true), { timeout: 30_000 })
    expect(bars().some((b) => b.startsWith(overtimeStart))).toBe(false)
    // The next person to sign in finds the till closed.
    fireEvent.click(within(document.querySelector('aside') as HTMLElement).getByText(tx('local.switch_person')))
    fireEvent.click(await screen.findByRole('button', { name: /Rachid Bennani/ }, { timeout: 30_000 }))
    for (const k of '4321') fireEvent.click(screen.getByRole('button', { name: k }))
    fireEvent.click(screen.getByRole('button', { name: tx('local.pin_enter') }))
    await waitFor(() => expect(document.querySelector('aside nav')).not.toBeNull(), { timeout: 30_000 })
    await settle()
    await open('till')
    fireEvent.click(await screen.findByRole('button', { name: tx('till.open') }, { timeout: 30_000 }))
    await screen.findByText(tx('err.trial_ended'), {}, { timeout: 30_000 })
    expect((await shop().db.query<{ n: number }>(`select count(*)::int as n from hri.cash_sessions where status = 'open'`)).rows[0].n).toBe(0)
    expect(problems).toEqual([])
  })
})
