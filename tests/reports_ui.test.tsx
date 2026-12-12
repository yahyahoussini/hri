// @vitest-environment jsdom
//
// The reports, used on the demo shop: each period as the owner and as the gérant (who sees no margin),
// the kept reports, the bar that says a report is ready, the settings tab, and the dashboard's to-do list.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { I18nProvider } from '../src/lib/i18n'
import { SessionContext, type Session } from '../src/lib/session'
import { LATER_KEY, ReportsWatcher } from '../src/screens/reports/Watcher'
import { monthLabel } from '../src/screens/reports/text'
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
    // Each line agrees with its count: "1 Produit en rupture", never "1 Produits".
    for (const x of todo) expect(mainText()).toContain(tx(`todo.${x.code}`, { n: x.count }))
    const out = todo.find((x) => x.code === 'stock_out')
    expect(out.count).toBe(1)
    expect(mainText()).toContain(tx('todo.stock_out.one'))
    expect(mainText()).not.toContain(tx('todo.stock_out'))
    // The reports waiting are counted the same here and in the settings.
    const ready = todo.find((x) => x.code === 'report_ready')
    expect((await api('report_settings', { p_org: org() })).waiting).toBe(ready.count)
    expect(ready.count).toBe((await api<any[]>('pending_reports', { p_org: org() })).length)
    // A customer over the limit shows by how much, not a bar stopped at 100 %.
    const d = await api('dashboard_summary', { p_org: org() })
    const over = d.debts.top.find((c: any) => Number(c.balance) > Number(c.credit_limit) && Number(c.credit_limit) > 0)
    expect(over).toBeTruthy()
    expect(mainText()).toContain(tx('rep.over_limit_pct', { pct: Math.round((over.balance / over.credit_limit) * 100) }))
    expect(d.stock.value).toBeGreaterThan(0)
    expect(mainText()).toContain(tx('stock.value'))
    fireEvent.click(screen.getByRole('button', { name: new RegExp(tx('todo.stock_out', { n: 1 })) }))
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
    // A day shows its hours from morning to evening, so one busy hour stands among the others, not as wide as the card.
    await openTab(tx('rep.kind.day'))
    const charts = () => [...main().querySelectorAll('h2')]
    const chartOf = (title: string) => charts().find((h) => h.textContent === title)?.closest('.overflow-hidden') as HTMLElement
    await waitFor(() => expect(chartOf(tx('rep.sec.hours'))).toBeTruthy())
    const hourBars = chartOf(tx('rep.sec.hours')).querySelectorAll('[dir=ltr] > div')
    expect(hourBars.length).toBeGreaterThanOrEqual(13)
    // A month: day by day, with prev and next.
    await openTab(tx('rep.kind.month'))
    await waitFor(() => expect(chartOf(tx('rep.sec.days'))).toBeTruthy())
    expect(chartOf(tx('rep.sec.months'))).toBeFalsy()
    const monthTitle = main().querySelector('.truncate.text-\\[16px\\]')?.textContent
    fireEvent.click(screen.getByRole('button', { name: tx('rep.prev') }))
    await settle()
    await waitFor(() => expect(main().querySelector('.truncate.text-\\[16px\\]')?.textContent).not.toBe(monthTitle))
    check('reports › last month')
    // A year: month by month, with names that cannot be confused.
    await openTab(tx('rep.kind.year'))
    await waitFor(() => expect(chartOf(tx('rep.sec.months'))).toBeTruthy())
    expect(chartOf(tx('rep.sec.days'))).toBeFalsy()
    const yearChart = chartOf(tx('rep.sec.months')).textContent ?? ''
    const thisMonth = new Date().toISOString().slice(0, 7)
    expect(yearChart).toContain(monthLabel('fr', thisMonth))
    expect(monthLabel('fr', '2026-06')).toBe('juin')
    // Any period: a short one day by day, a long one month by month, a backwards one refused in words.
    await openTab(tx('rep.kind.range'))
    await waitFor(() => expect(chartOf(tx('rep.sec.days'))).toBeTruthy())
    const [from, to] = [...main().querySelectorAll<HTMLInputElement>('input[type=date]')]
    const end = to.value
    typeInto(from, `${Number(end.slice(0, 4)) - 1}${end.slice(4)}`)
    await settle()
    await waitFor(() => expect(chartOf(tx('rep.sec.months'))).toBeTruthy(), { timeout: 20_000 })
    check('reports › range › a year long')
    fireEvent.click(screen.getByRole('button', { name: tx('rep.prev') }))
    await settle()
    await waitFor(() => expect(chartOf(tx('rep.sec.months'))).toBeTruthy(), { timeout: 20_000 })
    typeInto(main().querySelectorAll<HTMLInputElement>('input[type=date]')[0], '2099-01-01')
    await settle()
    expect(mainText()).toContain(tx('rep.range_bad'))
    check('reports › range › backwards')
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

  it('hides the bar on "later" until the program is opened again, and keeps it to one line when narrow', async () => {
    const ctx = await api('my_context')
    const m = ctx.memberships[0]
    const session: Session = {
      ctx, m, org: m.org_id, name: 'x', register: null, demoUsers: null,
      can: (p) => m.permissions.includes(p), has: (x) => m.modules.includes(x),
      reload: async () => {}, go: () => {}, signOut: () => {},
    }
    sessionStorage.removeItem(LATER_KEY)
    const waiting = await api<any[]>('pending_reports', { p_org: org() })
    expect(waiting.length).toBeGreaterThan(1)            // more than one waits: "later" must not just show the next one
    const mount = () => render(<I18nProvider><ToastProvider><SessionContext.Provider value={session}><ReportsWatcher /></SessionContext.Provider></ToastProvider></I18nProvider>)
    const box = mount()
    const bar = within(box.container)
    await bar.findByRole('status', undefined, { timeout: 30_000 })
    // Each way of sending carries its name, so it can shrink to an icon in a narrow window.
    for (const name of [tx('rep.send_wa'), tx('rep.send_mail'), tx('watch.see'), tx('watch.later')]) {
      expect(bar.queryByRole('link', { name }) ?? bar.queryByRole('button', { name })).toBeTruthy()
    }
    expect(bar.getByText(tx('rep.send_wa')).className).toContain('max-sm:hidden')
    expect(box.container.querySelector('[role=status]')!.className).not.toMatch(/(^| )flex-wrap/)
    fireEvent.click(bar.getByRole('button', { name: tx('watch.later') }))
    expect(box.container.textContent).toBe('')
    document.dispatchEvent(new Event('visibilitychange'))
    await sleep(1500)
    expect(box.container.textContent).toBe('')
    box.unmount()
    // Another screen mounting it in the same run: still hidden.
    const again = mount()
    await sleep(1500)
    expect(again.container.textContent).toBe('')
    again.unmount()
    sessionStorage.removeItem(LATER_KEY)                 // the program opened again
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
    await bar().findByText(first.kind === 'day' ? new RegExp(`^(${tx('watch.ready.day')}|${tx('watch.ready_yesterday')})$`) : tx(`watch.ready.${first.kind}`), undefined, { timeout: 30_000 })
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
    // The closing hour lives here and says what it drives; the counts speak of reports, as the dashboard does.
    expect(mainText()).toContain(tx('rset.closing'))
    expect(mainText()).toContain(tx('rset.closing_hint'))
    const st = await api('report_settings', { p_org: org() })
    await waitFor(() => expect(mainText()).toContain(tx('rset.counts', { kept: st.kept, waiting: st.waiting })))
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
      // No stock value and no salaries: the charges say they leave them out.
      expect(mainText()).not.toContain(tx('rep.line.stock'))
      expect(mainText()).not.toContain(tx('rep.line.salaries'))
      expect(mainText()).toContain(tx('rep.line.charges_no_pay'))
    }
    for (const r of await api<any[]>('pending_reports', { p_org: org() })) {
      expect(r.figures.stock).toEqual({})
      expect(r.figures.headline).not.toHaveProperty('salaries')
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
    expect(mainText()).not.toContain(tx('stock.value'))
  }, 120_000)
})
