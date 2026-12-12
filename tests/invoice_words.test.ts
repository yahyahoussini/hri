// The amount written out in French under an invoice's total.
import { describe, expect, it } from 'vitest'
import { amountInFrench, numberInFrench } from '../src/screens/till/words'

describe('numbers in French', () => {
  it('writes the small numbers and the awkward tens', () => {
    const cases: Array<[number, string]> = [
      [0, 'zéro'], [1, 'un'], [16, 'seize'], [17, 'dix-sept'], [19, 'dix-neuf'], [20, 'vingt'], [21, 'vingt et un'], [22, 'vingt-deux'],
      [30, 'trente'], [31, 'trente et un'], [45, 'quarante-cinq'], [60, 'soixante'], [61, 'soixante et un'], [69, 'soixante-neuf'],
      [70, 'soixante-dix'], [71, 'soixante et onze'], [72, 'soixante-douze'], [77, 'soixante-dix-sept'], [79, 'soixante-dix-neuf'],
      [80, 'quatre-vingts'], [81, 'quatre-vingt-un'], [89, 'quatre-vingt-neuf'], [90, 'quatre-vingt-dix'], [91, 'quatre-vingt-onze'], [99, 'quatre-vingt-dix-neuf'],
    ]
    for (const [n, text] of cases) expect(numberInFrench(n), String(n)).toBe(text)
  })

  it('agrees cent, vingt and mille as French does', () => {
    const cases: Array<[number, string]> = [
      [100, 'cent'], [101, 'cent un'], [180, 'cent quatre-vingts'], [200, 'deux cents'], [201, 'deux cent un'], [999, 'neuf cent quatre-vingt-dix-neuf'],
      [1000, 'mille'], [1001, 'mille un'], [1100, 'mille cent'], [1234, 'mille deux cent trente-quatre'], [2000, 'deux mille'],
      [80_000, 'quatre-vingt mille'], [200_000, 'deux cent mille'], [300_200, 'trois cent mille deux cents'], [21_000, 'vingt et un mille'],
      [1_000_000, 'un million'], [2_000_000, 'deux millions'], [1_000_200, 'un million deux cents'], [3_456_789, 'trois millions quatre cent cinquante-six mille sept cent quatre-vingt-neuf'],
      [1_000_000_000, 'un milliard'], [2_500_000_000, 'deux milliards cinq cents millions'],
    ]
    for (const [n, text] of cases) expect(numberInFrench(n), String(n)).toBe(text)
    expect(() => numberInFrench(1.5)).toThrow()
    expect(() => numberInFrench(-1)).toThrow()
  })
})

describe('an amount in dirhams', () => {
  it('is written with its centimes, each in the singular or the plural', () => {
    expect(amountInFrench(1234.5)).toBe('mille deux cent trente-quatre dirhams et cinquante centimes')
    expect(amountInFrench(125)).toBe('cent vingt-cinq dirhams')
    expect(amountInFrench(1)).toBe('un dirham')
    expect(amountInFrench(0)).toBe('zéro dirham')
    expect(amountInFrench(0.01)).toBe('zéro dirham et un centime')
    expect(amountInFrench(1.01)).toBe('un dirham et un centime')
    expect(amountInFrench(80.8)).toBe('quatre-vingts dirhams et quatre-vingts centimes')
    expect(amountInFrench(1_000_000)).toBe('un million de dirhams')
    expect(amountInFrench(1_000_200)).toBe('un million deux cents dirhams')
    // A float that is one hair under its centime is still that centime.
    expect(amountInFrench(19.999999)).toBe('vingt dirhams')
    expect(amountInFrench(0.285 * 100)).toBe('vingt-huit dirhams et cinquante centimes')
  })
})
