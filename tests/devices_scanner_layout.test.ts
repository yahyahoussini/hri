// The scanner in real life: keyboard layouts that turn digits into symbols, Arabic-Indic digits,
// and scanners that end a code with Tab, or with a carriage return and a line feed.
import { describe, expect, it } from 'vitest'
import { readLayout, scanProbe, scanReader, validEan } from '../src/lib/scanner'

/** A scan as fast keys, 8 ms apart, from `start`; returns the time of the last key. */
const type = (r: { key: (k: string, at: number) => unknown }, text: string, start = 1000) => {
  let at = start
  for (const ch of text) { r.key(ch, at); at += 8 }
  return at - 8
}
const EAN = '6111000000014'
const US_SHIFT = (s: string) => [...s].map((d) => '!@#$%^&*()'['1234567890'.indexOf(d)]).join('')
const AZERTY = (s: string) => [...s].map((d) => '&é"\'(-è_çà'['1234567890'.indexOf(d)]).join('')

describe('keyboard layouts', () => {
  it('reads the digits of a scanner set to AZERTY on a computer in English ("!@#…")', () => {
    expect(US_SHIFT(EAN)).toBe('^!!!)))))))!$')
    expect(readLayout(US_SHIFT(EAN))).toEqual({ code: EAN, layout: 'us_shift' })
    const r = scanReader()
    const last = type(r, US_SHIFT(EAN))
    expect(r.key('Enter', last + 8)).toBe(EAN)
    expect(r.lastLayout).toBe('us_shift')
    expect(r.lastRaw).toBe(US_SHIFT(EAN))
  })
  it('reads the digits of a scanner in English on a computer in French AZERTY ("&é"…")', () => {
    expect(readLayout(AZERTY(EAN))).toEqual({ code: EAN, layout: 'azerty' })
    expect(readLayout(AZERTY('6111000000021'))).toEqual({ code: '6111000000021', layout: 'azerty' })
  })
  it('reads Arabic-Indic digits, and leaves plain codes alone', () => {
    expect(readLayout('٦١١١٠٠٠٠٠٠٠١٤')).toEqual({ code: EAN, layout: 'arabic' })
    expect(readLayout('۶۱۱۱۰۰۰۰۰۰۰۱۴').code).toBe(EAN)
    expect(readLayout(EAN)).toEqual({ code: EAN, layout: null })
    expect(readLayout('ABC-12_3')).toEqual({ code: 'ABC-12_3', layout: null })
  })
  it('chooses the reading with a right check digit when both layouts fit', () => {
    // Only "&", "(" and digits: "&" is 7 shifted in English and 1 in AZERTY; here only 7 gives a right code.
    expect(validEan('6111000070000') && !validEan('6111000010000')).toBe(true)
    expect(readLayout('61110000&0000')).toEqual({ code: '6111000070000', layout: 'us_shift' })
    expect(readLayout('61110000&0001').layout).toBe('azerty')                // neither right: AZERTY, the usual mix-up here
  })
})

describe('the end of a scan', () => {
  it('takes Tab as the end key, and lets a lone Tab move on', () => {
    const r = scanReader()
    expect(r.key('Tab', 500)).toBeNull()
    const last = type(r, EAN)
    expect(r.key('Tab', last + 8)).toBe(EAN)
  })
  it('swallows the line feed after a carriage return, and only right after a scan', () => {
    const r = scanReader()
    const last = type(r, EAN)
    expect(r.key('Enter', last + 8)).toBe(EAN)
    expect(r.trailer('Enter', last + 14)).toBe(true)                       // a second Enter (CR LF)
    expect(r.trailer('j', last + 14, true)).toBe(true)                     // or Ctrl+J
    expect(r.trailer('Enter', last + 900)).toBe(false)                     // a person's Enter later is theirs
    expect(r.trailer('5', last + 14)).toBe(false)
  })
  it('takes a code after a Tab prefix', () => {
    const r = scanReader()
    r.key('Tab', 990)
    const last = type(r, EAN, 996)
    expect(r.key('Enter', last + 8)).toBe(EAN)
  })
  it('tells the set-up which end key the scanner sends, or that it sends none', () => {
    const p = scanProbe()
    let last = type(p, EAN)
    expect(p.key('Tab', last + 8)).toMatchObject({ code: EAN, end: 'tab' })
    last = type(p, AZERTY(EAN), 5000)
    expect(p.idle(last + 100)).toBeNull()
    expect(p.idle(last + 400)).toEqual({ code: EAN, end: 'none', layout: 'azerty' })
  })
})
