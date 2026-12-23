// The online server as a seller receives it: built into a folder of its own, far from this project's
// node_modules, then started with the settings of docs/server.md. A folder that lacks the database engine does not start at all, and nothing
// else here would notice: the other server tests run the source, not the built file.
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { build } from 'vite'

const ROOT = join(__dirname, '..')
let dir = '', data = '', port = 0, child: ChildProcess | null = null, said = ''

function files(d: string): string[] {
  return readdirSync(d).flatMap((f) => {
    const p = join(d, f)
    return statSync(p).isDirectory() ? files(p) : [p]
  })
}

const freePort = () => new Promise<number>((done, fail) => {
  const s = createServer()
  s.once('error', fail)
  s.listen(0, '127.0.0.1', () => { const a = s.address(); s.close(() => done(typeof a === 'object' && a ? a.port : 0)) })
})

/** The settings of docs/server.md, part 3. */
const settings = { TZ: 'Africa/Casablanca', HRI_PUBLIC_URL: 'https://office.example.ma', HRI_ADMIN_IPS: '203.0.113.10', HRI_TRUST_PROXY: '1' }

const ask = async (path: string, from: string, init: RequestInit = {}) => {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), 'x-forwarded-for': from } })
  return { status: r.status, text: await r.text() }
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'hri-server-'))
  data = mkdtempSync(join(tmpdir(), 'hri-server-data-'))
  const before = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try {
    await build({ configFile: join(ROOT, 'vite.server.config.ts'), root: ROOT, mode: 'production', logLevel: 'silent', build: { outDir: dir, emptyOutDir: true } })
  } finally {
    process.env.NODE_ENV = before
  }
  port = await freePort()
  // Only what the service would have: the settings file, a path, and this try's own port and folder.
  const env = { PATH: process.env.PATH ?? '', ...settings, HRI_DATA_DIR: data, HRI_PORT: String(port), HRI_SETUP_CODE: 'a phrase for this one try' }
  child = spawn(process.execPath, ['server.mjs'], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout?.on('data', (d) => { said += String(d) })
  child.stderr?.on('data', (d) => { said += String(d) })
  for (let i = 0; i < 240 && child.exitCode === null && !/listening on/.test(said); i++) await new Promise((r) => setTimeout(r, 250))
}, 600_000)

afterAll(async () => {
  if (child && child.exitCode === null) {
    const gone = new Promise((r) => child!.once('exit', r))
    child.kill('SIGTERM')
    await Promise.race([gone, new Promise((r) => setTimeout(r, 5000))])
  }
  for (const d of [dir, data]) if (d) rmSync(d, { recursive: true, force: true })
})

describe('the built server folder, on a machine with Node and nothing else', () => {
  it('carries the database engine the tests ran against, without maps or type files', () => {
    const here = JSON.parse(readFileSync(join(ROOT, 'node_modules/@electric-sql/pglite/package.json'), 'utf8')) as { version: string }
    const there = join(dir, 'node_modules/@electric-sql/pglite')
    expect((JSON.parse(readFileSync(join(there, 'package.json'), 'utf8')) as { version: string }).version).toBe(here.version)
    expect(existsSync(join(there, 'LICENSE'))).toBe(true)
    const kept = files(there)
    expect(kept.some((f) => f.endsWith('.wasm'))).toBe(true)
    expect(kept.filter((f) => /\.(map|d\.ts|d\.cts)$/.test(f))).toEqual([])
    // The folder's own package.json names that same version.
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
    expect(pkg.dependencies['@electric-sql/pglite'].replace(/^\^/, '')).toBe(here.version)
  })

  it('starts from the settings of the guide and says where it listens and where it keeps its data', () => {
    expect(said).toMatch(new RegExp(`listening on 127\\.0\\.0\\.1:${port}, reached as https://office\\.example\\.ma`))
    expect(said).toContain(`data in ${data}`)
    expect(said).toContain('back office addresses: 203.0.113.10 (read from X-Forwarded-For)')
    expect(said).not.toMatch(/ERR_MODULE_NOT_FOUND|Cannot find package/)
    expect(child?.exitCode).toBeNull()
  })

  it('answers the seller\'s address, hides the back office from any other, and asks a shop for its link', async () => {
    expect((await ask('/api/server', '203.0.113.10')).text).toContain('bo_not_signed_in')
    expect((await ask('/api/server', '198.51.100.7')).status).toBe(404)
    // A visitor who sends the seller's address in the header himself: the last address is the one that counts.
    expect((await ask('/api/server', '203.0.113.10, 198.51.100.7')).status).toBe(404)
    const hello = await ask('/shop/v1/hello', '198.51.100.7', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect(hello.status).toBe(401)
    expect(hello.text).toContain('srv_not_linked')
  })

  it('writes its database in the data folder and nowhere in its own', () => {
    expect(existsSync(join(data, 'db'))).toBe(true)
    expect(readdirSync(dir).sort()).toEqual(['node_modules', 'package.json', 'server.mjs'])
  })
})
