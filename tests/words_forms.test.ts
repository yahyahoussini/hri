// Counts in texts read right: no "(s)" forms, no "1 tickets", no "1 زبناء".
// A text with an {n} or {count} blank gets its `.one` form (and `.two`, `.few` for Arabic)
// from the dictionary; this test renders every such text with 1 and reads it.
import { describe, expect, it } from 'vitest'
import { DICT } from '../src/lib/dict'
import { translate } from '../src/lib/i18n'
import { HriError } from '../src/lib/api'
import { errorText } from '../src/ui/kit'
import { BASE } from '../src/lib/dict/base'
import { CODES } from '../src/lib/dict/codes'
import { SCREENS } from '../src/lib/dict/screens'
import { SHELL } from '../src/lib/dict/shell'

// Keys of dictionaries other fixers are still working on. The integrator empties this list after the merge.
const KNOWN_PENDING: string[] = [
  'catalog.chain_sub',
  'catalog.more_rows',
  'charges.bills_count',
  'charges.days_late',
  'charges.days_left',
  'count.applied',
  'count.last_scan',
  'count.left',
  'count.uncounted',
  'count.uncounted_zero_note',
  'delivery.count',
  'err.import_has_errors',
  'err.price_change_blocked',
  'held.lines',
  'held.missing',
  'labels.no_code',
  'labels.print',
  'labels.sheets',
  'local.bar_grace',
  'local.bar_paid',
  'local.bar_trial',
  'local.count_customers',
  'local.count_products',
  'local.count_sales',
  'local.create_sub',
  'local.idle_minutes',
  'local.lic_grace',
  'local.lic_trial_left',
  'local.lic_until',
  'local.pin_wrong',
  'local.welcome_create_sub',
  'purchases.due_in_days',
  'purchases.late_days',
  'purchases.n_cheques',
  'purchases.n_deliveries',
  'purchases.n_invoices',
  'purchases.n_suppliers',
  'purchases.returned_qty',
  'rep.count',
  'rep.deliveries',
  'rep.n_tickets',
  'rep.owing',
  'shop.till_limit',
  'shop.tills_count',
  'staff.line_absences',
  'staff.line_days',
  'staff.line_part',
  'staff.n_days',
  'staff.settled_count',
  'tools.bad_rows',
  'tools.import_go',
  'tools.new_families',
  'tools.packs_follow',
  'tools.prices_apply',
  'tools.prices_changing',
  'tools.prices_done',
  'tools.prices_problems',
  'tools.rows_header',
  'tools.rows_plain',
  'tools.will_create',
  'tools.will_update',
]

const FORM = /\.(one|two|few)$/
const keys = Object.keys(DICT).filter((k) => !FORM.test(k))

// Plural nouns that must not follow a lone "1", built from what the dictionaries count.
const PLURALS = [
  'tickets', 'produits', 'clients', 'factures', 'lignes', 'jours', 'chèques', 'rapports', 'articles', 'livraisons', 'caisses',
  'employés', 'paiements', 'personnes', 'essais', 'fournisseurs', 'versements', 'mois', 'semaines', 'minutes', 'heures', 'bons',
  'products', 'customers', 'invoices', 'bills', 'lines', 'days', 'cheques', 'reports', 'items', 'deliveries', 'tills',
  'employees', 'payments', 'people', 'tries', 'suppliers', 'months', 'weeks', 'hours', 'notes',
]
const ONE_PLURAL = new RegExp(`(?:^|[^0-9.,])1\\s+(?:${PLURALS.join('|')})(?![\\p{L}])`, 'iu')
// In Arabic a lone "1" is never followed by its noun: "زبون واحد", or "عدد الزبناء: 1".
const ONE_ARABIC = /(?:^|[^0-9.,])1\s+[ء-ي]/

const blanks = (s: string) => [...s.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1])
const withOne = (key: string) => {
  const vars: Record<string, string | number> = {}
  for (const b of new Set(DICT[key].flatMap(blanks))) vars[b] = b === 'n' || b === 'count' ? 1 : 'X'
  return vars
}

describe('the texts with a count', () => {
  it('have no "(s)" forms in French or English', () => {
    const bad = keys.filter((k) => !KNOWN_PENDING.includes(k) && [DICT[k][0], DICT[k][2]].some((s) => /\((?:s|es|x)\)/i.test(s)))
    expect(bad).toEqual([])
  })

  it('read right with a count of 1, in the three languages', () => {
    const counted = keys.filter((k) => DICT[k].some((s) => /\{(n|count)\}/.test(s)))
    expect(counted.length).toBeGreaterThan(10)
    const bad: string[] = []
    for (const k of counted) {
      if (KNOWN_PENDING.includes(k)) continue
      const vars = withOne(k)
      const [fr, ar, en] = (['fr', 'ar', 'en'] as const).map((l) => translate(l, k, vars)!)
      if (ONE_PLURAL.test(fr)) bad.push(`${k} (fr): ${fr}`)
      if (ONE_PLURAL.test(en)) bad.push(`${k} (en): ${en}`)
      if (ONE_ARABIC.test(ar)) bad.push(`${k} (ar): ${ar}`)
    }
    expect(bad).toEqual([])
  })

  it('give Arabic its own forms for 2 and for 3 to 10 when it puts the number before the noun', () => {
    // "{n} زبناء" is right for 3 to 10 only: a text that writes the number before an Arabic word needs `.two` and `.few`
    // forms (and a plain form that needs no agreement), or must say "عدد …: {n}".
    const bad: string[] = []
    for (const k of keys) {
      if (KNOWN_PENDING.includes(k) || !/\{(n|count)\}\s*[ء-ي]/.test(DICT[k][1])) continue
      if (!DICT[`${k}.two`] || !DICT[`${k}.few`]) bad.push(`${k}: ${DICT[k][1]}`)
    }
    expect(bad).toEqual([])
  })

  it('know which form a count picks', () => {
    expect(translate('fr', 'team.people', { n: 1 })).toBe('1 personne')
    expect(translate('ar', 'team.people', { n: 2 })).toBe('شخصان')
    expect(translate('ar', 'team.people', { n: 5 })).toBe('5 أشخاص')
    expect(translate('ar', 'team.people', { n: 25 })).toBe('عدد الأشخاص: 25')
    expect(translate('en', 'dash.owed_sub', { n: 1, over: 1 })).toBe('1 customer · over the limit: 1')
  })

  it('counts the tills a licence allows in a refusal', () => {
    const say = (l: 'fr' | 'ar' | 'en', max: number) => errorText(new HriError('till_limit', { max }), (k, v) => translate(l, k, v) ?? k, (k, f) => translate(l, k) ?? f)
    expect(say('fr', 1)).toContain('permet 1 caisse,')
    expect(say('en', 1)).toContain('allows 1 till,')
    expect(say('ar', 1)).toContain('بصندوق واحد')
    expect(say('ar', 2)).toContain('بصندوقين')
    expect(say('ar', 4)).toContain('4 صناديق')
    expect(say('fr', 12)).toContain('12 caisses')
  })

  it('leaves no key in the pending list that is already right', () => {
    const fixed = KNOWN_PENDING.filter((k) => {
      if (!DICT[k]) return true
      const vars = withOne(k)
      const [fr, ar, en] = (['fr', 'ar', 'en'] as const).map((l) => translate(l, k, vars)!)
      const arabicBefore = /\{(n|count)\}\s*[ء-ي]/.test(DICT[k][1]) && (!DICT[`${k}.two`] || !DICT[`${k}.few`])
      return ![DICT[k][0], DICT[k][2]].some((s) => /\((?:s|es|x)\)/i.test(s)) && !ONE_PLURAL.test(fr) && !ONE_PLURAL.test(en) && !ONE_ARABIC.test(ar) && !arabicBefore
    })
    expect(fixed).toEqual([])
  })

  it('writes the shared texts in standard Arabic, not Darija', () => {
    // Darija words and verb forms a shop's papers do not use. The trade words الكريدي and الشيك stay.
    const DARIJA = /(?:^|[\s،.«])(?:ديال\S*|هاد|هادي|هادو|كاين\S*|كاينة|بزاف|شحال|دابا|واش|غادي|ماشي|باش|فين|كتسمح|كيخص|ما\s\S+ش|كلهم|مزيان)(?=$|[\s،.:»])/
    const bad = Object.entries({ ...BASE, ...SCREENS, ...CODES, ...SHELL }).filter(([, r]) => DARIJA.test(r[1])).map(([k, r]) => `${k}: ${r[1]}`)
    expect(bad).toEqual([])
  })
})
