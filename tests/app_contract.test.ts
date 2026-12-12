// Two checks that need no browser:
//  1. every text the screens show exists in French, Arabic and English;
//  2. every call a screen makes to the database names a real function and its real parameters.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import { DICT } from '../src/lib/dict'
import { freshDb, sql as query } from './helpers'

const root = fileURLToPath(new URL('..', import.meta.url))
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f)
  return statSync(p).isDirectory() ? walk(p) : [p]
})
const sources = walk(join(root, 'src')).filter((f) => /\.tsx?$/.test(f) && !f.includes(`${join('lib', 'dict')}`))
const code = sources.map((f) => readFileSync(f, 'utf8')).join('\n')
const sql = readdirSync(join(root, 'supabase/migrations')).sort().map((f) => readFileSync(join(root, 'supabase/migrations', f), 'utf8')).join('\n')

// ───────── Texts ─────────
// Keys given straight to t(…), and keys chosen inside it, as in t(open ? 'a.b' : 'a.c').
const used = [
  ...[...code.matchAll(/\btt?\(\s*(['`])([^'`]+)\1/g)].map((m) => m[2]),
  ...[...code.matchAll(/\btt?\(([^()]*\?[^()]*)\)/g)].flatMap((m) => [...m[1].matchAll(/'([a-z]+\.[a-z0-9_.]+)'/g)].map((x) => x[1])),
]
const literal = [...new Set(used.filter((k) => !k.includes('${')))]
const dynamicPrefixes = [...new Set(used.filter((k) => k.includes('${')).map((k) => k.slice(0, k.indexOf('${'))))]

/**
 * Codes that reach the screens from the database or from a fixed list in the code.
 * The lists read from the SQL are here; the fixed lists are kept per part of the program in tests/contract/*.ts,
 * each exporting `families` (prefix → codes). The same prefix in two files adds up.
 */
const families: Record<string, string[]> = {
  'perm.': [...sql.matchAll(/^\s*\('([a-z_]+\.[a-z_]+)',\s+'(?:till|credit|cash|stock|reports|team)'/gm)].map((m) => m[1]),
  'err.': [...new Set([...sql.matchAll(/hri\.fail\('([a-z_]+)'/g)].map((m) => m[1])), 'generic', 'cancelled'],
  'audit.': [...new Set([...sql.matchAll(/hri\.audit\([a-z_.]+,\s*'([a-z_]+\.[a-z_]+)'\s*[,)]/g)].map((m) => m[1]))],
}
const parts = import.meta.glob('./contract/*.ts', { eager: true }) as Record<string, { families?: Record<string, string[]> }>
for (const mod of Object.values(parts)) {
  for (const [prefix, codes] of Object.entries(mod.families ?? {})) families[prefix] = [...new Set([...(families[prefix] ?? []), ...codes])]
}

// The database itself, to make sure the reading of the SQL above misses nothing.
let dbPermissions: string[] = []
let dbFunctions: string[] = []
beforeAll(async () => {
  const db = await freshDb()
  dbPermissions = (await query<{ key: string }>(db, 'select key from hri.permissions')).map((r) => r.key).sort()
  dbFunctions = (await query<{ proname: string }>(db, `select distinct proname from pg_proc where pronamespace = 'public'::regnamespace`)).map((r) => r.proname).sort()
  await db.close()
})

describe('texts', () => {
  it('finds the keys the screens use', () => {
    expect(literal.length).toBeGreaterThan(300)
    expect([...families['perm.']].sort()).toEqual(dbPermissions)
    expect(dbPermissions.length).toBeGreaterThanOrEqual(29)
    expect(families['err.'].length).toBeGreaterThan(60)
  })

  it('has every text a screen asks for', () => {
    expect(literal.filter((k) => !DICT[k])).toEqual([])
  })

  it('has a word for every code that can reach a screen', () => {
    for (const prefix of dynamicPrefixes) expect(families, `no list of codes for ${prefix}…`).toHaveProperty([prefix])
    const missing = Object.entries(families).flatMap(([prefix, codes]) => codes.map((c) => prefix + c)).filter((k) => !DICT[k])
    expect(missing).toEqual([])
  })

  it('gives each text in French, Arabic and English, with the same blanks to fill', () => {
    const blanks = (s: string) => [...s.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]).sort().join(',')
    const bad: string[] = []
    for (const [key, row] of Object.entries(DICT)) {
      if (row.length !== 3 || row.some((s) => typeof s !== 'string' || s.trim() === '')) bad.push(`${key}: a language is missing`)
      else if (!/\.(one|two|few)$/.test(key) && (blanks(row[0]) !== blanks(row[1]) || blanks(row[0]) !== blanks(row[2]))) bad.push(`${key}: blanks differ`)
      else if (!/[؀-ۿ]/.test(row[1])) bad.push(`${key}: the Arabic text has no Arabic`)
    }
    expect(bad).toEqual([])
  })

  it('keeps no text that nothing shows', () => {
    const dynamic = new Set(Object.entries(families).flatMap(([prefix, codes]) => codes.map((c) => prefix + c)))
    // `key.one`, `key.two` and `key.few` are the forms of `key` for a count of 1, 2 and 3 to 10: shown when `key` is.
    const shown = (k: string) => literal.includes(k) || dynamic.has(k)
    expect(Object.keys(DICT).filter((k) => !shown(k) && !shown(k.replace(/\.(one|two|few)$/, '')))).toEqual([])
  })
})

// ───────── Calls to the database ─────────
interface Fn { params: string[]; required: string[] }
const api = new Map<string, Fn>()
for (const m of sql.matchAll(/create or replace function public\.([a-z_]+)\(([^)]*)\)/g)) {
  const parts = m[2].split(',').map((p) => p.trim()).filter(Boolean)
  api.set(m[1], { params: parts.map((p) => p.split(/\s+/)[0]), required: parts.filter((p) => !/\bdefault\b/.test(p)).map((p) => p.split(/\s+/)[0]) })
}

/** The top-level keys of the object literal that starts at `from` (which points at its `{`). */
function topKeys(text: string, from: number): { keys: string[]; spread: boolean } {
  const keys: string[] = []
  let depth = 0, spread = false, i = from
  for (; i < text.length; i++) {
    const c = text[i]
    if (c === "'" || c === '"' || c === '`') { const q = c; i++; while (i < text.length && text[i] !== q) { if (text[i] === '\\') i++; i++ } continue }
    if (c === '{' || c === '(' || c === '[') { depth++; continue }
    if (c === '}' || c === ')' || c === ']') { depth--; if (depth === 0) break; continue }
    if (depth !== 1) continue
    const rest = text.slice(i)
    if (rest.startsWith('...')) { spread = true; i += 2; continue }
    const key = /^([A-Za-z_][A-Za-z0-9_]*)\s*(:|,|\})/.exec(rest)
    const before = text.slice(from + 1, i).trimEnd()
    if (key && (before === '' || before.endsWith(','))) { keys.push(key[1]); i += key[1].length - 1 }
  }
  return { keys, spread }
}

const calls: Array<{ fn: string; keys: string[]; spread: boolean }> = []
for (const m of code.matchAll(/\brpc(?:<[^>]+>)?\(\s*'([a-z_]+)'\s*(,\s*\{)?/g)) {
  calls.push(m[2] ? { fn: m[1], ...topKeys(code, m.index + m[0].length - 1) } : { fn: m[1], keys: [], spread: false })
}
// Team.tsx sends its small actions through one helper that adds p_org.
for (const m of code.matchAll(/\bact\(\s*'([a-z_]+)'\s*,\s*\{/g)) {
  const got = topKeys(code, m.index + m[0].length - 1)
  calls.push({ fn: m[1], keys: ['p_org', ...got.keys], spread: got.spread })
}

describe('calls from the screens to the database', () => {
  it('reads the API and the calls', () => {
    expect([...api.keys()].sort()).toEqual(dbFunctions)
    expect(api.size).toBeGreaterThanOrEqual(59)
    expect(calls.length).toBeGreaterThan(50)
  })

  it('only calls functions that exist, with parameters they have', () => {
    const wrong: string[] = []
    for (const c of calls) {
      const fn = api.get(c.fn)
      if (!fn) { wrong.push(`${c.fn}: no such function`); continue }
      for (const k of c.keys) if (!fn.params.includes(k)) wrong.push(`${c.fn}: no parameter ${k}`)
      if (!c.spread) for (const r of fn.required) if (!c.keys.includes(r)) wrong.push(`${c.fn}: ${r} is not given`)
    }
    expect(wrong).toEqual([])
  })
})
