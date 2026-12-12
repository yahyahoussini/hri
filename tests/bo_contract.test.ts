// The back office's words: every key its screens use has its French, Arabic and English text,
// with the same blanks in all three, real Arabic letters, and no text left over that nothing shows.
// Every refusal its database or its own code can give has a sentence too.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FAMILIES, TEXTS } from '../backoffice/src/texts'

const ROOT = join(__dirname, '..', 'backoffice', 'src')
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f)
  return statSync(p).isDirectory() ? (f === 'texts' ? [] : files(p)) : /\.tsx?$/.test(f) ? [p] : []
})
const code = files(ROOT).map((f) => readFileSync(f, 'utf8')).join('\n')
const sql = readdirSync(join(__dirname, '..', 'platform', 'migrations')).filter((f) => f.endsWith('.sql'))
  .map((f) => readFileSync(join(__dirname, '..', 'platform', 'migrations', f), 'utf8')).join('\n')

const used = new Set([...code.matchAll(/['"`]((?:bo|err)\.[a-z0-9_]+(?:\.[a-z0-9_]+)*)['"`]/g)].map((m) => m[1]))
const built = [...new Set([...code.matchAll(/`((?:bo|err)\.[a-z0-9_.]*)\$\{/g)].map((m) => m[1]))]

// Refusal codes: what the database raises, and what the screens' own code throws or names.
const functions = new Set([...sql.matchAll(/function public\.(bo_[a-z_]+)/g)].map((m) => m[1]))
const raised = new Set([...sql.matchAll(/platform\.fail\('(bo_[a-z_]+)'/g)].map((m) => m[1]))
// The sign-in screen words these three itself, with the minutes or tries left.
const signIn = new Set(['bo_wrong_passphrase', 'bo_locked', 'bo_account_off'])
const named = [...code.matchAll(/'(bo_[a-z_]+)'/g)].map((m) => m[1]).filter((c) => !functions.has(c) && !signIn.has(c))
const refusals = [...new Set([...raised, ...named])].filter((c) => !signIn.has(c))

const blanks = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',')

describe('the back office dictionary', () => {
  it('has every key the screens use', () => {
    expect([...used].filter((k) => !TEXTS[k]).sort()).toEqual([])
  })

  it('has a text for every key built at run time, and knows each built prefix', () => {
    const fams = { ...FAMILIES, 'err.': refusals }
    expect(built.filter((p) => !(p in fams)).sort()).toEqual([])
    const missing = Object.entries(fams).flatMap(([p, codes]) => codes.map((c) => p + c)).filter((k) => !TEXTS[k])
    expect(missing.sort()).toEqual([])
  })

  it('has a sentence for every refusal', () => {
    expect(raised.size).toBeGreaterThan(30)
    expect(refusals.filter((c) => !TEXTS[`err.${c}`]).sort()).toEqual([])
  })

  it('keeps no text that nothing shows', () => {
    const fams = { ...FAMILIES, 'err.': refusals }
    const direct = (k: string) => used.has(k) || Object.entries(fams).some(([p, codes]) => k.startsWith(p) && codes.includes(k.slice(p.length)))
    // A count form (`.one`, `.two`, `.few`) is shown wherever its sentence is.
    const reachable = (k: string) => direct(k) || (/\.(one|two|few)$/.test(k) && direct(k.replace(/\.(one|two|few)$/, '')))
    expect(Object.keys(TEXTS).filter((k) => !reachable(k)).sort()).toEqual([])
  })

  it('gives every count form its plain sentence, and no "(s)" anywhere', () => {
    const forms = Object.keys(TEXTS).filter((k) => /\.(one|two|few)$/.test(k))
    expect(forms.length).toBeGreaterThan(10)
    expect(forms.filter((k) => !TEXTS[k.replace(/\.(one|two|few)$/, '')])).toEqual([])
    expect(Object.entries(TEXTS).filter(([, row]) => row.some((s) => /\(s\)|\(e\)s?\b/.test(s))).map(([k]) => k)).toEqual([])
  })

  it('gives three texts with the same blanks, and real Arabic', () => {
    const wrong: string[] = []
    for (const [k, row] of Object.entries(TEXTS)) {
      if (row.length !== 3 || row.some((s) => typeof s !== 'string' || !s.trim())) { wrong.push(`${k}: not three texts`); continue }
      const [fr, ar, en] = row
      if (blanks(fr) !== blanks(ar) || blanks(fr) !== blanks(en)) wrong.push(`${k}: blanks differ`)
      if (!/[؀-ۿ]/.test(ar)) wrong.push(`${k}: no Arabic letters`)
    }
    expect(wrong).toEqual([])
  })
})
