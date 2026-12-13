// @vitest-environment jsdom
//
// Pictures of products, by clicking on the real screens against the demo shop: the till's tiles show
// them and the switch hides them, the product form takes a picture from a file, shows it, keeps it with
// the product and removes it, a file that is no image is refused in plain words, and the lists of
// products and stock show a small picture beside each name. What a picture LOOKS like is not checked
// here (no layout engine), and the camera cannot be opened in this test page.
import { beforeAll, describe, expect, it } from 'vitest'
import { HriError } from '../src/lib/api'
import { activeBook, pictureTools, type Picture } from '../src/lib/pictures'
import {
  api, check, closeDialogs, dialogs, enterAs, fireEvent, mountApp, open, openTab, org, screen, settle, sleep, tap, topDialog, tx, typeInto,
  waitFor, watchPage, within,
} from './ui_helpers'

watchPage()

const png = (fill: number): Picture => {
  const bytes = new Uint8Array(new ArrayBuffer(48))
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  bytes.fill(fill, 8)
  return { type: 'image/png', w: 320, h: 240, at: '2026-12-13T09:00:00.000Z', bytes }
}
const file = (name = 'photo.jpg', type = 'image/jpeg') => new File([new Uint8Array([1, 2, 3])], name, { type })
const products = () => api<any[]>('list_products', { p_org: org(), p_search: null, p_include_inactive: false })
const byName = async (name: string) => (await products()).find((p) => p.name === name)
const tiles = () => [...document.querySelectorAll<HTMLElement>('main [data-tile]')]
const row = (name: string) => {
  const tr = [...document.querySelectorAll<HTMLElement>('main tbody tr')].find((r) => r.textContent?.includes(name))
  if (!tr) throw new Error(`"${name}" is not in the list`)
  return tr
}
const ticketLines = () => [...document.querySelectorAll('main ul.divide-y > li')]
// Hands the form a file the way a file dialog does, with the shrinking step replaced: no canvas here.
const choose = (d: HTMLElement, made: Picture | Error) => {
  pictureTools.prepare = async () => { if (made instanceof Error) throw made; return made }
  fireEvent.change(within(d).getByTestId('picture-file'), { target: { files: [file()] } })
}
const realPrepare = pictureTools.prepare

describe('the till shows the pictures', () => {
  beforeAll(async () => { mountApp(); await enterAs('caissier') }, 180_000)

  it('puts a picture on each tile that has one, a quiet mark on the others, and a tile still adds its product', async () => {
    await open('till')
    await waitFor(() => expect(document.querySelectorAll('main [data-tile] img[data-picture]').length).toBeGreaterThan(5), { timeout: 20_000 })
    expect(tiles().length).toBeGreaterThan(5)
    for (const tile of tiles()) expect(tile.querySelector('[data-tile-picture]'), tile.textContent ?? '').not.toBeNull()   // every tile keeps the same height
    const sugar = tiles().find((b) => b.textContent?.startsWith('Sucre pain 2 kg'))!
    const img = sugar.querySelector<HTMLImageElement>('img[data-picture]')!
    expect(img.getAttribute('src')).toMatch(/^(blob:|data:image\/svg\+xml)/)
    expect(img.getAttribute('data-picture')).toBe((await byName('Sucre pain 2 kg')).id)
    tap('Sucre pain 2 kg')
    await sleep(30)
    expect(ticketLines()).toHaveLength(1)
    expect(ticketLines()[0].querySelector('img')).toBeNull()        // the ticket stays a list of words and numbers
    check('till › pictures')
  }, 60_000)

  it('hides them in one tap for a shop that prefers the plain tiles, on this device, and brings them back', async () => {
    const sw = screen.getByTestId('till-pictures')
    expect(sw.getAttribute('aria-pressed')).toBe('true')
    expect(sw.getAttribute('aria-label')).toBe(tx('pic.till_on'))
    fireEvent.click(sw)
    await sleep(30)
    expect(document.querySelectorAll('main [data-tile-picture]')).toHaveLength(0)
    expect(document.querySelectorAll('main [data-tile] img')).toHaveLength(0)
    expect(screen.getByTestId('till-pictures').getAttribute('aria-label')).toBe(tx('pic.till_off'))
    expect(localStorage.getItem('hri.device.till_pictures')).toBe('0')
    tap('Huile de table 1 L')                                         // the plain tiles work as before
    await sleep(30)
    expect(ticketLines()).toHaveLength(2)
    fireEvent.click(screen.getByTestId('till-pictures'))
    await waitFor(() => expect(document.querySelectorAll('main [data-tile] img[data-picture]').length).toBeGreaterThan(5))
    check('till › pictures back')
  }, 60_000)
})

describe('the product form puts a picture on a product', () => {
  beforeAll(async () => { await enterAs('owner') }, 180_000)

  it('shows a small picture beside each product, and finds the products that have none yet', async () => {
    await open('stock')
    await openTab(tx('stock.tab_products'))
    await waitFor(() => expect(document.querySelectorAll('main tbody [data-thumb] img[data-picture]').length).toBeGreaterThan(5), { timeout: 20_000 })
    const all = document.querySelectorAll('main tbody tr').length
    expect(document.querySelectorAll('main tbody [data-thumb]')).toHaveLength(all)
    expect(row('Riz 1 kg').querySelector('[data-thumb] img')).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: tx('pic.only_without') }))
    await sleep(30)
    const left = [...document.querySelectorAll('main tbody tr')].map((r) => r.textContent ?? '')
    expect(left.length).toBeLessThan(all)
    expect(left.some((x) => x.includes('Riz 1 kg'))).toBe(true)
    expect(left.some((x) => x.includes('Sucre pain 2 kg'))).toBe(false)
    check('stock › products without a picture')
  }, 60_000)

  it('takes a chosen image, shows it before saving, and keeps it with the product', async () => {
    const rice = await byName('Riz 1 kg')
    expect(activeBook().has(rice.id)).toBe(false)
    fireEvent.click(row('Riz 1 kg'))
    await settle()
    const d = topDialog()
    const field = within(d).getByTestId('picture-field')
    expect(within(field).queryByTestId('picture-preview')).toBeNull()
    expect(within(field).queryByRole('button', { name: tx('pic.remove') })).toBeNull()
    expect(within(d).getByTestId('picture-file').getAttribute('accept')).toBe('image/*')
    expect(within(d).getByTestId('picture-shot').getAttribute('capture')).toBe('environment')
    choose(d, png(7))
    const shown = await within(d).findByTestId('picture-preview')
    expect(shown.getAttribute('src')).toMatch(/^(blob:|data:image\/png)/)
    expect(activeBook().has(rice.id)).toBe(false)                     // nothing is kept until the form is saved
    fireEvent.click(within(d).getByRole('button', { name: tx('common.save') }))
    await settle()
    expect(dialogs()).toHaveLength(0)
    await waitFor(() => expect(activeBook().has(rice.id)).toBe(true))
    expect([...(await activeBook().get(rice.id))!.bytes].at(-1)).toBe(7)
    // It has a picture now: it leaves the list of those without.
    await waitFor(() => expect([...document.querySelectorAll('main tbody tr')].some((r) => r.textContent?.includes('Riz 1 kg'))).toBe(false))
    fireEvent.click(screen.getByRole('switch', { name: tx('pic.only_without') }))
    await waitFor(() => expect(row('Riz 1 kg').querySelector('[data-thumb] img[data-picture]')).not.toBeNull())
    check('stock › product with its new picture')
  }, 60_000)

  it('leaves the picture alone when the form is closed without saving, and when only a price changes', async () => {
    const rice = await byName('Riz 1 kg')
    fireEvent.click(row('Riz 1 kg'))
    await settle()
    let d = topDialog()
    await within(d).findByTestId('picture-preview')                   // the saved picture shows in the form
    choose(d, png(9))
    await waitFor(() => expect(within(d).getByTestId('picture-preview').getAttribute('src')).toMatch(/^(blob:|data:image\/png)/))
    await closeDialogs()
    expect([...(await activeBook().get(rice.id))!.bytes].at(-1)).toBe(7)
    fireEvent.click(row('Riz 1 kg'))
    await settle()
    d = topDialog()
    // The price's label also carries its margin here, so it is found by how it starts.
    typeInto(within(d).getAllByLabelText(new RegExp(`^${tx('level.detail')}`))[0], '15,50')
    fireEvent.click(within(d).getByRole('button', { name: tx('common.save') }))
    await settle()
    expect(dialogs()).toHaveLength(0)
    expect(Number((await byName('Riz 1 kg')).price_detail)).toBe(15.5)
    expect([...(await activeBook().get(rice.id))!.bytes].at(-1)).toBe(7)
  }, 60_000)

  it('says in plain words that a file is no image, and keeps the form open', async () => {
    fireEvent.click(row('Semoule fine 1 kg'))
    await settle()
    const d = topDialog()
    choose(d, new HriError('picture_not_image'))
    await screen.findByText(tx('err.picture_not_image'))
    expect(within(d).queryByTestId('picture-preview')).toBeNull()
    choose(d, new HriError('picture_too_big'))
    await screen.findByText(tx('err.picture_too_big'))
    expect(dialogs()).toHaveLength(1)
    await closeDialogs()
    expect(activeBook().has((await byName('Semoule fine 1 kg')).id)).toBe(false)
  }, 60_000)

  it('removes a picture in one tap, once the form is saved', async () => {
    const rice = await byName('Riz 1 kg')
    fireEvent.click(row('Riz 1 kg'))
    await settle()
    const d = topDialog()
    await within(d).findByTestId('picture-preview')
    fireEvent.click(within(d).getByRole('button', { name: tx('pic.remove') }))
    await waitFor(() => expect(within(d).queryByTestId('picture-preview')).toBeNull())
    expect(activeBook().has(rice.id)).toBe(true)                      // still there until saved
    fireEvent.click(within(d).getByRole('button', { name: tx('common.save') }))
    await settle()
    await waitFor(() => expect(activeBook().has(rice.id)).toBe(false))
    await waitFor(() => expect(row('Riz 1 kg').querySelector('[data-thumb] img')).toBeNull())
  }, 60_000)

  it('gives a new product its picture as it is created', async () => {
    fireEvent.click(screen.getAllByRole('button', { name: tx('stock.new_product') })[0])
    await settle()
    const d = topDialog()
    typeInto(within(d).getByLabelText(tx('catalog.name')), 'Miel de thym 500 g')
    typeInto(within(d).getByLabelText(tx('level.detail')), '85')
    choose(d, png(3))
    await within(d).findByTestId('picture-preview')
    fireEvent.click(within(d).getByRole('button', { name: tx('common.save') }))
    await settle()
    expect(dialogs()).toHaveLength(0)
    const honey = await byName('Miel de thym 500 g')
    expect(honey).toBeTruthy()
    await waitFor(() => expect(activeBook().has(honey.id)).toBe(true))
    await waitFor(() => expect(row('Miel de thym 500 g').querySelector('[data-thumb] img[data-picture]')).not.toBeNull())
    check('stock › new product with a picture')
  }, 60_000)

  it('shows the small pictures in the stock quantities and on the count sheet', async () => {
    await openTab(tx('stock.tab_levels'))
    await waitFor(() => expect(document.querySelectorAll('main [data-thumb] img[data-picture]').length).toBeGreaterThan(5), { timeout: 20_000 })
    check('stock › quantities with pictures')
    pictureTools.prepare = realPrepare
  }, 60_000)

  it('shows no picture column at all in a shop that has no pictures', async () => {
    const book = activeBook()
    const kept = await book.all()
    await book.replaceAll([])
    await openTab(tx('stock.tab_products'))
    await settle()
    expect(document.querySelectorAll('main [data-thumb]')).toHaveLength(0)
    expect(screen.queryByRole('switch', { name: tx('pic.only_without') })).toBeNull()
    await open('till')
    await settle()
    expect(screen.queryByTestId('till-pictures')).toBeNull()
    expect(document.querySelectorAll('main [data-tile-picture]')).toHaveLength(0)
    check('till › no pictures')
    await book.replaceAll(kept)
    await waitFor(() => expect(screen.queryByTestId('till-pictures')).not.toBeNull())
  }, 60_000)
})
