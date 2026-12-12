// @vitest-environment jsdom
//
// The price by quantity in the catalogue file, by clicking on the real screen against the demo shop: two more
// columns pasted with the rest, a table with no header that still reads as before, and the catalogue taken out
// as a file that carries the two quantities back.
import { beforeAll, describe, expect, it } from 'vitest'
import { api, check, enterAs, fireEvent, mountApp, open, openTab, org, screen, settle, tx, typeInto, watchPage } from './ui_helpers'
import { COLUMNS, toImportRows } from '../src/screens/stock/Tools'

watchPage()
beforeAll(async () => { mountApp(); await enterAs('owner'); await open('stock') }, 180_000)

const main = () => document.querySelector('main') as HTMLElement
const one = async (name: string) => (await api<any[]>('list_products', { p_org: org(), p_search: name })).find((p) => p.name === name)

describe('the columns of a catalogue file', () => {
  it('keeps the eleven first columns where they were, and names the two new ones in the three languages and as other files do', () => {
    expect(COLUMNS.slice(0, 11)).toEqual(['barcode', 'name', 'name_ar', 'family', 'unit', 'price_detail', 'price_demi_gros', 'price_gros', 'cost_price', 'stock', 'min_stock'])
    expect(COLUMNS.slice(11)).toEqual(['demi_gros_from', 'gros_from'])
    // No header: an old table of eleven cells per row reads as before, and two more cells are the two steps.
    const plain = toImportRows([['6111000000011', 'Sucre 1 kg', '', 'Épicerie', 'piece', '8', '7,5', '7', '6', '100', '20'],
      ['', 'Riz 1 kg', '', '', '', '12', '11', '10', '', '', '', '5', '25']])
    expect(plain.header).toBe(false)
    expect(plain.rows[0]).toMatchObject({ min_stock: '20', demi_gros_from: '', gros_from: '' })
    expect(plain.rows[1]).toMatchObject({ price_gros: '10', demi_gros_from: '5', gros_from: '25' })
    // A header in any of the three languages, or in the words of another program's file.
    for (const head of [
      ['Nom', 'Prix détail', 'Prix demi-gros', 'Prix gros', 'Demi-gros à partir de', 'Gros à partir de'],
      ['الاسم', 'سعر التقسيط', 'سعر نصف الجملة', 'سعر الجملة', 'نصف الجملة ابتداء من', 'الجملة ابتداء من'],
      ['Name', 'Retail price', 'Semi-wholesale price', 'Wholesale price', 'Semi-wholesale from', 'Wholesale from'],
      ['Désignation', 'PV', 'Demi gros', 'Gros', 'Qté demi-gros', 'Qté gros'],
    ]) {
      const t = toImportRows([head, ['Riz 1 kg', '12', '11', '10', '5', '25']])
      expect(t.header, head.join(' | ')).toBe(true)
      expect(t.rows[0], head.join(' | ')).toMatchObject({ name: 'Riz 1 kg', price_detail: '12', price_demi_gros: '11', price_gros: '10', demi_gros_from: '5', gros_from: '25' })
    }
  })
})

describe('the import and the export, by clicking', () => {
  it('says a step is wrong, imports the fixed rows, and tells when a step has no price to go with', async () => {
    await openTab(tx('stock.tab_tools'))
    // The two new columns are announced with the others.
    expect(main().textContent).toContain(tx('tools.col_demi_gros_from'))
    expect(main().textContent).toContain(tx('tools.col_gros_from'))
    const box = screen.getByLabelText(tx('tools.paste'))
    const head = [tx('tools.col_name'), tx('tools.col_price_detail'), tx('tools.col_price_demi_gros'), tx('tools.col_price_gros'), tx('tools.col_demi_gros_from'), tx('tools.col_gros_from')].join('\t')
    typeInto(box, `${head}\nSemoule fine 1 kg\t9\t8,50\t8\t12\t6\nPois chiches 1 kg\t16\t\t\t5\t`)
    fireEvent.click(screen.getByRole('button', { name: tx('tools.check') }))
    await settle()
    expect(main().textContent).toContain(tx('import.err_price_steps_order'))
    expect(main().textContent).toContain(tx('tools.step_ignored'))
    expect(screen.getByRole('button', { name: tx('tools.import_go', { n: 1 }) })).toHaveProperty('disabled', true)

    typeInto(box, `${head}\nSemoule fine 1 kg\t9\t8,50\t8\t6\t12\nPois chiches 1 kg\t16\t15\t\t5\t`)
    fireEvent.click(screen.getByRole('button', { name: tx('tools.check') }))
    await settle()
    expect(main().textContent).not.toContain(tx('tools.step_ignored'))
    fireEvent.click(screen.getByRole('button', { name: tx('tools.import_go', { n: 2 }) }))
    await settle()
    expect(await one('Semoule fine 1 kg')).toMatchObject({ demi_gros_from: 6, gros_from: 12 })
    expect(await one('Pois chiches 1 kg')).toMatchObject({ demi_gros_from: 5, gros_from: null })
    check('stock › import with steps')
  }, 90_000)

  it('writes the two quantities in the catalogue file, under their own headers', async () => {
    fireEvent.click(screen.getByRole('tab', { name: tx('tools.export') }))
    await settle()
    let blob: Blob | null = null
    const url = URL as unknown as { createObjectURL: (b: Blob) => string; revokeObjectURL: (u: string) => void }
    url.createObjectURL = (b: Blob) => { blob = b; return 'blob:catalogue' }
    url.revokeObjectURL = () => {}
    fireEvent.click(screen.getAllByRole('button', { name: tx('tools.download') })[0])
    await settle()
    expect(blob).not.toBeNull()
    const csv = await new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsText(blob!) })
    const rows = csv.replace(/^﻿/, '').trim().split(/\r?\n/).map((l) => l.split(';'))
    const at = (name: string) => rows[0].indexOf(name)
    expect(at(tx('tools.col_demi_gros_from'))).toBeGreaterThan(at(tx('tools.col_price_gros')))
    expect(at(tx('tools.col_gros_from'))).toBe(at(tx('tools.col_demi_gros_from')) + 1)
    const row = rows.find((r) => r[at(tx('tools.col_name'))] === 'Semoule fine 1 kg')!
    expect([row[at(tx('tools.col_demi_gros_from'))], row[at(tx('tools.col_gros_from'))]]).toEqual(['6', '12'])
    const peas = rows.find((r) => r[at(tx('tools.col_name'))] === 'Pois chiches 1 kg')!
    expect([peas[at(tx('tools.col_demi_gros_from'))], peas[at(tx('tools.col_gros_from'))]]).toEqual(['5', ''])
    // What comes out goes back in as it is: the file read again changes nothing and is wrong nowhere.
    const back = toImportRows(rows)
    expect(back.header).toBe(true)
    const dry = await api<any>('import_products', { p_org: org(), p_rows: back.rows, p_dry_run: true })
    expect(dry).toMatchObject({ created: 0, errors: 0 })
    expect(dry.updated).toBe(rows.length - 1)
    check('stock › export with steps')
  }, 90_000)
})
