// Three languages, one layout: French and English read left to right, Arabic
// right to left. Numbers stay in Western digits, as on Moroccan tickets.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { DICT, type Row } from './dict'
import type { Lang } from './types'

const IDX: Record<Lang, number> = { fr: 0, ar: 1, en: 2 }
const LOCALE: Record<Lang, string> = { fr: 'fr-MA', ar: 'ar-MA', en: 'en-GB' }

export type T = (key: string, vars?: Record<string, string | number>) => string

interface I18n {
  lang: Lang
  setLang: (l: Lang) => void
  t: T
  /** Like t, but gives the fallback when the key has no translation (for codes coming from the back end). */
  tt: (key: string, fallback: string) => string
  money: (n: number | null | undefined, withUnit?: boolean) => string
  qty: (n: number | null | undefined, unit?: string) => string
  date: (iso: string | null | undefined, withTime?: boolean) => string
  time: (iso: string | null | undefined) => string
  /** Product, family or pack name in the reader's language. */
  nm: (o: { name?: string; name_ar?: string | null; label?: string; label_ar?: string | null } | null | undefined) => string
  dir: 'ltr' | 'rtl'
}

const Ctx = createContext<I18n | null>(null)

function remembered(): Lang {
  try {
    const v = localStorage.getItem('hri.lang')
    if (v === 'fr' || v === 'ar' || v === 'en') return v
  } catch { /* storage may be unavailable */ }
  return 'fr'
}

/** Texts added at start-up by a program that has words of its own (the back office). */
const EXTRA: Record<string, Row> = {}
export function addTexts(rows: Record<string, Row>): void { Object.assign(EXTRA, rows) }

const TITLE: Record<Lang, string> = { fr: 'HRI · Caisse, stock et crédit', ar: 'HRI · الصندوق والمخزون والكريدي', en: 'HRI · Till, stock and credit' }

export function translate(lang: Lang, key: string, vars?: Record<string, string | number>): string | null {
  let row = DICT[key] ?? EXTRA[key]
  if (!row) return null
  // A sentence with a count may have its own forms: `key.one` for 1, `key.two` for 2, `key.few` for 3 to 10.
  const count = vars ? Number(vars.n ?? vars.count) : NaN
  if (!Number.isNaN(count)) {
    const form = count === 1 ? '.one' : count === 2 ? '.two' : count >= 3 && count <= 10 ? '.few' : null
    if (form) row = DICT[key + form] ?? EXTRA[key + form] ?? row
  }
  let s = row[IDX[lang]] ?? row[0]
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v))
  return s
}

export function I18nProvider({ children, title = TITLE }: { children: ReactNode; title?: Record<Lang, string> }) {
  const [lang, setLangState] = useState<Lang>(remembered)
  const setLang = useCallback((l: Lang) => {
    setLangState(l)
    try { localStorage.setItem('hri.lang', l) } catch { /* ignore */ }
  }, [])
  const dir = lang === 'ar' ? 'rtl' : 'ltr'
  useEffect(() => {
    document.documentElement.lang = lang
    document.documentElement.dir = dir
    document.title = title[lang]
  }, [lang, dir, title])

  const value = useMemo<I18n>(() => {
    const fmt = new Intl.NumberFormat(lang === 'en' ? 'en-GB' : 'fr-MA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    // In right-to-left text a leading minus would jump behind the figure; a left-to-right mark keeps it in front.
    const num = { format: (n: number) => (lang === 'ar' && n < 0 ? '\u200E' : '') + fmt.format(n) }
    const unitWord = lang === 'ar' ? 'درهم' : 'DH'
    const t: T = (key, vars) => translate(lang, key, vars) ?? key
    return {
      lang, setLang, dir, t,
      tt: (key, fallback) => translate(lang, key) ?? fallback,
      money: (n, withUnit = true) => `${num.format(Number(n ?? 0))}${withUnit ? ` ${unitWord}` : ''}`,
      qty: (n, unit) => {
        const v = Number(n ?? 0)
        const s = Number.isInteger(v) ? String(v) : v.toFixed(3).replace(/0+$/, '').replace('.', lang === 'en' ? '.' : ',')
        return unit && unit !== 'piece' ? `${s} ${translate(lang, `unit.${unit}`) ?? unit}` : s
      },
      date: (iso, withTime) => {
        if (!iso) return '—'
        const d = new Date(iso)
        return new Intl.DateTimeFormat(LOCALE[lang], withTime
          ? { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', numberingSystem: 'latn' }
          : { day: '2-digit', month: 'short', year: 'numeric', numberingSystem: 'latn' }).format(d)
      },
      time: (iso) => iso ? new Intl.DateTimeFormat(LOCALE[lang], { hour: '2-digit', minute: '2-digit', numberingSystem: 'latn' }).format(new Date(iso)) : '—',
      nm: (o) => {
        if (!o) return ''
        const fr = o.name ?? o.label ?? ''
        const ar = o.name_ar ?? o.label_ar
        return lang === 'ar' && ar ? ar : fr
      },
    }
  }, [lang, setLang, dir])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useI18n(): I18n {
  const v = useContext(Ctx)
  if (!v) throw new Error('I18nProvider is missing')
  return v
}
