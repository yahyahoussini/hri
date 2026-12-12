// A refusal's sentence names what the back end sent with it (the other product, the number of tills),
// and falls back to its plain sentence when an older refusal sent nothing.
import { describe, expect, it } from 'vitest'
import { HriError } from '../src/lib/api'
import { translate } from '../src/lib/i18n'
import type { Lang } from '../src/lib/types'
import { errorText } from '../src/ui/kit'

const say = (lang: Lang, e: unknown) => {
  const t = (k: string, v?: Record<string, string | number>) => translate(lang, k, v) ?? k
  return errorText(e, t, (k, f) => translate(lang, k) ?? f)
}

describe('errorText', () => {
  it('names the product that already has the barcode, in the three languages', () => {
    const e = new HriError('barcode_taken', { barcode: '6111000000014', product: 'Sucre pain 2 kg', product_id: 'x' })
    for (const lang of ['fr', 'ar', 'en'] as Lang[]) {
      const s = say(lang, e)
      expect(s).toContain('Sucre pain 2 kg')
      expect(s).not.toMatch(/\{\w+\}/)
    }
    expect(say('fr', new HriError('barcode_taken', { barcode: '1' }))).toBe(translate('fr', 'err.barcode_taken.plain'))
  })

  it('says how many tills the licence allows', () => {
    expect(say('fr', new HriError('till_limit', { max: 2 }))).toContain('2')
    expect(say('en', new HriError('till_limit', { max: 2 }))).toContain('allows 2 till')
    expect(say('ar', new HriError('till_limit', { max: null }))).toBe(translate('ar', 'err.till_limit.plain'))
  })
})
