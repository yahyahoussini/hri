// @vitest-environment jsdom
// Practice mode, by clicking: on the sign-in screen of an installed shop, "Mode entraînement" opens the
// demonstration shop; a bar on every screen says nothing is recorded in the real shop; a sale and a new customer
// made there leave the shop's own database exactly as it was; leaving returns to the real sign-in.
import { beforeAll, describe, expect, it } from 'vitest'
import { api, fireEvent, mountApp, open, payButton, problems, screen, settle, tap, topDialog, tx, waitFor, watchPage, within } from './ui_helpers'
import { getDriver } from '../src/lib/api'
import { runtime } from '../src/lib/local/runtime'

const shop = () => runtime.shop!
const bars = () => [...document.querySelectorAll('[role=status]')].map((b) => b.textContent ?? '')

/** Everything in the shop's own database, counted table by table, with a fingerprint of the rows. */
async function shopState(): Promise<string> {
  const tables = (await shop().db.query<{ t: string }>(`select table_name as t from information_schema.tables where table_schema = 'hri' and table_type = 'BASE TABLE' order by 1`)).rows
  const parts: string[] = []
  for (const { t } of tables) {
    const r = (await shop().db.query<{ n: number; h: string | null }>(`select count(*)::int as n, md5(string_agg(x::text, '|' order by x::text)) as h from hri.${t} x`)).rows[0]
    parts.push(`${t}:${r.n}:${r.h ?? ''}`)
  }
  return parts.join('\n')
}

let before = ''
watchPage()
beforeAll(async () => {
  ;(globalThis as { __HRI_CONFIG__?: unknown }).__HRI_CONFIG__ = { mode: 'local', storage: 'memory', trialDays: 14 }
  mountApp()
  await screen.findByText(tx('local.welcome_title'), {}, { timeout: 120_000 })
  const { org_id: org } = await shop().createShop({ name: 'Épicerie Zitoun', city: 'Safi', phone: '', owner: 'Nadia Chraibi', pin: '1357' })
  await shop().rpc('upsert_product', { p_org: org, p_product: { name: 'Farine 5 kg', price_detail: 45, track_stock: false } })
  shop().setUser(null)
  await shop().refresh()
  await screen.findByText(tx('local.who_title'), {}, { timeout: 30_000 })
  before = await shopState()
}, 240_000)

describe('practice mode', () => {
  it('opens the demonstration from the sign-in of the installed shop, with the bar', async () => {
    fireEvent.click(screen.getByRole('button', { name: tx('local.practice_open') }))
    const enter = await screen.findByRole('button', { name: tx('signin.enter_as', { role: tx('role.caissier') }) }, { timeout: 120_000 })
    expect(bars()).toContain(tx('local.practice_bar'))
    fireEvent.click(enter)
    await waitFor(() => expect(document.querySelector('aside nav')).not.toBeNull(), { timeout: 30_000 })
    await settle()
    expect(getDriver()).not.toBe(shop())
    expect(bars().some((b) => b.startsWith(tx('local.practice_bar')))).toBe(true)
  })

  it('keeps the bar on every screen, and a sale made there stays there', async () => {
    await open('till')
    expect(bars().some((b) => b.startsWith(tx('local.practice_bar')))).toBe(true)
    const card = document.querySelector<HTMLButtonElement>('main button.flex-1')
    if (!card) throw new Error('no product on the till')
    tap(card.textContent!.slice(0, 8))
    fireEvent.click(payButton())
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('pay.confirm') }))
    await screen.findByRole('button', { name: tx('till.next_customer') }, { timeout: 30_000 })
    fireEvent.click(screen.getByRole('button', { name: tx('till.next_customer') }))
    await settle()
    await open('customers')
    expect(bars().some((b) => b.startsWith(tx('local.practice_bar')))).toBe(true)
  })

  it('leaves to the real sign-in, and the shop’s own database is exactly as it was', async () => {
    const bar = [...document.querySelectorAll('[role=status]')].find((b) => b.textContent?.startsWith(tx('local.practice_bar')))!
    fireEvent.click(within(bar as HTMLElement).getByRole('button', { name: tx('local.practice_leave') }))
    await screen.findByText(tx('local.who_title'), {}, { timeout: 30_000 })
    expect(screen.getByRole('button', { name: /Nadia Chraibi/ })).toBeTruthy()
    expect(getDriver()).toBe(shop())
    expect(runtime.demo).toBeNull()
    expect(await shopState()).toBe(before)
    expect((await shop().db.query<{ n: number }>('select count(*)::int as n from hri.sales')).rows[0].n).toBe(0)
    await expect(api('my_context')).rejects.toMatchObject({ code: 'not_signed_in' })     // nobody is signed in to the shop
    expect(problems).toEqual([])
  })
})
