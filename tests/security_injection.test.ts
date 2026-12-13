// Security review: injection and the service worker.
// HTML and script injection in the screens, dynamic SQL, formulas in CSV files opened in Excel,
// WhatsApp and e-mail links built from report text, and what the service worker keeps and serves.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { csvFile, csvLine } from '../src/lib/barcode'
import { mailLink, waLink } from '../src/screens/reports/text'
import { csvText } from '../backoffice/src/lib/share'

const root = fileURLToPath(new URL('..', import.meta.url))

function filesUnder(dir: string, ext: RegExp): string[] {
  const out: string[] = []
  for (const name of readdirSync(join(root, dir))) {
    const rel = join(dir, name)
    if (statSync(join(root, rel)).isDirectory()) out.push(...filesUnder(rel, ext))
    else if (ext.test(name)) out.push(rel)
  }
  return out
}
const read = (rel: string) => readFileSync(join(root, rel), 'utf8')

describe('no HTML or script is built from text', () => {
  it('has no dangerouslySetInnerHTML, innerHTML, outerHTML, insertAdjacentHTML, eval, new Function or document.write', () => {
    const hits: string[] = []
    for (const f of [...filesUnder('src', /\.(ts|tsx)$/), ...filesUnder('backoffice/src', /\.(ts|tsx)$/), 'public/sw.js']) {
      const text = read(f)
      for (const re of [/dangerouslySetInnerHTML/, /\.innerHTML\s*=/, /\.outerHTML\s*=/, /insertAdjacentHTML/, /\beval\s*\(/, /new Function\s*\(/, /document\.write/]) {
        if (re.test(text)) hits.push(`${f}: ${re}`)
      }
    }
    expect(hits).toEqual([])
  })

  it('opens outside links with rel="noreferrer" when they open a new tab', () => {
    const bad: string[] = []
    for (const f of [...filesUnder('src', /\.tsx$/), ...filesUnder('backoffice/src', /\.tsx$/)]) {
      for (const m of read(f).matchAll(/<a\b[^>]*target="_blank"[^>]*>/g)) if (!/rel="[^"]*noreferrer/.test(m[0])) bad.push(`${f}: ${m[0].slice(0, 80)}`)
    }
    expect(bad).toEqual([])
  })
})

describe('no SQL is built from text', () => {
  it('runs dynamic SQL only with constant text and parameters, or format() with %I / %L', () => {
    const bad: string[] = []
    let seen = 0
    for (const f of [...filesUnder('supabase/migrations', /\.sql$/), ...filesUnder('db', /\.sql$/), ...filesUnder('platform/migrations', /\.sql$/)]) {
      const text = read(f)
      // A trigger's own "for each row execute function f()" names a function; it runs no SQL built from text.
      for (const m of text.matchAll(/(?<!grant\s|revoke\s|for each row\s|for each statement\s)\bexecute\s+(?!on\b)([^;]+);/gi)) {
        const arg = m[1]
        seen += 1
        if (/\|\|/.test(arg)) bad.push(`${f}: execute with ||: ${arg.slice(0, 80)}`)
        else if (/format\s*\(/i.test(arg) && /%s/.test(arg)) bad.push(`${f}: format with %s: ${arg.slice(0, 80)}`)
        else if (!/^'[^']*'(\s+(into|using)\b.*)?$/is.test(arg.trim()) && !/^format\s*\(/i.test(arg.trim())) bad.push(`${f}: execute of a variable: ${arg.slice(0, 80)}`)
      }
    }
    expect(seen).toBeGreaterThanOrEqual(3)
    expect(bad).toEqual([])
  })

  it('calls the database from the program only with bound parameters', () => {
    const bad: string[] = []
    for (const f of [...filesUnder('src/lib', /\.ts$/), ...filesUnder('backoffice/src/lib', /\.ts$/)]) {
      for (const m of read(f).matchAll(/\.(query|exec)\s*(<[^>]*>)?\s*\(\s*`([^`]*)`/g)) {
        if (/\$\{/.test(m[3]) && !/\$\{schema\}\.\$\{fn\}/.test(m[3]) && !/set local role \$\{role\}/.test(m[3])) bad.push(`${f}: ${m[3].slice(0, 80)}`)
      }
    }
    expect(bad).toEqual([])
    // The one place that puts names into SQL text checks them first.
    expect(read('src/lib/pgrpc.ts')).toMatch(/\/\^\[a-z_\]\+\$\/\.test\(fn\)/)
  })
})

describe('CSV files opened in Excel', () => {
  // Was a fault, now fixed: a cell starting with = + - @ (or a tab / carriage return) is read by Excel as a formula.
  // A product, customer, family, cashier or client name typed as =HYPERLINK("http://…","Cliquez") or
  // =cmd|' /C calc'!A0 runs or phishes when the owner opens the catalogue, stock, report or back-office export.
  // A caissier may create customers; a gérant names products. Fix (in csvLine, csvText and reportCsv's cell):
  // put a ' before any text cell that starts with = + - @ \t or \r (leave real numbers alone).
  const evil = ['=HYPERLINK("http://x.example","Cliquez")', '+1+cmd|\' /C calc\'!A0', '-2+3', '@SUM(A1)']
  it('neutralises formulas in the shop program’s CSV (catalogue and stock exports)', () => {
    for (const e of evil) expect(csvLine(['Sucre', e]).split(';')[1].replace(/^"/, '')).not.toMatch(/^[=+\-@]/)
  })
  it('neutralises formulas in the back office’s CSV', () => {
    for (const e of evil) expect(csvText([['Client', e]]).replace(/^﻿/, '').split(';')[1].replace(/^"/, '')).not.toMatch(/^[=+\-@]/)
  })
  it('keeps numbers as numbers and quotes separators', () => {
    expect(csvLine([12.5, -3, 'a;b', 'dit "oui"'])).toBe('12.5;-3;"a;b";"dit ""oui"""')
    expect(csvFile([['x']]).charCodeAt(0)).toBe(0xfeff)
  })
})

describe('WhatsApp and e-mail links', () => {
  it('encodes the text, keeps digits only in the number, and cannot be steered to another address', () => {
    const text = 'Ventes 1 200 DH & crédit #3\nhttps://x.example/?a=1'
    const wa = new URL(waLink('+212 6-00 00 00 01/../x', text))
    expect(wa.origin).toBe('https://wa.me')
    expect(wa.pathname).toBe('/212600000001')
    expect(wa.searchParams.get('text')).toBe(text)
    expect([...wa.searchParams.keys()]).toEqual(['text'])

    const mail = mailLink('patron@exemple.ma?bcc=espion@x.example', 'Rapport & co', text)
    expect(mail.startsWith('mailto:patron@exemple.ma%3Fbcc%3Despion%40x.example?') || mail.startsWith('mailto:patron@exemple.ma%3Fbcc%3Despion@x.example?')).toBe(true)
    const q = new URLSearchParams(mail.slice(mail.indexOf('?') + 1))
    expect([...q.keys()]).toEqual(['subject', 'body'])
    expect(q.get('body')).toBe(text)
  })
})

// ───────────────────────── The service worker ─────────────────────────
type Listener = (e: any) => void
function loadWorker(scope = 'https://boutique.example/hri/') {
  const listeners: Record<string, Listener> = {}
  const cache = new Map<string, Response>()
  const puts: string[] = []
  const fetched: string[] = []
  const caches = {
    open: async () => ({
      match: async (r: Request | string) => cache.get(typeof r === 'string' ? new URL(r, scope).href : r.url.split('?')[0]) ?? undefined,
      put: async (r: Request) => { puts.push(r.url); cache.set(r.url.split('?')[0], new Response('kept')) },
      add: async () => {}, addAll: async () => {},
    }),
    keys: async () => [], delete: async () => true,
  }
  const self = { registration: { scope }, addEventListener: (t: string, fn: Listener) => { listeners[t] = fn }, skipWaiting() {}, clients: { claim: async () => {} } }
  const fakeFetch = async (r: Request) => { fetched.push(r.url); return Object.assign(new Response('net'), {}) }
  // eslint-disable-next-line no-new-func
  const run = new (Object.getPrototypeOf(async function () {}).constructor)('self', 'caches', 'fetch', read('public/sw.js'))
  return { ready: run(self, caches, fakeFetch), listeners, puts, fetched, cache }
}
async function fetchThrough(w: ReturnType<typeof loadWorker>, url: string, init: { method?: string; mode?: string } = {}) {
  let answer: Promise<Response> | null = null
  const req = { url, method: init.method ?? 'GET', mode: init.mode ?? 'cors' }
  w.listeners.fetch({ request: req, respondWith: (p: Promise<Response>) => { answer = p } })
  return answer
}

describe('the service worker', () => {
  it('never keeps or serves the settings file or the list of stopped licences, with or without a query', async () => {
    const w = loadWorker()
    await w.ready
    for (const u of ['https://boutique.example/hri/hri-config.json', 'https://boutique.example/hri/hri-licences.txt', 'https://boutique.example/hri/hri-config.json?v=2']) {
      expect(await fetchThrough(w, u)).toBeNull()
    }
    expect(w.puts).toEqual([])
  })

  it('leaves other sites, other paths and anything but GET to the network', async () => {
    const w = loadWorker()
    await w.ready
    expect(await fetchThrough(w, 'https://autre.example/hri/app.js')).toBeNull()
    expect(await fetchThrough(w, 'https://boutique.example/autre/app.js')).toBeNull()
    expect(await fetchThrough(w, 'https://boutique.example/hri/app.js', { method: 'POST' })).toBeNull()
  })

  it('keeps only answers of the type "basic" (same origin), never one it cannot read', async () => {
    const w = loadWorker()
    await w.ready
    const p = await fetchThrough(w, 'https://boutique.example/hri/assets/app.js')
    expect(p).not.toBeNull()
    await p
    // A Response built here has type "default", not "basic": it must not be kept.
    expect(w.puts).toEqual([])
  })

  it('switches version only on the page’s own message', () => {
    const sw = read('public/sw.js')
    expect(sw).toMatch(/event\.data === 'hri:skip-waiting'/)
    expect(sw).not.toMatch(/skipWaiting\(\)\s*\n\s*\}\)\(\)/)
  })
})
