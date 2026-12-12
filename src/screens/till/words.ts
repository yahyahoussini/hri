// An amount written out in French, as a Moroccan invoice carries it under its total:
// 1 234,50 → « mille deux cent trente-quatre dirhams et cinquante centimes ».

const UNITS = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize']
const TENS = ['', 'dix', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante']

/** 0…99. `final` is false when another number word follows (quatre-vingt mille, not quatre-vingts mille). */
function below100(n: number, final: boolean): string {
  if (n <= 16) return UNITS[n]
  if (n < 20) return `dix-${UNITS[n - 10]}`
  if (n < 70) {
    const ten = Math.floor(n / 10), unit = n % 10
    if (unit === 0) return TENS[ten]
    if (unit === 1) return `${TENS[ten]} et un`
    return `${TENS[ten]}-${UNITS[unit]}`
  }
  if (n < 80) return n === 71 ? 'soixante et onze' : `soixante-${below100(n - 60, true)}`
  if (n === 80) return final ? 'quatre-vingts' : 'quatre-vingt'
  return `quatre-vingt-${below100(n - 80, true)}`
}

/** 0…999. "cent" takes its s only when it ends the number: deux cents, deux cent un, deux cent mille. */
function below1000(n: number, final: boolean): string {
  const hundreds = Math.floor(n / 100), rest = n % 100
  if (hundreds === 0) return below100(rest, final)
  const head = hundreds === 1 ? 'cent' : `${UNITS[hundreds]} cent${rest === 0 && final ? 's' : ''}`
  return rest === 0 ? head : `${head} ${below100(rest, final)}`
}

/** A whole number from 0 to 999 999 999 999 in French words. */
export function numberInFrench(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 999_999_999_999) throw new Error('numberInFrench: out of range')
  if (n === 0) return UNITS[0]
  const parts: string[] = []
  const billions = Math.floor(n / 1_000_000_000), millions = Math.floor(n / 1_000_000) % 1000, thousands = Math.floor(n / 1000) % 1000, rest = n % 1000
  if (billions) parts.push(`${below1000(billions, true)} milliard${billions > 1 ? 's' : ''}`)
  if (millions) parts.push(`${below1000(millions, true)} million${millions > 1 ? 's' : ''}`)
  if (thousands) parts.push(thousands === 1 ? 'mille' : `${below1000(thousands, false)} mille`)
  if (rest) parts.push(below1000(rest, true))
  return parts.join(' ')
}

/** An amount of money in French words, in dirhams and centimes. */
export function amountInFrench(amount: number): string {
  const cents = Math.round(Math.abs(amount) * 100)
  const whole = Math.floor(cents / 100), small = cents % 100
  // « un million de dirhams », but « un million deux cents dirhams »
  const of = whole >= 1_000_000 && whole % 1_000_000 === 0 ? ' de' : ''
  let text = `${numberInFrench(whole)}${of} dirham${whole > 1 ? 's' : ''}`
  if (small > 0) text += ` et ${numberInFrench(small)} centime${small > 1 ? 's' : ''}`
  return text
}
