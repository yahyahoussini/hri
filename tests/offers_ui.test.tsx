// @vitest-environment jsdom
//
// The price list and the quotes, used by clicking on the real screens against the demo shop: the owner makes a
// gros price list with the products' pictures (prices and packs as the database says), in French then in Arabic
// for paper right to left; makes a quote with a price level per line, prints it, and cashes it at the till; a
// caissier cashes the demo's accepted quote, choosing between the quoted price and today's; and the refusals
// read as sentences.
import { beforeAll, describe, expect, it } from 'vitest'
import { addDays, localDay, paperMoney, pdfFromJpegs, quoteText, sheetText } from '../src/screens/offers/model'
import {
  api, check, enterAs, fireEvent, latestSale, mountApp, open, openTab, org, payButton, screen, settle, sleep, topDialog, tx, typeInto, typePin,
  waitFor, watchPage, within,
} from './ui_helpers'

watchPage()

const list = () => screen.getByTestId('price-list')
const preview = () => document.querySelector<HTMLElement>('[data-scroll="sheet"] [data-sheet="pricelist"]')!
const printCopy = () => document.querySelector<HTMLElement>('.offer-print [data-sheet]')
const card = (name: string) => [...preview().querySelectorAll<HTMLElement>('[data-card]')].find((c) => c.querySelector('[data-name]')?.textContent === name)!
const field = (el: HTMLElement, what: string) => [...el.querySelectorAll(`[data-${what}]`)].map((x) => x.textContent)
const product = async (name: string) => (await api<any[]>('list_products', { p_org: org(), p_include_inactive: false })).find((p) => p.name === name)
const tab = (name: string) => fireEvent.click(within(list()).getByRole('tab', { name }))
const totalShown = () => document.querySelector<HTMLElement>('main .text-\\[32px\\]')!.textContent ?? ''
const lastSale = async () => api('get_sale', { p_org: org(), p_sale_id: (await latestSale()).id })
const pay = async () => {
  fireEvent.click(payButton())
  fireEvent.click(within(topDialog()).getByRole('button', { name: tx('pay.confirm') }))
}
const nextCustomer = async () => {
  await screen.findByRole('button', { name: tx('till.next_customer') }, { timeout: 30_000 })
  fireEvent.click(screen.getByRole('button', { name: tx('till.next_customer') }))
  await settle()
}
const openQuotes = async () => {
  await open('tickets')
  await openTab(tx('offer.tab_quotes'))
}
const quoteRow = (number: string) => document.querySelector<HTMLElement>(`main tr[data-quote="${number}"]`)!
const rowOf = (customer: string, state: string) => [...document.querySelectorAll<HTMLElement>('main tr[data-quote]')]
  .find((r) => r.textContent?.includes(customer) && r.textContent?.includes(tx(`offer.state.${state}`)))!

describe('the price list, as the owner', () => {
  beforeAll(async () => {
    (window as unknown as { print: () => void }).print = () => {}
    mountApp()
    await enterAs('owner')
  }, 180_000)

  it('makes the gros list with the pictures, each card at the price the database gives', async () => {
    await open('stock')
    await openTab(tx('offer.tab_pricelist'))
    check('Stock › Liste de prix')
    tab(tx('level.gros'))
    await settle()
    const gros = await api('price_list', { p_org: org(), p_options: { level: 'gros' } })
    await waitFor(() => expect(preview().querySelector('[data-level]')?.textContent).toContain(tx('level.gros')))
    expect(preview().querySelectorAll('[data-card]').length).toBe(gros.products.length)
    // Every card: the gros price, the quantity it starts from and each pack's gros price, as the database says.
    for (const p of gros.products) {
      const c = card(p.name)
      expect(c.querySelector('[data-price]')?.textContent, p.name).toBe(paperMoney('fr', p.price))
      for (const [i, k] of (p.packs as any[]).entries()) expect(field(c, 'pack')[i], p.name).toBe(`${k.label} : ${paperMoney('fr', k.price)}`)
    }
    const sugar = card('Sucre pain 2 kg')
    expect(sugar.querySelector('[data-price]')?.textContent).toBe('13,00 DH')
    expect(field(sugar, 'from')).toEqual(['dès 12'])
    expect(field(sugar, 'pack')).toEqual(['Carton ×12 : 154,00 DH'])
    // The demo's drawings are on the cards.
    await waitFor(() => expect(sugar.querySelector('img[data-picture]')?.getAttribute('data-picture')).toBe(gros.products.find((p: any) => p.name === 'Sucre pain 2 kg').id), { timeout: 20_000 })
    expect(preview().querySelectorAll('img[data-picture]').length).toBeGreaterThan(10)
    // Pictures off: no picture, the same prices.
    fireEvent.click(within(list()).getByRole('switch', { name: tx('offer.with_pictures') }))
    expect(preview().querySelectorAll('img[data-picture]').length).toBe(0)
    fireEvent.click(within(list()).getByRole('switch', { name: tx('offer.with_pictures') }))
    expect(preview().querySelectorAll('img[data-picture]').length).toBeGreaterThan(10)
  }, 90_000)

  it('shows the cheaper steps on the demi-gros list, and names the customer and the date', async () => {
    tab(tx('level.demi_gros'))
    await settle()
    await waitFor(() => expect(card('Sucre pain 2 kg').querySelector('[data-price]')?.textContent).toBe('13,50 DH'))
    expect(field(card('Sucre pain 2 kg'), 'step')).toEqual(['Gros dès 12 : 13,00 DH'])
    typeInto(within(list()).getByLabelText(tx('offer.customer_name')), 'Café Atlas')
    expect(preview().querySelector('[data-customer]')?.textContent).toBe('Pour : Café Atlas')
    expect(preview().querySelector('[data-shop]')?.textContent).toBe('Hri Al Baraka')
    expect(preview().querySelector('[data-valid]')?.textContent).toMatch(/^Prix valables le \d{2}\/\d{2}\/\d{4}$/)
    tab(tx('level.gros'))
    await settle()
  }, 60_000)

  it('prints alone on A4 and gives WhatsApp a short text when the phone cannot share a file', async () => {
    expect(document.documentElement.classList.contains('hri-print-offer')).toBe(true)
    expect(printCopy()?.closest('.offer-print')?.parentElement).toBe(document.body)
    expect(printCopy()?.querySelectorAll('[data-card]').length).toBe(preview().querySelectorAll('[data-card]').length)
    fireEvent.click(within(list()).getByRole('button', { name: tx('offer.print_list') }))
    const link = screen.getByTestId('price-list-wa') as HTMLAnchorElement
    expect(link.href.startsWith('https://wa.me/?text=')).toBe(true)
    expect(link.href.length).toBeLessThan(3600)
    const text = decodeURIComponent(link.href.slice('https://wa.me/?text='.length))
    expect(text).toContain('*Hri Al Baraka*')
    expect(text).toContain('• Sucre pain 2 kg : 13,00 DH (dès 12) — Carton ×12 : 154,00 DH')
    expect(list().textContent).toContain(tx('offer.pdf_advice'))
  }, 60_000)

  it('writes the list in Arabic, right to left, for paper too', async () => {
    tab('العربية')
    await settle()
    for (const sheet of [preview(), printCopy()!]) {
      expect(sheet.getAttribute('dir')).toBe('rtl')
      expect(sheet.querySelector('[data-level]')?.textContent).toBe('ثمن الجملة')
    }
    const sugar = [...preview().querySelectorAll<HTMLElement>('[data-card]')].find((c) => c.querySelector('[data-name]')?.textContent === 'قالب السكر 2 كغ')!
    expect(sugar.querySelector('[data-price]')?.textContent).toBe('13,00 درهم')
    expect(field(sugar, 'pack')).toEqual(['كرطونة ×12: 154,00 درهم'])
    expect(field(sugar, 'from')).toEqual(['ابتداءً من 12'])
    // Both languages: the French name with the Arabic one under it.
    tab(tx('offer.lang_both'))
    await settle()
    expect(card('Sucre pain 2 kg').querySelector('[data-name-ar]')?.textContent).toBe('قالب السكر 2 كغ')
    expect(preview().getAttribute('dir')).toBe('ltr')
    tab('Français')
    check('Stock › Liste de prix › Gros')
  }, 60_000)

  it('leaves the print alone once the reader leaves the list', async () => {
    await openTab(tx('stock.tab_products'))
    expect(document.documentElement.classList.contains('hri-print-offer')).toBe(false)
    expect(printCopy()).toBeNull()
  })
})

let made = ''
describe('a quote, as the owner', () => {
  it('makes a quote with a price level per line and shows the totals on its paper', async () => {
    await openQuotes()
    check('Tickets › Devis')
    fireEvent.click(screen.getByRole('button', { name: tx('offer.new') }))
    await settle()
    const ed = () => screen.getByTestId('quote-editor')
    typeInto(within(ed()).getByLabelText(tx('offer.customer_search')), 'Anfa')
    fireEvent.click(await within(ed()).findByRole('button', { name: 'Supérette Anfa' }, { timeout: 20_000 }))
    const add = async (name: string) => {
      typeInto(within(ed()).getByLabelText(tx('offer.add_product')), name.slice(0, 6))
      fireEvent.click(within(ed()).getByRole('button', { name: `+ ${name}` }))
      await sleep(10)
    }
    const line = (name: string) => ed().querySelector<HTMLElement>(`[data-quote-line="${name}"]`)!
    await add('Thé vert 200 g')
    await add('Huile de table 1 L')
    await add('Farine 5 kg')
    // Each line starts at the customer's own price (gros for this customer).
    const lit = (name: string) => within(line(name)).getAllByRole('radio').filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.getAttribute('data-level'))
    expect(['Thé vert 200 g', 'Huile de table 1 L', 'Farine 5 kg'].map(lit)).toEqual([['gros'], ['gros'], ['gros']])
    typeInto(within(line('Thé vert 200 g')).getByLabelText(tx('stock.qty')), '8')
    const oil = await product('Huile de table 1 L')
    fireEvent.change(within(line('Huile de table 1 L')).getByLabelText(tx('offer.pack')), { target: { value: oil.packagings[0].id } })
    typeInto(within(line('Huile de table 1 L')).getByLabelText(tx('stock.qty')), '2')
    typeInto(within(line('Farine 5 kg')).getByLabelText(tx('stock.qty')), '3')
    fireEvent.click(within(line('Farine 5 kg')).getByRole('radio', { name: tx('level.demi_gros') }))
    expect(lit('Farine 5 kg')).toEqual(['demi_gros'])
    expect(line('Thé vert 200 g').querySelector('[data-line-total]')?.textContent).toContain('116,00')
    expect(line('Huile de table 1 L').querySelector('[data-line-total]')?.textContent).toContain('428,00')
    expect(line('Farine 5 kg').querySelector('[data-line-total]')?.textContent).toContain('93,00')
    typeInto(within(ed()).getByLabelText(tx('ticket.discount')), '5')
    expect(screen.getByTestId('quote-editor-total').textContent).toContain('632,00')
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('offer.save') }))
    await waitFor(() => expect(topDialog().querySelector('[data-sheet="quote"] [data-number]')?.textContent).toMatch(/^DV-\d{4}-\d{4}$/), { timeout: 30_000 })
    await settle()
    const paper = topDialog().querySelector<HTMLElement>('[data-sheet="quote"]')!
    made = paper.querySelector('[data-number]')!.textContent!
    expect(paper.querySelector('[data-customer]')?.textContent).toBe('Supérette Anfa')
    expect([...paper.querySelectorAll('[data-line] [data-level]')].map((x) => x.textContent)).toEqual([tx('level.gros'), tx('level.gros'), tx('level.demi_gros')])
    const totals = paper.querySelector('[data-totals]')!.textContent!
    expect(totals).toContain('637,00')
    expect(totals).toContain('632,00')
    // The shop's VAT lines, as on an invoice (tea at 20 %, oil and flour at 10 %).
    expect(paper.querySelectorAll('[data-vat] tbody tr').length).toBe(2)
    expect(paper.querySelector('[data-until]')?.textContent).toContain(addDays(localDay(), 15).split('-').reverse().join('/'))
    // The printer gets the same paper, under <body>, while the quote is open.
    expect(printCopy()?.querySelector('[data-totals]')?.textContent).toBe(totals)
    expect(document.documentElement.classList.contains('hri-print-offer')).toBe(true)
    const wa = within(topDialog()).getByTestId('quote-wa') as HTMLAnchorElement
    expect(wa.href.startsWith('https://wa.me/212522361022?text=')).toBe(true)
    expect(decodeURIComponent(wa.href.split('?text=')[1])).toContain('*Total TTC : 632,00 DH*')
    check('Tickets › Devis › new quote')
  }, 120_000)

  it('turns the accepted quote into the till’s ticket, line by line at its level, and marks it sold', async () => {
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('offer.mark_accepted') }))
    await settle()
    await waitFor(() => expect(topDialog().textContent).toContain(tx('offer.state.accepted')))
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('offer.to_sale') }))
    await settle()
    expect(screen.getByTestId('quote-transform').querySelectorAll('[data-transform-line]').length).toBe(3)
    expect(screen.getByTestId('quote-transform').querySelector('[role=radiogroup]')).toBeNull()   // no price changed
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('offer.to_till') }))
    await settle()
    await waitFor(() => expect(screen.getByTestId('till-quote').textContent).toContain(made))
    expect(document.documentElement.classList.contains('hri-print-offer')).toBe(false)
    expect(totalShown()).toContain('632,00')
    expect(document.querySelector('main')!.textContent).toContain('Supérette Anfa')
    await pay()
    await nextCustomer()
    const sale = await lastSale()
    expect(Number(sale.total)).toBe(632)
    const sold = Object.fromEntries(sale.lines.map((l: any) => [l.label, [Number(l.qty), Number(l.unit_price)]]))
    expect(sold).toEqual({ 'Thé vert 200 g': [8, 14.5], 'Huile de table 1 L · Carton ×12': [2, 214], 'Farine 5 kg': [3, 31] })
    expect(sale.note).toContain(made)
    const q = (await api<any[]>('list_quotes', { p_org: org(), p_filter: { q: made } }))[0]
    expect(q).toMatchObject({ state: 'sold', sale_code: sale.ticket_code })
    expect(screen.queryByTestId('till-quote')).toBeNull()
  }, 120_000)

  it('says in plain words why a quote cannot be saved or sold', async () => {
    const tea = await product('Thé vert 200 g')
    const fresh = await api('save_quote', { p_org: org(), p_quote: { client_uuid: crypto.randomUUID(), customer_name: 'Restaurant Zitoun', customer_phone: '0661 00 00 01', lines: [{ product_id: tea.id, qty: 3 }] } })
    const number: string = fresh.number
    await openQuotes()
    // A validity date in the past.
    fireEvent.click(quoteRow(number))
    await settle()
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('offer.edit') }))
    await settle()
    typeInto(within(topDialog()).getByLabelText(tx('offer.valid_until_field')), addDays(localDay(), -3))
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('offer.save') }))
    expect(await screen.findByText(tx('err.quote_date_past'), undefined, { timeout: 20_000 })).toBeTruthy()
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('common.cancel') }))
    await settle()
    // The customer refuses it while it is open on this screen: selling it is refused, with its number.
    fireEvent.click(quoteRow(number))
    await settle()
    await api('set_quote_status', { p_org: org(), p_quote: fresh.id, p_status: 'refused' })
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('offer.to_sale') }))
    await settle()
    expect(topDialog().textContent).toContain(tx('err.quote_refused', { number }))
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('common.cancel') }))
    await settle()
    // And the quote already sold offers no sale again.
    await openQuotes()
    fireEvent.click(quoteRow(made))
    await settle()
    expect(within(topDialog()).queryByRole('button', { name: tx('offer.to_sale') })).toBeNull()
    expect(topDialog().textContent).toContain(tx('offer.state.sold'))
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await settle()
  }, 120_000)
})

describe('a quote, as the caissier', () => {
  let amal = ''
  beforeAll(async () => {
    // Since the demo's quote to Épicerie Al Amal, the semolina's demi-gros price went up.
    const p = await product('Semoule fine 1 kg')
    await api('upsert_product', { p_org: org(), p_product: { ...p, price_demi_gros: 9 } })
    amal = (await api<any[]>('list_quotes', { p_org: org(), p_filter: { state: 'accepted' } })).find((q) => q.customer_name === 'Épicerie Al Amal').number
    await enterAs('caissier')
  }, 180_000)

  it('sees the price list at the retail price only', async () => {
    await open('stock')
    await openTab(tx('offer.tab_pricelist'))
    expect(within(list()).queryByRole('tab', { name: tx('level.gros') })).toBeNull()
    expect(list().textContent).toContain(tx('offer.detail_only'))
    await waitFor(() => expect(card('Sucre pain 2 kg').querySelector('[data-price]')?.textContent).toBe('14,00 DH'))
    check('caissier › Liste de prix')
  }, 60_000)

  it('waits for the customer’s yes on a sent quote, and cashes the accepted one, keeping the quoted price with a manager’s code', async () => {
    await openQuotes()
    fireEvent.click(rowOf('Supérette Anfa', 'sent'))
    await settle()
    expect(within(topDialog()).queryByRole('button', { name: tx('offer.to_sale') })).toBeNull()
    expect(within(topDialog()).queryByRole('button', { name: tx('offer.edit') })).toBeNull()
    fireEvent.click(within(topDialog()).getByLabelText('×'))
    await settle()
    fireEvent.click(quoteRow(amal))
    await settle()
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('offer.to_sale') }))
    await settle()
    const box = screen.getByTestId('quote-transform')
    expect(box.textContent).toContain(tx('offer.prices_changed'))
    const semolina = box.querySelector<HTMLElement>('[data-transform-line="Semoule fine 1 kg"]')!
    const keep = semolina.querySelector<HTMLElement>('[data-keep="quoted"]')!, today = semolina.querySelector<HTMLElement>('[data-keep="today"]')!
    expect(keep.getAttribute('aria-checked')).toBe('true')
    expect(keep.textContent).toMatch(/^Garder 8,50\sDH$/)
    expect(today.textContent).toMatch(/^Prix du jour 9,00\sDH$/)
    expect(box.textContent).toContain(tx('offer.keep_needs_pin'))
    fireEvent.click(within(topDialog()).getByRole('button', { name: tx('offer.to_till') }))
    await settle()
    await waitFor(() => expect(screen.getByTestId('till-quote').textContent).toContain(amal))
    await pay()
    // Keeping a price other than today's is a price change: a manager's code.
    await screen.findByText(tx('approval.title'), undefined, { timeout: 30_000 })
    const ask = topDialog()
    expect(ask.textContent).toContain(tx('perm.sales.price_override'))
    fireEvent.click(await within(ask).findByText('Salma Bennani'))
    await typePin('2222')
    await nextCustomer()
    const sale = await lastSale()
    const sold = Object.fromEntries(sale.lines.map((l: any) => [l.label, [Number(l.qty), Number(l.unit_price)]]))
    expect(sold).toEqual({ 'Lait UHT 1 L · Pack ×12': [6, 83], 'Sardines à l’huile 125 g': [48, 6], 'Semoule fine 1 kg': [10, 8.5] })
    expect(Number(sale.discount_total)).toBe(10)
    const q = (await api<any[]>('list_quotes', { p_org: org(), p_filter: { q: amal } }))[0]
    expect(q).toMatchObject({ state: 'sold', sale_code: sale.ticket_code })
    // The same quote cannot be cashed twice.
    await expect(api('quote_for_till', { p_org: org(), p_quote: q.id })).rejects.toMatchObject({ code: 'quote_already_sold' })
  }, 120_000)
})

describe('the texts and the file of the offers', () => {
  it('cuts the WhatsApp text to fit and says how many products are left', () => {
    const cards = Array.from({ length: 400 }, (_, i) => ({ id: String(i), name: `Produit ${i}`, name2: null, price: '10,00 DH', per: '/ pièce', from: null, steps: [], packs: [], family: '' }))
    const sheet = { dir: 'ltr' as const, lang: 'fr' as const, shop: 'Hri', contact: '', title: 'Liste de prix', level: 'Prix Gros', levelMain: 'Prix Gros', customer: null, dateLine: 'Le 01/01/2027', validLine: 'Prix valables le 01/01/2027', cards }
    const text = sheetText(sheet)
    expect(encodeURIComponent(text).length).toBeLessThanOrEqual(3500)
    expect(text).toMatch(/… et \d+ autres produits : demandez la liste complète\./)
    expect(text.endsWith('Prix valables le 01/01/2027')).toBe(true)
  })

  it('writes a quote for WhatsApp in Arabic', () => {
    const text = quoteText({ number: 'DV-2027-0001', seller: { name: 'Hri' }, customer: { name: 'Anfa' }, lines: [{ label: 'Thé', label_ar: 'أتاي', qty: 2, price_level: 'gros', line_total: 29 }], discount: 0, total: 29, valid_until: '2027-01-15' }, 'ar')
    expect(text).toContain('2 × أتاي (الجملة): 29,00 درهم')
    expect(text).toContain('صالح إلى غاية 15/01/2027')
  })

  it('makes a PDF a reader can open: one A4 page per picture, with its table of places', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])
    const pdf = pdfFromJpegs([{ bytes: jpeg, w: 10, h: 14 }, { bytes: jpeg, w: 10, h: 14 }])
    const text = new TextDecoder('latin1').decode(pdf)
    expect(text.startsWith('%PDF-1.4')).toBe(true)
    expect(text).toContain('/Count 2')
    const xref = Number(/startxref\n(\d+)/.exec(text)![1])
    expect(text.slice(xref, xref + 4)).toBe('xref')
    // Each object starts where the table says.
    const offsets = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]))
    expect(offsets).toHaveLength(8)
    offsets.forEach((at, i) => expect(text.slice(at, at + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`))
  })
})
