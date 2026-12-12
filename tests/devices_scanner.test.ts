// The scanner's rule on a slow, busy shop computer: a late key or two inside a scan is forgiven,
// a person typing (even fast) is never taken for a scanner, and a long pause always starts afresh.
import { describe, expect, it } from 'vitest'
import { scanReader } from '../src/lib/scanner'

/** Feeds `text` with the given gaps (one per key after the first) and returns the time of the last key. */
const feed = (r: ReturnType<typeof scanReader>, text: string, start: number, gaps: number[] | number) => {
  let at = start
  ;[...text].forEach((ch, i) => {
    if (i > 0) at += Array.isArray(gaps) ? gaps[i - 1] : gaps
    r.key(ch, at)
  })
  return at
}

describe('the scanner reader on a busy computer', () => {
  const EAN = '6111000000014'

  it('takes a scan with one late key in the middle', () => {
    const r = scanReader()
    const gaps = [8, 8, 8, 8, 8, 160, 8, 8, 8, 8, 8, 8]
    const last = feed(r, EAN, 1000, gaps)
    expect(r.key('Enter', last + 8)).toBe(EAN)
  })

  it('takes a scan with two late keys, and an Enter that comes a little late', () => {
    const r = scanReader()
    const gaps = [8, 120, 8, 8, 8, 8, 8, 200, 8, 8, 8, 8]
    const last = feed(r, EAN, 1000, gaps)
    expect(r.key('Enter', last + 150)).toBe(EAN)
  })

  it('does not take a fast typist for a scanner', () => {
    const r = scanReader()
    // A very fast person: 60 to 110 ms between keys, with a few quicker ones.
    const gaps = [70, 40, 90, 60, 110, 35, 80, 65, 95, 70, 60, 85]
    const last = feed(r, EAN, 1000, gaps)
    expect(r.key('Enter', last + 90)).toBeNull()
    const r2 = scanReader()
    const end = feed(r2, '1234', 5000, [50, 40, 60])
    expect(r2.key('Enter', end + 50)).toBeNull()
  })

  it('refuses a burst with too many late keys', () => {
    const r = scanReader()
    const gaps = [8, 120, 8, 120, 8, 120, 8, 120, 8, 8, 8, 8]
    const last = feed(r, EAN, 1000, gaps)
    expect(r.key('Enter', last + 8)).toBeNull()
  })

  it('starts afresh after a long pause, and drops a key typed by hand just before the scan', () => {
    const r = scanReader()
    feed(r, '61110', 1000, 8)
    const last = feed(r, EAN, 1000 + 32 + 400, 8)          // the first five keys are too old
    expect(r.key('Enter', last + 8)).toBe(EAN)
    const r2 = scanReader()
    r2.key('s', 2000)
    const end = feed(r2, EAN, 2120, 6)
    expect(r2.key('Enter', end + 6)).toBe(EAN)
  })

  it('says nothing when Enter comes long after the keys', () => {
    const r = scanReader()
    const last = feed(r, EAN, 1000, 8)
    expect(r.key('Enter', last + 900)).toBeNull()
  })
})
