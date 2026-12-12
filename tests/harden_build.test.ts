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
