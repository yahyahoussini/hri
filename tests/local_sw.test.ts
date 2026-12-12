// The installable, offline program: the files it ships and how the build fills the service worker.
// (Whether a real browser installs it and starts it offline needs a real browser.)
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readConfig } from '../src/lib/config'
import viteConfig from '../vite.config'

const root = fileURLToPath(new URL('..', import.meta.url))
const pub = (f: string) => join(root, 'public', f)

describe('installable program', () => {
  it('ships a manifest whose icons exist, and the page links it', () => {
    const m = JSON.parse(readFileSync(pub('manifest.webmanifest'), 'utf8'))
    expect(m.start_url).toBe('./')
    expect(m.display).toBe('standalone')
    expect(m.icons.map((i: { sizes: string }) => i.sizes)).toEqual(['192x192', '512x512', '512x512'])
    expect(m.icons.some((i: { purpose: string }) => i.purpose === 'maskable')).toBe(true)
    for (const i of m.icons) {
      const png = readFileSync(pub(i.src))
      expect(png.subarray(1, 4).toString()).toBe('PNG')
      expect(png.readUInt32BE(16)).toBe(Number(i.sizes.split('x')[0]))     // the width written in the file
    }
    expect(readFileSync(join(root, 'index.html'), 'utf8')).toContain('rel="manifest"')
  })

  it('ships a settings file with the defaults and no key', () => {
    const raw = JSON.parse(readFileSync(pub('hri-config.json'), 'utf8'))
    expect(raw.licencePublicKeys).toEqual([])
    const c = readConfig(raw)
    expect(c.mode).toBe('local')
    expect(c.demoKey).toBe(false)
    expect(c.keySource).toBe('none')
    expect(c.licencePublicKeys).toEqual([])
    expect(c.trialDays).toBe(14)
  })

  it('fills the service worker with the build id and the program files, never the settings or the stop list', async () => {
    const sw = readFileSync(pub('sw.js'), 'utf8')
    expect(sw).toContain("scope")
    expect(sw).toMatch(/hri-config\\\.json\|hri-licences\\\.txt/)
    const plugin = (viteConfig as { plugins: unknown[] }).plugins.flat().find((p: any) => p?.name === 'hri-service-worker-files') as any
    const dir = mkdtempSync(join(tmpdir(), 'hri-sw-'))
    mkdirSync(join(dir, 'dist'))
    writeFileSync(join(dir, 'dist', 'sw.js'), sw)
    writeFileSync(join(dir, 'dist', 'index.html'), '<html></html>')
    plugin.configResolved({ root: dir, build: { outDir: 'dist' } })
    plugin.generateBundle({}, {
      'assets/index-abc123.js': {}, 'assets/index-abc123.css': {}, 'assets/pglite-x1.wasm': {}, 'assets/pglite-x1.data': {},
      'assets/index-abc123.js.map': {}, 'index.html': {}, 'hri-config.json': {}, 'hri-licences.txt': {},
    })
    plugin.closeBundle()
    const out = readFileSync(join(dir, 'dist', 'sw.js'), 'utf8')
    expect(out).not.toContain('__HRI_BUILD__')
    expect(out).toMatch(/const BUILD = "[0-9a-f]{16}"/)
    const files = JSON.parse(/const FILES = (\[.*\])/.exec(out)![1])
    expect(files).toEqual(['./assets/index-abc123.css', './assets/index-abc123.js', './assets/pglite-x1.data', './assets/pglite-x1.wasm'])
    expect(existsSync(join(dir, 'dist', 'sw.js'))).toBe(true)
  })
})
