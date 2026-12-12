// @vitest-environment jsdom
//
// Tabs and tables on a phone: a row of tabs wider than the window must scroll sideways
// inside its own box (with the chosen tab brought into view), never make the whole page
// scroll and cut the last tab off. jsdom has no layout engine, so the widths are faked.
import { useState } from 'react'
import { beforeAll, describe, expect, it } from 'vitest'
import { Seg } from '../src/ui/kit'
import { cleanup, enterAs, fireEvent, mountApp, open, render, screen, settle, tx, watchPage } from './ui_helpers'

watchPage()

/** Gives a tab row the layout of a box `width` px wide holding tabs `tab` px wide each, left to right. */
function fakeLayout(box: HTMLElement, width: number, tab: number) {
  const tabs = [...box.querySelectorAll<HTMLElement>('[role=tab]')]
  let scroll = 0
  Object.defineProperty(box, 'clientWidth', { configurable: true, get: () => width })
  Object.defineProperty(box, 'scrollWidth', { configurable: true, get: () => Math.max(width, tabs.length * tab) })
  Object.defineProperty(box, 'scrollLeft', { configurable: true, get: () => scroll, set: (v: number) => { scroll = Math.max(0, Math.min(v, tabs.length * tab - width)) } })
  box.getBoundingClientRect = () => ({ left: 0, right: width, top: 0, bottom: 30, width, height: 30, x: 0, y: 0, toJSON: () => ({}) })
  tabs.forEach((el, i) => {
    el.getBoundingClientRect = () => {
      const left = i * tab - scroll
      return { left, right: left + tab, top: 0, bottom: 30, width: tab, height: 30, x: left, y: 0, toJSON: () => ({}) }
    }
  })
  return { tabs, scroll: () => scroll }
}

function Tabs({ start = 'a' }: { start?: string }) {
  const [v, setV] = useState(start)
  return <Seg value={v} onChange={setV} options={['a', 'b', 'c', 'd', 'e'].map((x) => ({ value: x, label: `Tab ${x}` }))} />
}

describe('the kit’s tabs', () => {
  it('scroll inside their own box and bring the chosen tab into view', () => {
    render(<Tabs />)
    const box = screen.getByRole('tablist')
    // The row may not be wider than what holds it, and scrolls itself; tabs never wrap or shrink.
    for (const c of ['max-w-full', 'overflow-x-auto', 'inline-flex']) expect(box.className).toContain(c)
    for (const tab of screen.getAllByRole('tab')) expect(tab.className).toMatch(/shrink-0.*whitespace-nowrap|whitespace-nowrap.*shrink-0/)
    const { tabs, scroll } = fakeLayout(box, 300, 120)   // five tabs of 120 px in a 300 px box
    fireEvent.click(tabs[4])
    expect(scroll()).toBeGreaterThan(0)
    const r = tabs[4].getBoundingClientRect()
    expect(r.right).toBeLessThanOrEqual(300)
    expect(r.left).toBeGreaterThanOrEqual(0)
    fireEvent.click(tabs[0])                               // back to the first: it comes back into view
    expect(tabs[0].getBoundingClientRect().left).toBeGreaterThanOrEqual(0)
    cleanup()
  })

  it('do not move when everything fits', () => {
    render(<Tabs />)
    const box = screen.getByRole('tablist')
    const { tabs, scroll } = fakeLayout(box, 800, 120)
    fireEvent.click(tabs[4])
    expect(scroll()).toBe(0)
    cleanup()
  })
})

describe('the screens on a phone', () => {
  beforeAll(async () => { mountApp(); await enterAs('owner') }, 180_000)

  it('keeps the Stock tabs and the page head inside the window', async () => {
    await open('stock')
    await settle()
    const head = document.querySelector('h1')!.closest('div.mb-5')!
    const tablist = head.querySelector<HTMLElement>('[role=tablist]')!
    expect(tablist).toBeTruthy()
    expect(tablist.className).toContain('overflow-x-auto')
    // The box that holds the page's actions may shrink below its content, so the tabs scroll instead of the page.
    expect(tablist.closest('.min-w-0')).toBeTruthy()
  })

  it('scrolls the Team tables inside their own box', async () => {
    await open('team')
    await settle()
    fireEvent.click(screen.getByRole('tab', { name: tx('team.tab_rights') }))
    await settle()
    const table = await screen.findByRole('table')
    expect(table.parentElement!.className).toContain('overflow-x-auto')
    fireEvent.click(screen.getByRole('tab', { name: tx('team.tab_journal') }))
    await settle()
    const journal = await screen.findByRole('table')
    expect(journal.parentElement!.className).toContain('overflow-x-auto')
    // Amounts in the journal read as money in the page's language (5,50 DH; 1.260,00 DH in Morocco's French), never as a raw number (5.5).
    expect(journal.textContent).toMatch(/\d,\d\d\s?DH/)
    const raw = [...journal.querySelectorAll("td")].map((c) => c.textContent!).filter((x) => /(?<![\d.])\d+\.\d+(?![\d.,])/.test(x)); expect(raw).toEqual([])
  })
})
