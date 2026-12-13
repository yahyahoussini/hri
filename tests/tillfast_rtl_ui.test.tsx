// @vitest-environment jsdom
//
// The drawer's counting grid in Arabic: the page reads from right to left, the words are Arabic, the amounts keep
// Latin digits, the − and + keys keep their places (− on the left, + on the right, as on the ticket's lines), the
// grid uses only start/end sides (never left/right), and the total still adds up.
import { useState } from 'react'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, within } from '@testing-library/react'
import { I18nProvider, translate } from '../src/lib/i18n'
import { CountBlock, CountGrid, GapLine, countTotal, type Counts } from '../src/screens/till/CountDrawer'

const ar = (k: string, v?: Record<string, string | number>) => translate('ar', k, v)!

function Harness() {
  const [counts, setCounts] = useState<Counts>({})
  return <div>
    <CountGrid counts={counts} onChange={setCounts} />
    <span data-testid="total">{countTotal(counts)}</span>
    <GapLine counted={countTotal(counts)} expected={250} />
  </div>
}

beforeAll(() => { localStorage.setItem('hri.lang', 'ar') })
afterAll(() => { cleanup(); localStorage.removeItem('hri.lang') })

describe('the counting grid in Arabic', () => {
  it('reads right to left with Arabic words and Latin figures, and counts', () => {
    const { container } = render(<I18nProvider><Harness /></I18nProvider>)
    expect(document.documentElement.dir).toBe('rtl')
    const grid = within(container).getByTestId('count-grid')
    expect(grid.textContent).toContain(ar('tillfast.notes'))
    expect(grid.textContent).toContain(ar('tillfast.coins'))
    expect(grid.textContent).toContain(ar('tillfast.note_or_coin'))
    const rows = [...grid.querySelectorAll<HTMLElement>('[data-coin]')]
    expect(rows.map((r) => r.dataset.coin)).toEqual(['200', '100', '50', '20', '10', '5', '2', '1', '0.5', '0.2', '0.1', '0.05'])
    // The name of each note or coin: Latin digits, the Arabic unit, kept left to right.
    const name = rows[0].querySelector<HTMLElement>('[dir=ltr]')!
    expect(name.textContent).toBe('200 درهم')
    expect(rows[8].querySelector('[dir=ltr]')!.textContent).toBe('0,50 درهم')
    // − then the count then +, in that order, in a left-to-right box, whatever the page's direction.
    for (const r of rows) {
      const stepper = r.querySelector<HTMLElement>('[data-stepper]')!
      expect(stepper.getAttribute('dir')).toBe('ltr')
      const kids = [...stepper.children]
      expect(kids.map((k) => k.tagName)).toEqual(['BUTTON', 'INPUT', 'BUTTON'])
      expect(kids[0].getAttribute('aria-label')).toBe(ar('tillfast.one_less', { value: r.querySelector('[dir=ltr]')!.textContent! }))
      expect(kids[2].getAttribute('aria-label')).toBe(ar('tillfast.one_more', { value: r.querySelector('[dir=ltr]')!.textContent! }))
    }
    // Only logical sides: a left or right class would put things on the wrong side in Arabic.
    const classes = [...grid.querySelectorAll('[class]')].flatMap((e) => [...e.classList])
    expect(classes.filter((c) => /^(ml|mr|pl|pr|left|right|text-left|text-right|rounded-l|rounded-r|border-l|border-r)(-|$)/.test(c))).toEqual([])
    expect(classes).toContain('text-end')
    // Counting works the same: 1 × 200 + 2 × 20 + 3 × 0,50 = 241,50, so 8,50 short of 250.
    fireEvent.click(within(rows[0]).getByRole('button', { name: ar('tillfast.one_more', { value: '200 درهم' }) }))
    fireEvent.change(within(rows[3]).getByRole('textbox'), { target: { value: '2' } })
    fireEvent.change(within(rows[8]).getByRole('textbox'), { target: { value: '3' } })
    expect(within(container).getByTestId('total').textContent).toBe('241.5')
    expect(within(container).getByTestId('count-gap').textContent).toBe(ar('tillfast.short', { amount: `${new Intl.NumberFormat('fr-MA', { minimumFractionDigits: 2 }).format(8.5)} درهم` }))
    // A typed count keeps only digits.
    fireEvent.change(within(rows[8]).getByRole('textbox'), { target: { value: '٣a3' } })
    expect((within(rows[8]).getByRole('textbox') as HTMLInputElement).value).toBe('3')
    cleanup()
  })

  it('shows a closed day’s count in Arabic', () => {
    const { container } = render(<I18nProvider>
      <CountBlock count={{ by_note: true, counted: 240.5, keep: 200, deposit: 40.5, lines: [{ value: 200, count: 1, amount: 200 }, { value: 0.5, count: 1, amount: 0.5 }, { value: 20, count: 2, amount: 40 }] }} />
    </I18nProvider>)
    const text = container.textContent!
    expect(text).toContain(ar('tillfast.count_title'))
    expect(text).toContain('1 × 200 درهم')
    expect(text).toContain(ar('tillfast.keep'))
    expect(text).toContain(ar('tillfast.deposit'))
    expect(container.querySelector('[dir=ltr]')).not.toBeNull()
    cleanup()
  })
})
