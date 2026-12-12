// @vitest-environment jsdom
//
// The reports, used on the demo shop: each period as the owner and as the gérant (who sees no margin),
// the kept reports, the bar that says a report is ready, the settings tab, and the dashboard's to-do list.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { I18nProvider } from '../src/lib/i18n'
import { SessionContext, type Session } from '../src/lib/session'
import { ReportsWatcher } from '../src/screens/reports/Watcher'
import { ToastProvider } from '../src/ui/kit'
import {
  api, check, closeDialogs, dialogs, enterAs, fireEvent, mountApp, open, openTab, org, screen, settle, sleep, topDialog, tx, typeInto, waitFor, watchPage, within,
} from './ui_helpers'

watchPage()

// Links to WhatsApp and the mail program are followed by the phone, not by these tests.
const stay = (e: Event) => { if ((e.target as HTMLElement).closest?.('a')) e.preventDefault() }
beforeAll(async () => {
  document.addEventListener('click', stay)
  mountApp()
  await enterAs('owner')
}, 180_000)
afterAll(() => document.removeEventListener('click', stay))

const main = () => document.querySelector('main') as HTMLElement
const mainText = () => main().textContent ?? ''
const PERIODS = ['day', 'week', 'month', 'year', 'range'] as const

describe('the reports, as the owner', () => {
  it('lists what to do today on the dashboard, each line opening its screen', async () => {
    await open('dashboard')
    check('dashboard')
    expect(mainText()).toContain(tx('todo.title'))
    const todo = await api<any[]>('todo_today', { p_org: org() })
    const codes = todo.map((x) => x.code)
    expect(codes).toEqual(expect.arrayContaining(['stock_out', 'over_limit', 'cheques_due', 'report_ready']))
    for (const c of codes) expect(mainText()).toContain(tx(`todo.${c}`))
    fireEvent.click(screen.getByRole('button', { name: new RegExp(tx('todo.stock_out')) }))
    await settle()
    expect(window.location.hash).toBe('#stock')
    check('stock, from the to-do list')
  }, 60_000)

  it('opens every period with the margin, and moves to the period before', async () => {
    await open('reports')
    check('reports')
    for (const k of PERIODS) {
      await openTab(tx(`rep.kind.${k}`))
      check(`reports › ${k}`)
      expect(mainText()).toContain(tx('rep.line.sales'))
      expect(mainText()).toContain(tx('rep.sec.profit'))
      expect(mainText()).toContain(tx('rep.line.margin'))
    }
    // A day: the one before is yesterday, which had sales.
    await openTab(tx('rep.kind.day'))
    // One day is compared with one day: the date is written once, not as a range.
    const compared = tx('rep.compared_with_day', { day: '§' }).split('§')[0]
    await waitFor(() => expect(mainText()).toContain(compared))
    expect([...main().querySelectorAll('div')].find((d) => d.children.length === 0 && d.textContent?.startsWith(compared))?.textContent).not.toContain('–')
    const title = () => main().querySelector('.truncate.text-\\[16px\\]')?.textContent
    const before = title()
    fireEvent.click(screen.getByRole('button', { name: tx('rep.prev') }))
    await settle()
    await waitFor(() => expect(title()).not.toBe(before))
    check('reports › yesterday')
    const wa = [...main().querySelectorAll<HTMLAnchorElement>('a')].find((a) => a.textContent === tx('rep.send_wa'))!
    expect(wa.href.startsWith('https://wa.me/212612345678?text=')).toBe(true)
    expect(decodeURIComponent(wa.href)).toContain(tx('rep.line.sales'))
    const mail = [...main().querySelectorAll<HTMLAnchorElement>('a')].find((a) => a.textContent === tx('rep.send_mail'))!
    expect(mail.href.startsWith('mailto:patron@hri.example?subject=')).toBe(true)
    // The bars turn into a table of the same numbers.
    fireEvent.click(screen.getAllByRole('button', { name: tx('rep.show_table') })[0])
    expect(screen.getAllByRole('button', { name: tx('rep.show_bars') }).length).toBeGreaterThan(0)
    check('reports › table')
  }, 120_000)

  it('keeps a report by hand and lists the kept ones', async () => {
    await openTab(tx('rep.kind.month'))
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`${tx('rep.keep')}|${tx('rep.keep_again')}`) }))
    await settle()
    await waitFor(() => expect(mainText()).toContain(tx('rep.keep_again')))
    await openTab(tx('rep.tab_kept'))
    check('reports › kept')
    const kept = await api<any[]>('list_reports', { p_org: org() })
    expect(kept.some((r) => r.kind === 'month' && r.made_how === 'manual')).toBe(true)
    expect(kept.some((r) => r.kind === 'week')).toBe(true)
    expect(kept.filter((r) => r.kind === 'day').length).toBeGreaterThanOrEqual(5)
    fireEvent.click(main().querySelector('tr.cursor-pointer') as HTMLElement)
    await settle()
    expect(dialogs()).toHaveLength(1)
    check('reports › kept › one')
    expect(topDialog().textContent).toContain(tx('rep.line.sales'))
    await closeDialogs()
  }, 120_000)

  it('shows a bar when a report is ready, and marks it sent when sent', async () => {
    const ctx = await api('my_context')
    const m = ctx.memberships[0]
    const went: string[] = []
    const session: Session = {
      ctx, m, org: m.org_id, name: 'x', register: null, demoUsers: null,
      can: (p) => m.permissions.includes(p), has: (x) => m.modules.includes(x),
      reload: async () => {}, go: (x) => { went.push(x) }, signOut: () => {},
    }
    const waiting = await api<any[]>('pending_reports', { p_org: org() })
    expect(waiting.length).toBeGreaterThan(0)
    const first = waiting[0]
    const box = render(<I18nProvider><ToastProvider><SessionContext.Provider value={session}><ReportsWatcher /></SessionContext.Provider></ToastProvider></I18nProvider>)
    const bar = () => within(box.container)
    await bar().findByText(tx(`watch.ready.${first.kind}`), undefined, { timeout: 30_000 })
    fireEvent.click(bar().getByText(tx('watch.see')))
    expect(went).toEqual(['reports'])
    const wa = bar().getByText(tx('rep.send_wa')).closest('a')!
    expect(wa.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/212612345678\?text=/)
    fireEvent.click(wa)
    fireEvent.click(bar().getByText(tx('rep.send_mail')).closest('a')!)
    await waitFor(async () => {
      const r = await api('get_report', { p_org: org(), p_id: first.report_id })
      expect(r.sending.map((x: any) => x.status)).toEqual(['sent', 'sent'])
    }, { timeout: 20_000 })
    // Once every report is sent, the bar says nothing.
    for (const r of await api<any[]>('pending_reports', { p_org: org() })) {
      for (const l of r.lines) await api('mark_report_sent', { p_org: org(), p_outbox: l.outbox_id, p_ok: true })
    }
    document.dispatchEvent(new Event('visibilitychange'))
    await waitFor(() => expect(box.container.textContent).toBe(''), { timeout: 20_000 })
    box.unmount()
  }, 120_000)

  it('sets the closing time, where the reports go, and which ones are kept', async () => {
    await open('settings')
    await openTab(tx('settings.tab_reports'))
    check('settings › reports')
    const email = main().querySelector('input[type=email]') as HTMLInputElement
    typeInto(email, 'patron@hri')
    fireEvent.click(screen.getByRole('button', { name: tx('common.save') }))
    expect(await screen.findByText(tx('rset.bad_email'))).toBeTruthy()
    typeInto(email, 'patron@hri.example')
    typeInto(main().querySelector('input[type=time]') as HTMLInputElement, '20:30')
    fireEvent.click(screen.getByRole('button', { name: tx('common.save') }))
    await waitFor(async () => expect((await api('my_context')).memberships[0].settings.closing_time).toBe('20:30'), { timeout: 20_000 })
    await settle()

    const week = screen.getByRole('switch', { name: `${tx('rset.keep')} · ${tx('rep.kind.week')}` })
    fireEvent.click(week)
    await waitFor(async () => {
      const st = await api('report_settings', { p_org: org() })
      expect(st.kinds.find((k: any) => k.kind === 'week')).toEqual({ kind: 'week', keep: false, send: true })
    }, { timeout: 20_000 })
    await sleep(50)
    fireEvent.click(screen.getByRole('switch', { name: `${tx('rset.keep')} · ${tx('rep.kind.week')}` }))
    await waitFor(async () => {
      const st = await api('report_settings', { p_org: org() })
      expect(st.kinds.find((k: any) => k.kind === 'week').keep).toBe(true)
    }, { timeout: 20_000 })
    expect(main().querySelector('a[href^="https://wa.me/212612345678"]')).not.toBeNull()
    check('settings › reports, saved')
  }, 120_000)
})

describe('the reports, as the gérant', () => {
  beforeAll(async () => { await enterAs('gerant') }, 120_000)

  it('opens every period without the margin', async () => {
    await open('reports')
    for (const k of PERIODS) {
      await openTab(tx(`rep.kind.${k}`))
      check(`gérant › reports › ${k}`)
      expect(mainText()).toContain(tx('rep.line.sales'))
      expect(mainText()).toContain(tx('rep.no_profit'))
      expect(mainText()).not.toContain(tx('rep.line.margin'))
      expect(mainText()).not.toContain(tx('rep.sec.profit'))
    }
    await openTab(tx('rep.tab_kept'))
    check('gérant › reports › kept')
    fireEvent.click(main().querySelector('tr.cursor-pointer') as HTMLElement)
    await settle()
    expect(topDialog().textContent).not.toContain(tx('rep.line.margin'))
    await closeDialogs()
    await open('dashboard')
    check('gérant › dashboard')
    expect(mainText()).toContain(tx('todo.title'))
  }, 120_000)
})
