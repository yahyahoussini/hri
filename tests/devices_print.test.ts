// The bytes a receipt printer gets, with no device: French accents in the printer's table, plain-text
// tickets laid out to the roll's width, the cut of each kind, the barcode, and the window's paper block.
import { describe, expect, it } from 'vitest'
import { encodeText } from '../src/lib/devices/codepage'
import { ean13Modules } from '../src/lib/devices/ean'
import { barcodeEan13, buildJob, cutBytes } from '../src/lib/devices/escpos'
import { COLUMNS, needsPicture, textRows } from '../src/lib/devices/textTicket'
import type { PaperRow } from '../src/lib/devices/ticketPaper'
import { holds } from './devices_fakes'

const latin = (bytes: Uint8Array) => String.fromCharCode(...bytes)

describe('French text in the printer’s own table', () => {
  it('puts accents where each table has them', () => {
    expect(encodeText('éàçÉ', 'cp850')).toEqual([0x82, 0x85, 0x87, 0x90])
    expect(encodeText('éàçÉ', 'cp1252')).toEqual([0xe9, 0xe0, 0xe7, 0xc9])
    expect(encodeText('€', 'cp858')).toEqual([0xd5])
    expect(encodeText('€', 'cp850')).toEqual([0x45, 0x55, 0x52])          // spelled "EUR" where the table has none
    expect(encodeText('œufs', 'cp850')).toEqual([...'oeufs'].map((c) => c.charCodeAt(0)))
  })
  it('turns the spaces money() writes into plain spaces, drops direction marks, never throws', () => {
    expect(encodeText('1 234,50 DH', 'cp850')).toEqual([...'1 234,50 DH'].map((c) => c.charCodeAt(0)))
    expect(encodeText('‎-5', 'cp850')).toEqual([0x2d, 0x35])
    expect(encodeText('ş☃', 'cp850')).toEqual([0x73, 0x3f])                 // the bare letter, then "?"
  })
})

describe('a ticket as plain text', () => {
  const rows: PaperRow[] = [
    { kind: 'text', text: 'Épicerie Atlas', align: 'center', size: 'l', bold: true },
    { kind: 'rule' },
    { kind: 'pair', left: 'Thé vert 250 g', right: '18,00', size: 'm' },
    { kind: 'pair', left: 'Total', right: '1 234,50 DH', size: 'l', bold: true },
  ]
  it('lays each line out to the roll’s width', () => {
    const out = latin(textRows(rows, 80, 'cp850'))
    expect(out).toContain('-'.repeat(COLUMNS[80]) + '\n')
    const tea = out.split('\n').find((l) => l.includes('18,00'))!
    expect(tea.slice(tea.indexOf('Th'))).toHaveLength(48)
    const total = out.split('\n').find((l) => l.includes('1 234,50 DH'))!
    expect(total.slice(total.indexOf('Total'))).toHaveLength(24)               // double width: half the columns
    expect(holds(textRows(rows, 58, 'cp850'), [...'-'.repeat(32)].map((c) => c.charCodeAt(0)))).toBe(true)
  })
  it('goes as a picture only when Arabic is in it', () => {
    expect(needsPicture(rows, 'fr')).toBe(false)
    expect(needsPicture(rows, 'ar')).toBe(true)
    expect(needsPicture([...rows, { kind: 'text', text: 'زبون: محمد', align: 'start', size: 'm' }], 'fr')).toBe(true)
  })
})

describe('the end of a ticket, the barcode', () => {
  it('cuts in the way the printer knows', () => {
    expect([...cutBytes('partial')]).toEqual([0x1d, 0x56, 0x42, 80])
    expect(holds(cutBytes('full'), [0x1d, 0x56, 0x00])).toBe(true)
    expect(holds(cutBytes('none'), [0x1d, 0x56])).toBe(false)
    const job = buildJob({ tail: Uint8Array.of(0x41), cutMode: 'none' })
    expect(holds(job, [0x41])).toBe(true)
    expect(holds(job, [0x1d, 0x56])).toBe(false)
  })
  it('sends a barcode only for a right code', () => {
    expect(holds(barcodeEan13('6111000000014'), [0x1d, 0x6b, 67, 13])).toBe(true)
    expect(barcodeEan13('12345').length).toBe(0)
    const bars = ean13Modules('6111000000014')!
    expect(bars).toHaveLength(95)
    expect(bars.startsWith('101') && bars.endsWith('101')).toBe(true)
    expect(ean13Modules('6111000000015')).toBeNull()
  })
})

describe('the usual settings of common printers', () => {
  it('covers Epson, Xprinter, Star and the generic 58 and 80 mm, each complete', async () => {
    const { PROFILES, profilePrefs } = await import('../src/lib/devices/profiles')
    expect(PROFILES.map((p) => p.id)).toEqual(['epson_t20', 'epson_t88', 'xprinter_58', 'xprinter_80', 'star_escpos', 'generic_58', 'generic_80'])
    for (const p of PROFILES) {
      expect([58, 80]).toContain(p.paper)
      expect(encodeText('é', p.encoding)).toHaveLength(1)                        // French accents print in its table
      expect(profilePrefs(p.id)).toMatchObject({ profile: p.id, paper: p.paper, encoding: p.encoding, cutMode: p.cut, drawerPin: p.pin })
    }
    expect(profilePrefs('nothing')).toBeNull()
  })
})
