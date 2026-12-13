// What the real production builds of both programs carry, read from their files.
// Both programs are built once, into scratch folders, exactly as `vite build` does it for shops.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { build } from 'vite'
import { GLOBAL_WRITE, HOOK_NAME, stripHooks } from '../build/hygiene'

const ROOT = join(__dirname, '..')
let shopDir = '', boDir = ''

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? files(p) : [p]
  })
}
const js = (dir: string) => files(dir).filter((f) => f.endsWith('.js'))
const read = (f: string) => readFileSync(f, 'utf8')

async function buildInto(config: string, outDir: string): Promise<void> {
  const before = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try {
    await build({ configFile: join(ROOT, config), root: config.includes('backoffice') ? join(ROOT, 'backoffice') : ROOT, mode: 'production', logLevel: 'silent', build: { outDir, emptyOutDir: true } })
  } finally {
    process.env.NODE_ENV = before
  }
}

beforeAll(async () => {
  shopDir = mkdtempSync(join(tmpdir(), 'hri-shop-'))
  boDir = mkdtempSync(join(tmpdir(), 'hri-bo-'))
  await buildInto('vite.config.ts', shopDir)
  await buildInto('vite.backoffice.config.ts', boDir)
}, 600_000)
afterAll(() => { rmSync(shopDir, { recursive: true, force: true }); rmSync(boDir, { recursive: true, force: true }) })

describe('the basics of a production build', () => {
  it('builds both programs', () => {
    expect(existsSync(join(shopDir, 'index.html'))).toBe(true)
    expect(existsSync(join(boDir, 'index.html'))).toBe(true)
    expect(js(shopDir).length).toBeGreaterThan(2)
    expect(js(boDir).length).toBeGreaterThan(1)
  })

  it('carries no source map and no link to one', () => {
    for (const dir of [shopDir, boDir]) {
      expect(files(dir).filter((f) => f.endsWith('.map'))).toEqual([])
      for (const f of js(dir)) expect(read(f), relative(dir, f)).not.toMatch(/[#@]\s*sourceMappingURL=/)
    }
  })

  it('carries no console output and no debugger statement, in our code or the libraries’', () => {
    for (const dir of [shopDir, boDir]) {
      for (const f of js(dir)) {
        const text = read(f)
        expect(text, relative(dir, f)).not.toMatch(/\bconsole\s*\./)
        expect(text, relative(dir, f)).not.toMatch(/\bdebugger\b/)
      }
    }
  })

  it('carries no test hook: the settings handed in by tests, the back office’s test settings', () => {
    for (const dir of [shopDir, boDir]) {
      for (const f of [...js(dir), ...files(dir).filter((x) => x.endsWith('.html'))]) {
        const text = read(f)
        expect(text, relative(dir, f)).not.toContain('__HRI_CONFIG__')
        expect(text, relative(dir, f)).not.toContain('__HRI_BO_TEST__')
        expect(HOOK_NAME.test(text), relative(dir, f)).toBe(false)
      }
    }
    // The service worker's two marks are filled in at build time.
    const sw = read(join(shopDir, 'sw.js'))
    expect(sw).not.toContain("'__HRI_BUILD__'")
    expect(sw).not.toContain('/*__HRI_FILES__*/')
  })

  it('hands neither the database nor the session to the page’s global object', () => {
    for (const dir of [shopDir, boDir]) {
      for (const f of js(dir)) {
        const text = read(f)
        expect(GLOBAL_WRITE.test(text), relative(dir, f)).toBe(false)
        expect(text, relative(dir, f)).not.toMatch(/\b(?:window|globalThis)\s*\.\s*(?:LocalShop|PGlite)\s*=/)
      }
    }
  })

  it('the clean-up only touches hooks and console references', () => {
    expect(stripHooks('a=globalThis.__HRI_CONFIG__;b=(globalThis).__HRI_BO_TEST__;c=globalThis.fetch'))
      .toBe('a=void 0;b=void 0;c=globalThis.fetch')
    expect(stripHooks('var out=console.log.bind(console),x=console.error;y=consoles.log')).toBe('var out=(()=>{}),x=(()=>{});y=consoles.log')
  })
})

// ───────────────────────── Browser safety rules ─────────────────────────
const policyOf = (html: string): Map<string, string[]> => {
  const m = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)
  if (!m) throw new Error('no Content-Security-Policy')
  return new Map(m[1].split(';').map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map(([k, ...v]) => [k, v]))
}

/** The exports of every WebAssembly module packed in a file (the database engine keeps its own modules in its .data file). */
function wasmModules(path: string): Array<{ exports: string[] }> {
  const d = readFileSync(path)
  const magic = Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0])
  const leb = (i: number): [number, number] => { let r = 0, s = 0, b: number; do { b = d[i++]; r |= (b & 0x7f) << s; s += 7 } while (b & 0x80); return [r >>> 0, i] }
  const out: Array<{ exports: string[] }> = []
  for (let at = d.indexOf(magic); at >= 0; at = d.indexOf(magic, at + 8)) {
    let i = at + 8, last = 0
    const exports: string[] = []
    while (i < d.length) {
      const id = d[i]
      if (id > 13 || (id !== 0 && id < last && id < 12)) break
      const [size, j] = leb(i + 1)
      if (j + size > d.length) break
      if (id === 7) {
        let [n, k] = leb(j)
        for (; n > 0; n--) { const [nl, k2] = leb(k); exports.push(d.subarray(k2, k2 + nl).toString()); k = leb(k2 + nl + 1)[1] }
      }
      if (id) last = id
      i = j + size
    }
    out.push({ exports })
  }
  return out
}

describe('browser safety rules', () => {
  it('each page carries a policy the program passes with, and no inline script', () => {
    for (const [dir, back] of [[shopDir, false], [boDir, true]] as const) {
      const html = read(join(dir, 'index.html'))
      const p = policyOf(html)
      expect(p.get('default-src')).toEqual(["'self'"])
      expect(p.get('script-src')).toEqual(["'self'", "'wasm-unsafe-eval'"])     // WebAssembly for the database, never eval
      expect(p.get('object-src')).toEqual(["'none'"])
      expect(p.get('base-uri')).toEqual(["'self'"])
      expect(p.get('style-src')).toEqual(["'self'"])
      expect(p.get('font-src')).toEqual(["'self'"])                               // the fonts are the program's own files
      expect(p.get('img-src')).toEqual(["'self'", 'data:', 'blob:'])             // receipts, barcodes, logos
      if (back) {
        expect(p.get('connect-src')).toEqual(["'self'"])
        expect(html).toMatch(/<meta name="robots" content="noindex/)
      } else {
        expect(p.get('worker-src')).toEqual(["'self'"])                            // the service worker
        expect(p.get('connect-src')).toEqual(expect.arrayContaining(["'self'", 'https:', 'wss:'])) // cloud mode: address from the settings
      }
      // Every script is a file of the program; no inline script, no inline handler.
      const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]
      expect(scripts.length).toBeGreaterThan(0)
      for (const s of scripts) { expect(s[1]).toMatch(/\bsrc="\.\/assets\//); expect(s[2].trim()).toBe('') }
      expect(html).not.toMatch(/\son[a-z]+=/i)
      expect(html).not.toMatch(/<style\b/i)
    }
  })

  it('no built file needs eval: the one direct eval (the engine’s loader for add-on modules) is never reached', () => {
    // The warning at build time points at the engine's dynamic linker: it calls eval only for an add-on module
    // that carries JavaScript snippets (exports named __em_js__… or __start_em_asm). None of the modules the
    // engine ships carries one, and HRI loads no add-on: the policy can refuse eval.
    const mods = wasmModules(join(ROOT, 'node_modules/@electric-sql/pglite/dist/pglite.data'))
    expect(mods.length).toBeGreaterThan(5)
    expect(mods.some((m) => m.exports.includes('plpgsql_call_handler'))).toBe(true)
    for (const m of mods) expect(m.exports.filter((x) => x.startsWith('__em_js__') || x === '__start_em_asm')).toEqual([])
    for (const f of js(shopDir)) expect(read(f), relative(shopDir, f)).not.toMatch(/new Function\s*\(/)
    expect(read(join(ROOT, 'src/lib/local/engine.ts'))).not.toMatch(/extensions\s*:/)
  })

  it('in development the policy is left out (the dev server injects inline scripts)', async () => {
    const { stripCspInDev } = await import('../build/hygiene')
    const hook = stripCspInDev().transformIndexHtml as (h: string) => string
    const page = read(join(ROOT, 'index.html'))
    expect(page).toContain('Content-Security-Policy')
    expect(hook(page)).not.toContain('Content-Security-Policy')
  })

  it('the web-server snippets set what a page cannot, with example names only', () => {
    for (const f of ['nginx.conf', 'apache.htaccess', 'Caddyfile']) {
      const text = read(join(ROOT, 'deploy', f))
      for (const h of ['frame-ancestors', 'Strict-Transport-Security', 'nosniff', 'Referrer-Policy', 'Permissions-Policy', 'X-Robots-Tag', 'noindex'])
        expect(text, `${f}: ${h}`).toContain(h)
      expect(text, f).toMatch(/usb=\(self\), serial=\(self\)/)                 // the shop program's printer and drawer
      expect(text, f).toMatch(/usb=\(\), serial=\(\)/)                         // the back office: no device
      // The camera, for a product's photo: the shop program on its own pages only, never the back office,
      // and the microphone to nobody.
      expect(text, f).toMatch(/usb=\(self\), serial=\(self\), camera=\(self\), microphone=\(\)/)
      expect(text, f).toMatch(/usb=\(\), serial=\(\), camera=\(\), microphone=\(\)/)
      expect(text, f).not.toMatch(/camera=\(\*\)|camera=\*|microphone=\(self\)/)
      for (const name of ['index\\.html', 'sw\\.js', 'hri-config\\.json', 'hri-licences\\.txt']) expect(text, f).toMatch(new RegExp(name.replace('\\.', '\\\\?\\.')))
      expect(text, f).toMatch(/no-store/)
      expect(text, f).toMatch(/max-age=31536000, immutable/)
      expect(text, f).toContain('203.0.113.10')
      // Only example names and the documentation address.
      const hosts = [...text.matchAll(/\b([a-z0-9-]+\.)+(ma|com|net|org|fr|io)\b/gi)].map((m) => m[0].toLowerCase())
      for (const h of hosts) expect(h, f).toMatch(/^(shop|office|db)\.example\.ma$/)
      const ips = [...text.matchAll(/\b\d{1,3}(\.\d{1,3}){3}\b/g)].map((m) => m[0])
      for (const ip of ips) expect(ip, f).toBe('203.0.113.10')
    }
  })
})

// ───────────────────────── A build that is hard to read ─────────────────────────
describe('the hard-to-read build', () => {
  const total = (dir: string) => js(dir).reduce((n, f) => n + statSync(f).size, 0)

  it('is on by default, off with HRI_HARDEN=0, and costs little in size', async () => {
    const plainDir = mkdtempSync(join(tmpdir(), 'hri-plain-'))
    const before = process.env.HRI_HARDEN
    process.env.HRI_HARDEN = '0'
    try { await buildInto('vite.config.ts', plainDir) } finally { if (before === undefined) delete process.env.HRI_HARDEN; else process.env.HRI_HARDEN = before }
    try {
      const hard = js(shopDir).map(read).join('\n'), plain = js(plainDir).map(read).join('\n')
      // A text of the licence reader: readable in the plain build, gone from the default one.
      expect(plain).toContain('id or client missing')
      expect(hard).not.toContain('id or client missing')
      expect(hard).not.toContain('HRI1S')
      // Both carry the hygiene of item 1.
      expect(plain).not.toMatch(/\bconsole\s*\./)
      expect(plain).not.toContain('__HRI_CONFIG__')
      const a = total(plainDir), b = total(shopDir)
      expect(b).toBeGreaterThan(a)
      expect(b / a).toBeLessThan(1.05)
    } finally {
      rmSync(plainDir, { recursive: true, force: true })
    }
  }, 600_000)
})

describe('the hardening page', () => {
  it('covers each lock in plain words, with example names only', () => {
    const doc = read(join(ROOT, 'docs/hardening.md'))
    for (const part of ['Self-healing', 'second reading', 'hard to read', 'journal that shows tampering', 'Browser safety rules', 'contract', 'server would add'])
      expect(doc.toLowerCase(), part).toContain(part.toLowerCase())
    const hosts = [...doc.matchAll(/\b([a-z0-9-]+\.)+(ma|com|net|org|fr|io)\b/gi)].map((m) => m[0].toLowerCase())
    for (const h of hosts) expect(h).toMatch(/^(shop|office)\.example\.ma$/)
    for (const ip of doc.match(/\b\d{1,3}(\.\d{1,3}){3}\b/g) ?? []) expect(ip).toBe('203.0.113.10')
  })
})
