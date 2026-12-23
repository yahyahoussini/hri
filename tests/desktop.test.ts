// The desktop program's decisions (desktop/app): which file answers an address, what the page may ask of the computer,
// where a link may lead, and the ticket handed to Windows' print service. Electron itself and Windows are not here:
// desktop/try.mjs opens the real window, and nothing in this repository can stand for a real Windows printer.
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { join, sep } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { desktop } from '../src/lib/desktop'
import { kickDrawer, printTestTicket } from '../src/lib/devices/print'
import { DEFAULT_PREFS } from '../src/lib/devices/prefs'
import { sendSpool, windowsPrinters } from '../src/lib/devices/transport'
import { inviteText, pickInvite } from '../src/lib/local/setup'

const need = createRequire(import.meta.url)
const lib = need('../desktop/app/lib.cjs')
const { spooler, SCRIPT } = need('../desktop/app/spool.cjs')

describe('the program’s own address', () => {
  const root = join(sep, 'site')
  it('gives the program’s files and nothing outside its folder', () => {
    expect(lib.fileFor('hri://app/index.html', root)).toBe(join(root, 'index.html'))
    expect(lib.fileFor('hri://app/', root)).toBe(join(root, 'index.html'))
    expect(lib.fileFor('hri://app/assets/a%20b.js?x=1#y', root)).toBe(join(root, 'assets', 'a b.js'))
    for (const bad of ['hri://app/%2e%2e%2fsecret', 'hri://app/a%5c..%5c..%5csecret', 'hri://app/%00', 'hri://app/%zz', 'hri://other/index.html', 'https://app/index.html', 'file:///etc/passwd', 'nothing']) {
      const f = lib.fileFor(bad, root)
      expect(f === null || f.startsWith(root + sep), bad).toBe(true)
    }
    expect(lib.fileFor('hri://app/%2e%2e%2fsecret', root)).toBeNull()
  })
  it('says what each file is, and cuts a video where asked', () => {
    expect(lib.typeOf('x/zxing_reader.wasm')).toBe('application/wasm')
    expect(lib.typeOf('x/main.JS')).toContain('text/javascript')
    expect(lib.typeOf('x/data.bin')).toBe('application/octet-stream')
    expect(lib.rangeOf('bytes=0-99', 1000)).toEqual({ from: 0, to: 99 })
    expect(lib.rangeOf('bytes=900-', 1000)).toEqual({ from: 900, to: 999 })
    expect(lib.rangeOf('bytes=-10', 1000)).toEqual({ from: 990, to: 999 })
    expect(lib.rangeOf('bytes=2000-', 1000)).toBe(false)
    expect(lib.rangeOf(null, 1000)).toBeNull()
  })
})

describe('what the page may do', () => {
  it('uses the shop’s devices and the camera, never the microphone, and no other site gets anything', () => {
    expect(lib.mayUse('usb', 'hri://app/index.html')).toBe(true)
    expect(lib.mayUse('media', 'hri://app/index.html', { mediaTypes: ['video'] })).toBe(true)
    expect(lib.mayUse('media', 'hri://app/index.html', { mediaTypes: ['video', 'audio'] })).toBe(false)
    expect(lib.mayUse('media', 'hri://app/', { mediaType: 'audio' })).toBe(false)
    expect(lib.mayUse('geolocation', 'hri://app/index.html')).toBe(false)
    for (const other of ['https://example.com/', 'hri://app.example.com/', 'hri://application', undefined]) expect(lib.mayUse('usb', other)).toBe(false)
  })
  it('hands Windows only web pages and e-mails', () => {
    expect(lib.outsideLink('https://wa.me/212600000000?text=a')).toBe('https://wa.me/212600000000?text=a')
    expect(lib.outsideLink('mailto:a@example.com')).toBe('mailto:a@example.com')
    for (const bad of ['file:///C:/Windows/System32/calc.exe', 'javascript:alert(1)', 'http://example.com', 'ms-settings:', 'https://user:pass@example.com', 'x']) expect(lib.outsideLink(bad), bad).toBeNull()
  })
  it('keeps its settings through a damaged file', () => {
    expect(lib.readSettings('{"fullScreen":true,"x":1}')).toEqual({ fullScreen: true })
    expect(lib.readSettings('{broken')).toEqual({ fullScreen: false })
    expect(lib.readSettings('null')).toEqual({ fullScreen: false })
  })
})

describe('a ticket handed to Windows', () => {
  /** Stands for the PowerShell process: answers each line as told. */
  const fake = (answer: (name: string, data: Buffer) => number | 'die') => {
    const got: Array<{ name: string; data: Buffer }> = []
    let starts = 0
    const start = () => {
      starts++
      const c = new EventEmitter() as any
      c.stdin = new PassThrough(); c.stdout = new PassThrough(); c.kill = () => undefined
      c.stdin.setEncoding('utf8')
      c.stdout.write('READY\r\n')
      c.stdin.on('data', (chunk: string) => {
        for (const line of chunk.trim().split('\n')) {
          const [id, name, data] = line.split(' ')
          const job = { name: Buffer.from(name, 'base64').toString('utf8'), data: Buffer.from(data, 'base64') }
          got.push(job)
          const code = answer(job.name, job.data)
          if (code === 'die') c.emit('exit', 1)
          else c.stdout.write(`${id} ${code}\r\n`)
        }
      })
      return c
    }
    return { start, got, starts: () => starts }
  }
  const job = (name: string, bytes: number[]) => lib.rawJob(name, Uint8Array.from(bytes))

  it('sends the bytes as they are, to the printer named, through one process kept open', async () => {
    const f = fake(() => 0), s = spooler(f.start)
    expect(await s.send(job('Imprimante reçu é', [27, 64, 0, 255]))).toBeNull()
    expect(await s.send(job('POS-80', [1]))).toBeNull()
    expect(f.got).toEqual([{ name: 'Imprimante reçu é', data: Buffer.from([27, 64, 0, 255]) }, { name: 'POS-80', data: Buffer.from([1]) }])
    expect(f.starts()).toBe(1)
  })
  it('names what went wrong, and starts again after the process died', async () => {
    let n = 0
    const f = fake((name) => (name === 'gone' ? 1801 : name === 'shut' ? 5 : name === 'odd' ? -1 : n++ === 0 ? 'die' : 0)), s = spooler(f.start)
    expect(await s.send(job('gone', [1]))).toBe('not_found')
    expect(await s.send(job('shut', [1]))).toBe('busy')
    expect(await s.send(job('odd', [1]))).toBe('failed')
    expect(await s.send(job('POS', [1]))).toBe('failed')
    expect(await s.send(job('POS', [1]))).toBeNull()
    expect(f.starts()).toBe(2)
  })
  it('refuses a job that is not one', () => {
    expect(lib.rawJob('', new Uint8Array([1]))).toBeNull()
    expect(lib.rawJob('a\nb', new Uint8Array([1]))).toBeNull()
    expect(lib.rawJob('POS', new Uint8Array(0))).toBeNull()
    expect(lib.rawJob('POS', 'text')).toBeNull()
    expect(lib.rawJob(5, new Uint8Array([1]))).toBeNull()
    // Neither the printer's name nor the ticket is ever part of the script itself.
    expect(SCRIPT).toContain('FromBase64String($p[1])')
  })
})

describe('the shop program inside the desktop program', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  const words = { t: (k: string) => k, money: String, qty: String, date: () => '', dir: 'ltr', lang: 'fr' } as any
  const fault = async (p: Promise<unknown>) => p.then(() => null, (e) => e.fault)

  it('is no desktop program in a browser', async () => {
    expect(desktop()).toBeNull()
    vi.stubGlobal('hriDesktop', { info: () => 1 })
    expect(desktop()).toBeNull()
    expect(await windowsPrinters()).toEqual([])
    expect(await fault(sendSpool(new Uint8Array([1]), 'POS'))).toBe('no_spool')
    expect(await fault(printTestTicket('Hri', words, { ...DEFAULT_PREFS, printer: 'spool', spoolName: 'POS' }))).toBe('no_spool')
  })
  it('opens the drawer and reports a fault through the printer of Windows', async () => {
    const sent: Array<[string, Uint8Array]> = []
    let answer: string | null = null
    vi.stubGlobal('hriDesktop', {
      info: async () => ({}), set: async () => ({}), printers: async () => [{ name: 'POS', label: 'POS-80 Caisse' }],
      printRaw: async (name: string, b: Uint8Array) => { sent.push([name, b]); return answer },
    })
    const prefs = { ...DEFAULT_PREFS, printer: 'spool' as const, spoolName: 'POS', drawer: true }
    expect(await windowsPrinters()).toEqual([{ name: 'POS', label: 'POS-80 Caisse' }])
    await kickDrawer(prefs)
    expect(sent[0][0]).toBe('POS')
    expect([...sent[0][1]].join(' ')).toContain('27 112 0')                // the pulse that opens the drawer
    answer = 'not_found'
    expect(await fault(kickDrawer(prefs))).toBe('not_found')
    answer = 'something else'
    expect(await fault(kickDrawer(prefs))).toBe('failed')
    expect(await fault(kickDrawer({ ...prefs, spoolName: null }))).toBe('not_chosen')
  })
  it('finds the seller’s invitation in a pasted message', () => {
    const part = inviteText({ ref: 'AB12', shop: { name: 'Épicerie Atlas' } })
    expect(pickInvite(`Bonjour, voici votre lien :\nhttps://hri.example.ma/#invite=${part}\nMerci`)).toBe(part)
    expect(pickInvite(`https://hri.example.ma/#invite=${part.slice(0, 12)}`)).toBeNull()
    expect(pickInvite('https://hri.example.ma/#code=HRI1.a.b')).toBeNull()
  })
})
