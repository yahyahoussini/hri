// The protected modules, put through the very transform a production build gives them, still do their job:
// they are loaded through Vite with the build's plug-in switched on, and the licence round trip, a shop's
// activation and the guards run on the transformed code.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer, transformWithOxc, type ViteDevServer } from 'vite'
import { hardenBuild, isProtected, obfuscateModule, OBFUSCATION } from '../build/obfuscate'

const ROOT = join(__dirname, '..')
const MODULES = ['/src/lib/licence.ts', '/src/lib/local/licenceCode.ts', '/src/lib/config.ts', '/src/lib/local/shop.ts',
  '/src/lib/guard/index.ts', '/src/lib/guard/second.ts', '/src/lib/guard/p256.ts', '/src/lib/guard/sha256.ts', '/src/lib/guard/heal.ts']
let server: ViteDevServer

beforeAll(async () => {
  server = await createServer({
    configFile: false, root: ROOT, logLevel: 'silent', appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    plugins: [hardenBuild({ always: true })],
  })
}, 120_000)
afterAll(async () => { await server?.close() })

const DAY = 86_400_000
const ymd = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10)

describe('the transform', () => {
  it('covers exactly the licence and guard modules', () => {
    for (const m of MODULES) expect(isProtected(join(ROOT, m)), m).toBe(true)
    for (const m of ['/src/lib/local/engine.ts', '/src/screens/Till.tsx', '/src/lib/api.ts', '/src/lib/licenceDemoKey.ts']) expect(isProtected(join(ROOT, m)), m).toBe(false)
  })

  it('uses no trick that changes how or how fast the code runs', () => {
    for (const k of ['controlFlowFlattening', 'deadCodeInjection', 'selfDefending', 'debugProtection', 'disableConsoleOutput', 'renameGlobals', 'renameProperties'] as const) {
      expect(OBFUSCATION[k], k).toBe(false)
    }
  })

  it('leaves each protected module unreadable: its texts and local names are gone', async () => {
    for (const m of MODULES) {
      const out = await server.transformRequest(m, { ssr: true })
      expect(out, m).toBeTruthy()
      const src = readFileSync(join(ROOT, m), 'utf8')
      // Texts longer than a few letters of the source do not appear as such.
      const texts = [...src.matchAll(/'([A-Za-z][A-Za-z ]{12,})'/g)].map((x) => x[1])
      for (const t of texts.slice(0, 10)) expect(out!.code, `${m}: ${t}`).not.toContain(t)
      expect(out!.code, m).not.toContain('__HRI_CONFIG__')
    }
  })

  it('gives the same output for the same source (builds can be compared)', async () => {
    const js = (await transformWithOxc(readFileSync(join(ROOT, 'src/lib/licence.ts'), 'utf8'), 'licence.ts')).code
    expect(obfuscateModule(js, '/x/src/lib/licence.ts')).toBe(obfuscateModule(js, '/y/src/lib/licence.ts'))
  })
})

describe('the transformed code still works', () => {
  it('signs and reads a code, refuses another computer, an expired code and a changed code', async () => {
    const L = await server.ssrLoadModule('/src/lib/licence.ts')
    const C = await server.ssrLoadModule('/src/lib/local/licenceCode.ts')
    const K = await server.ssrLoadModule('/src/lib/licenceDemoKey.ts')
    const base = { v: 1, id: 'L-000310', client: 'Hanout Al Amal', kind: 'monthly', issued: ymd(0), until: ymd(30), grace: 7, tills: 1, modules: ['credit'], device: 'AAAA-BBBB', service_until: null }
    const code: string = await L.signLicence(base, K.DEMO_PRIVATE_JWK)
    expect(await L.readLicence(code, [K.DEMO_PUBLIC_KEY])).toMatchObject({ ok: true, licence: { id: 'L-000310', device: 'AAAA-BBBB' } })
    const now = new Date()
    expect(await C.checkCode(code, { keys: [K.DEMO_PUBLIC_KEY], device: 'AAAA-BBBB', inUse: null, now })).toMatchObject({ ok: true })
    expect(await C.checkCode(code, { keys: [K.DEMO_PUBLIC_KEY], device: 'ZZZZ-ZZZZ', inUse: null, now })).toMatchObject({ ok: false, problem: 'device' })
    const old: string = await L.signLicence({ ...base, issued: ymd(-90), until: ymd(-60) }, K.DEMO_PRIVATE_JWK)
    expect(await C.checkCode(old, { keys: [K.DEMO_PUBLIC_KEY], device: 'AAAA-BBBB', inUse: null, now })).toMatchObject({ ok: false, problem: 'expired' })
    const [p, body, sig] = code.split('.')
    const changed = JSON.parse(Buffer.from(body, 'base64url').toString())
    const forged = `${p}.${L.toB64u(new TextEncoder().encode(JSON.stringify({ ...changed, tills: 9 })))}.${sig}`
    expect(await C.checkCode(forged, { keys: [K.DEMO_PUBLIC_KEY], device: 'AAAA-BBBB', inUse: null, now })).toMatchObject({ ok: false, problem: 'signature' })
    // The second reader, transformed too.
    const G = await server.ssrLoadModule('/src/lib/guard/second.ts')
    expect(G.secondRead(code, [K.DEMO_PUBLIC_KEY])).toMatchObject({ good: true, licence: { id: 'L-000310' } })
    expect(G.secondRead(forged, [K.DEMO_PUBLIC_KEY])).toEqual({ good: false, why: 'seal' })
  })

  it('reads the settings file the same way', async () => {
    const F = await server.ssrLoadModule('/src/lib/config.ts')
    const K = await server.ssrLoadModule('/src/lib/licenceDemoKey.ts')
    expect(F.readConfig({ mode: 'local', demoKey: true })).toMatchObject({ mode: 'local', keySource: 'demo', licencePublicKeys: [K.DEMO_PUBLIC_KEY] })
    expect(F.readConfig(null)).toMatchObject({ mode: 'local', keySource: 'none', trialDays: 14 })
  })

  it('opens a shop, activates it and guards it', async () => {
    const F = await server.ssrLoadModule('/src/lib/config.ts')
    const S = await server.ssrLoadModule('/src/lib/local/shop.ts')
    const L = await server.ssrLoadModule('/src/lib/licence.ts')
    const K = await server.ssrLoadModule('/src/lib/licenceDemoKey.ts')
    const G = await server.ssrLoadModule('/src/lib/guard/index.ts')
    const shop = await S.openLocalShop(F.readConfig({ mode: 'local', storage: 'memory', demoKey: true }))
    try {
      await shop.createShop({ name: 'Hanout Al Amal', city: 'Agadir', phone: '', owner: 'Khalid', pin: '1234' })
      const code: string = await L.signLicence({ v: 1, id: 'L-000311', client: 'Hanout Al Amal', kind: 'yearly', issued: ymd(0), until: ymd(365), grace: 7, tills: 2, modules: ['credit', 'stock'], device: shop.device, service_until: null }, K.DEMO_PRIVATE_JWK)
      expect(await shop.applyCode(code)).toMatchObject({ ok: true })
      expect(shop.summary.shop.state).toBe('ok')
      const g = await G.startGuards(shop, { everyMs: 3_600_000 })
      expect(g.repaired).toEqual([])
      expect(G.guardVerdict()).toMatchObject({ ok: true, reason: 'ok', licenceId: 'L-000311' })
      g.stop()
    } finally {
      await shop.close()
    }
  })
})
