// Barcodes: check digits of real printed codes, the shop's own codes, the bars drawn for labels,
// and the spreadsheet text read and written by the catalogue tools.
import { describe, expect, it } from 'vitest'
import {
  barcodeShape, code128Modules, code128Values, codeKind, csvFile, csvLine, ean13Modules, ean8Modules, eanCheckDigit,
  internalEan13, isInternalEan, parseTable, validEan13, validEan8, validUpcA, withCheckDigit,
} from '../src/lib/barcode'
import { validEan } from '../src/lib/scanner'

describe('check digits', () => {
  it('finds the last digit of known codes', () => {
    expect(eanCheckDigit('400638133393')).toBe(1)     // EAN-13 4006381333931
    expect(eanCheckDigit('590123412345')).toBe(7)     // EAN-13 5901234123457
    expect(eanCheckDigit('9638507')).toBe(4)          // EAN-8 96385074
    expect(eanCheckDigit('03600029145')).toBe(2)      // UPC-A 036000291452
    expect(withCheckDigit('7351353')).toBe('73513537')
  })

  it('tells each kind of code, and a mistyped one', () => {
    expect(codeKind('4006381333931')).toBe('ean13')
    expect(codeKind('4006381333932')).toBe('wrong_check')
    expect(codeKind('96385074')).toBe('ean8')
    expect(codeKind('96385075')).toBe('wrong_check')
    expect(codeKind('036000291452')).toBe('upca')
    expect(codeKind('ABC-123')).toBe('other')
    expect(validEan13('5901234123457') && validEan8('73513537') && validUpcA('036000291452')).toBe(true)
  })

  it('agrees with the scanner on every length', () => {
    for (const code of ['4006381333931', '4006381333932', '96385074', '96385070', '036000291452', '036000291453']) {
      expect(validEan(code), code).toBe(codeKind(code) !== 'wrong_check')
    }
  })

  it('makes the shop’s own codes in the 20… range, valid, and never mistaken for a maker’s', () => {
    expect(internalEan13(1)).toBe('2000000000015')
    expect(internalEan13(42)).toBe('2000000000428')
    expect(validEan13(internalEan13(9_999_999_999))).toBe(true)
    expect(isInternalEan('2000000000015')).toBe(true)
    expect(isInternalEan('5901234123457')).toBe(false)
    expect(() => internalEan13(-1)).toThrow()
    expect(() => internalEan13(1, 30)).toThrow()
  })
})

describe('bars', () => {
  it('draws an EAN-13 with its guards and the right digit sets', () => {
    const m = ean13Modules('4006381333931')
    expect(m).toHaveLength(95)
    expect(m.slice(0, 3)).toBe('101')
    expect(m.slice(45, 50)).toBe('01010')
    expect(m.slice(92)).toBe('101')
    // First digit 4: the left half reads L G L L G G.
    expect(m.slice(3, 10)).toBe('0001101')   // 0 in set L
    expect(m.slice(10, 17)).toBe('0100111')  // 0 in set G
    expect(m.slice(50, 57)).toBe('1000010')  // 3 in set R
    expect(m.slice(85, 92)).toBe('1100110')  // 1 in set R
  })

  it('draws an EAN-8', () => {
    const m = ean8Modules('96385074')
    expect(m).toHaveLength(67)
    expect(m.slice(3, 10)).toBe('0001011')   // 9 in set L
    expect(m.slice(31, 36)).toBe('01010')
    expect(m.slice(57, 64)).toBe('1011100')   // 4 in set R
  })

  it('writes Code 128 B with its start, check and stop', () => {
    const v = code128Values('PJJ123C')
    expect(v[0]).toBe(104)
    expect(v.slice(1, -2)).toEqual([48, 42, 42, 17, 18, 19, 35])
    expect(v[v.length - 2]).toBe((104 + 48 + 84 + 126 + 68 + 90 + 114 + 245) % 103)
    expect(v[v.length - 1]).toBe(106)
    const m = code128Modules('PJJ123C')
    expect(m).toHaveLength(11 * 9 + 13)
    expect(m.startsWith('11010010000')).toBe(true)
    expect(m.endsWith('1100011101011')).toBe(true)
    expect(() => code128Values('زيت')).toThrow()
  })

  it('gives labels a drawing for every code a scanner can type', () => {
    const e13 = barcodeShape('5901234123457')!
    expect(e13.kind).toBe('ean13')
    expect(e13.width).toBe(11 + 95 + 7)
    expect(e13.texts.map((x) => x.text)).toEqual(['5', '901234', '123457'])
    // One rectangle per run of bars (a guard that touches a digit's bar is drawn apart, longer).
    const runs = ean13Modules('5901234123457').match(/1+/g)!.length
    expect((e13.path.match(/M/g) ?? []).length).toBeGreaterThanOrEqual(runs)
    expect(e13.path).toMatch(/^M11 0h1v55h-1z/)
    const upc = barcodeShape('036000291452')!
    expect(upc.kind).toBe('ean13')
    expect(upc.texts[0].text).toBe('0')
    expect(barcodeShape('96385074')!.kind).toBe('ean8')
    expect(barcodeShape('HRI-001')!.kind).toBe('code128')
    expect(barcodeShape('5901234123458')!.kind).toBe('code128') // a wrong check digit is still printed, in Code 128
    expect(barcodeShape('')).toBeNull()
    expect(barcodeShape('زيت')).toBeNull()
  })
})

describe('spreadsheet text', () => {
  it('reads cells pasted from Excel, a French CSV and an English CSV', () => {
    expect(parseTable('Nom\tPrix\nSucre\t7,50\n\n')).toEqual([['Nom', 'Prix'], ['Sucre', '7,50']])
    expect(parseTable('﻿Nom;Prix\r\n"Thé ""vert""";16,00\r\n')).toEqual([['Nom', 'Prix'], ['Thé "vert"', '16,00']])
    expect(parseTable('name,price\n"Oil, 1 L",19\n')).toEqual([['name', 'price'], ['Oil, 1 L', '19']])
  })

  it('writes a CSV that Excel opens with its accents and Arabic', () => {
    expect(csvLine(['Thé; vert', 16, null, 'a"b'])).toBe('"Thé; vert";16;;"a""b"')
    const file = csvFile([['Nom', 'Prix'], ['زيت', '19,00']])
    expect(file.charCodeAt(0)).toBe(0xfeff)
    expect(file.slice(1)).toBe('Nom;Prix\r\nزيت;19,00\r\n')
    expect(parseTable(file)).toEqual([['Nom', 'Prix'], ['زيت', '19,00']])
  })
})
