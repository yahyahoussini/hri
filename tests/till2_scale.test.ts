// The labels printed by a shop scale: prefix 20…29, a 5-digit item code, a 5-digit weight or price, the check digit.
import { describe, expect, it } from 'vitest'
import { readScaleLabel, withCheckDigit } from '../src/lib/barcode'

describe('scale labels', () => {
  it('reads the item code and the weight in grams, or the price in centimes', () => {
    const code = withCheckDigit('201234500750')
    expect(readScaleLabel(code, 'weight')).toEqual({ prefix: '20', item: '12345', grams: 750 })
    expect(readScaleLabel(code, 'price')).toEqual({ prefix: '20', item: '12345', price: 7.5 })
    expect(readScaleLabel(withCheckDigit('290004201250'), 'weight')).toEqual({ prefix: '29', item: '00042', grams: 1250 })
  })

  it('reads nothing else: a maker’s code, a wrong check digit, another length, a zero value', () => {
    expect(readScaleLabel('6111000000014', 'weight')).toBeNull()
    const code = withCheckDigit('201234500750')
    expect(readScaleLabel(code.slice(0, 12) + ((Number(code[12]) + 1) % 10), 'weight')).toBeNull()
    expect(readScaleLabel('20123450075', 'price')).toBeNull()
    expect(readScaleLabel(withCheckDigit('201234500000'), 'weight')).toBeNull()
  })
})
