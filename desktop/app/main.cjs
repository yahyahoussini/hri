// HRI as a program of the computer: a window of its own around the very same shop program (its built files are in
// site/), with no browser, no address bar and no internet needed.
//
//   · The files are answered under one address, hri://app, that never changes: the shop's database belongs to it and
//     is kept in the person's Windows profile (%APPDATA%\HRI), apart from the program, so a new version, or taking
//     the program off, leaves the data where it is.
//   · The page is locked in: no other site can load in the window, a link opens outside, and the page reaches the
//     computer only through the four doors of preload.cjs.
//   · The seller's settings file, hri-config.json, is read beside HRI.exe when there is one (the installer puts it
//     there), else the one built in.
'use strict'
const { app, BrowserWindow, dialog, ipcMain, Menu, protocol, session, shell } = require('electron')
const { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } = require('node:fs')
const { open, readFile, stat } = require('node:fs/promises')
const { dirname, join } = require('node:path')
const { ORIGIN, typeOf, fileFor, rangeOf, mayUse, isOurs, outsideLink, readSettings, rawJob } = require('./lib.cjs')
const { spooler } = require('./spool.cjs')

const SITE = join(__dirname, 'site')
const OUTSIDE_CONFIG = app.isPackaged ? join(dirname(process.execPath), 'hri-config.json') : null

protocol.registerSchemesAsPrivileged([{ scheme: 'hri', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }])
// The program goes online only for what the shop asked (its seller's server, a link): no browser upkeep of Google's.
for (const off of ['disable-component-update', 'disable-background-networking', 'disable-domain-reliability', 'no-pings']) app.commandLine.appendSwitch(off)
app.setName('HRI')
app.setAppUserModelId('ma.hri.caisse')

// ───────── What went wrong, for whoever helps the shop (no sale, no name, no code is written there) ─────────
const logFile = () => join(app.getPath('userData'), 'hri.log')
function log(what) {
  try {
    mkdirSync(app.getPath('userData'), { recursive: true })
    if (existsSync(logFile()) && statSync(logFile()).size > 512 * 1024) renameSync(logFile(), `${logFile()}.old`)
    appendFileSync(logFile(), `${new Date().toISOString()} ${String(what).slice(0, 500)}\n`)
  } catch { /* a full disk must not stop the till */ }
}
process.on('uncaughtException', (e) => log(`main: ${e?.stack ?? e}`))
process.on('unhandledRejection', (e) => log(`main: ${e?.stack ?? e}`))

// ───────── This computer's settings ─────────
const settingsFile = () => join(app.getPath('userData'), 'desktop.json')
let settings = null
const load = () => { let text = ''; try { text = readFileSync(settingsFile(), 'utf8') } catch { /* first start */ } return readSettings(text) }
const save = () => { try { writeFileSync(settingsFile(), JSON.stringify(settings)) } catch (e) { log(`settings: ${e.message}`) } }
// Only an installed Windows program starts with the session; elsewhere the switch is not shown.
const canAutoStart = () => process.platform === 'win32' && app.isPackaged
const autoStart = () => canAutoStart() && app.getLoginItemSettings().openAtLogin

// ───────── The program's files ─────────
async function answer(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 })
  let file = fileFor(request.url, SITE)
  if (!file) return new Response(null, { status: 404 })
  if (OUTSIDE_CONFIG && file === join(SITE, 'hri-config.json') && existsSync(OUTSIDE_CONFIG)) file = OUTSIDE_CONFIG
  const headers = { 'Content-Type': typeOf(file), 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' }
  try {
    const size = (await stat(file)).size
    const range = rangeOf(request.headers.get('range'), size)
    if (range === false) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
    if (range) {
      const h = await open(file)
      try {
        const part = Buffer.alloc(range.to - range.from + 1)
        await h.read(part, 0, part.length, range.from)
        return new Response(part, { status: 206, headers: { ...headers, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${range.from}-${range.to}/${size}` } })
      } finally { await h.close() }
    }
    return new Response(await readFile(file), { headers: { ...headers, 'Accept-Ranges': 'bytes' } })
  } catch { return new Response(null, { status: 404 }) }
}

// ───────── A device to choose (the page asked for a USB or serial printer) ─────────
// Electron shows no list of its own.
function choose(win, title, names) {
  if (!names.length) {
    dialog.showMessageBoxSync(win, { type: 'info', title: 'HRI', message: 'Aucun appareil trouvé.', detail: 'Vérifiez qu’il est branché et allumé, puis réessayez.', buttons: ['OK'] })
    return -1
  }
  const shown = names.slice(0, 12)
  const n = dialog.showMessageBoxSync(win, { type: 'question', title: 'HRI', message: title, buttons: [...shown, 'Annuler'], cancelId: shown.length, defaultId: 0, noLink: false })
  return n < shown.length ? n : -1
}

function lockDown(ses, win) {
  ses.setSpellCheckerLanguages([])                              // no dictionary to fetch from the internet
  ses.setSpellCheckerEnabled(false)
  ses.setPermissionRequestHandler((wc, permission, done, details) => done(mayUse(permission, details.requestingUrl || wc?.getURL(), details)))
  ses.setPermissionCheckHandler((wc, permission, origin, details) => mayUse(permission, details?.requestingUrl || origin || wc?.getURL(), details))
  ses.setDevicePermissionHandler((d) => isOurs(d.origin) && (d.deviceType === 'usb' || d.deviceType === 'serial'))
  ses.on('select-usb-device', (event, details, done) => {
    event.preventDefault()
    const list = details.deviceList
    const n = choose(win(), 'Choisissez l’imprimante', list.map((d) => [d.manufacturerName, d.productName].filter(Boolean).join(' ') || `USB ${d.vendorId.toString(16)}:${d.productId.toString(16)}`))
    done(n < 0 ? undefined : list[n].deviceId)
  })
  ses.on('select-serial-port', (event, list, _wc, done) => {
    event.preventDefault()
    const n = choose(win(), 'Choisissez le port de l’imprimante', list.map((p) => [p.displayName, p.portName].filter(Boolean).join(' · ') || p.portId))
    done(n < 0 ? '' : list[n].portId)
  })
}

// ───────── The window ─────────
let main = null
const printer = spooler()

function createWindow() {
  const win = new BrowserWindow({
    title: 'HRI', width: 1280, height: 800, minWidth: 360, minHeight: 560, show: false, backgroundColor: '#ffffff', autoHideMenuBar: true,
    fullscreen: settings.fullScreen,
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false, spellcheck: false, devTools: !app.isPackaged, backgroundThrottling: false },
  })
  main = win
  win.once('ready-to-show', () => { if (!settings.fullScreen) win.maximize(); win.show() })
  win.on('closed', () => { if (main === win) main = null })
  const wc = win.webContents
  wc.setWindowOpenHandler(({ url }) => { const to = outsideLink(url); if (to) void shell.openExternal(to); return { action: 'deny' } })
  wc.on('will-navigate', (e, url) => { if (!isOurs(url)) { e.preventDefault(); const to = outsideLink(url); if (to) void shell.openExternal(to) } })
  wc.on('will-attach-webview', (e) => e.preventDefault())
  wc.on('render-process-gone', (_e, d) => {
    log(`page: ${d.reason} ${d.exitCode}`)
    // Everything saved is on the disk: the page starts again by itself, unless it was closed on purpose.
    if (d.reason !== 'clean-exit' && !win.isDestroyed()) setTimeout(() => { if (!win.isDestroyed()) wc.reload() }, 800)
  })
  wc.on('before-input-event', (e, k) => {
    if (k.type !== 'keyDown') return
    const ctrl = k.control || k.meta
    if (k.key === 'F11') { e.preventDefault(); win.setFullScreen(!win.isFullScreen()) }
    else if (ctrl && (k.key === '+' || k.key === '=')) { e.preventDefault(); wc.setZoomLevel(Math.min(wc.getZoomLevel() + 0.5, 4)) }
    else if (ctrl && k.key === '-') { e.preventDefault(); wc.setZoomLevel(Math.max(wc.getZoomLevel() - 0.5, -3)) }
    else if (ctrl && k.key === '0') { e.preventDefault(); wc.setZoomLevel(0) }
  })
  void win.loadURL(`${ORIGIN}/index.html`)
}

// Answers only our own page, in our own window.
const door = (name, fn) => ipcMain.handle(name, (e, ...args) => {
  if (!main || e.sender !== main.webContents || !isOurs(e.senderFrame?.url)) throw new Error('refused')
  return fn(...args)
})
const state = () => ({ version: app.getVersion(), platform: process.platform, canAutoStart: canAutoStart(), autoStart: autoStart(), fullScreen: settings.fullScreen, dataFolder: app.getPath('userData') })

// One program at a time on the shop's data: a second click on the icon brings the open window back.
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (main) { if (main.isMinimized()) main.restore(); main.focus() } })
  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', () => printer.stop())
  void app.whenReady().then(() => {
    settings = load()
    Menu.setApplicationMenu(null)                               // F10 is a key of the till, not a menu
    protocol.handle('hri', answer)
    lockDown(session.defaultSession, () => main)
    door('hri:info', state)
    door('hri:printers', async () => (process.platform === 'win32' ? (await main.webContents.getPrintersAsync()).map((p) => ({ name: p.name, label: p.displayName || p.name })) : []))
    door('hri:print-raw', async (name, bytes) => {
      const job = rawJob(name, bytes)
      return job && process.platform === 'win32' ? printer.send(job) : 'failed'
    })
    door('hri:set', (patch) => {
      if (typeof patch?.autoStart === 'boolean' && canAutoStart()) app.setLoginItemSettings({ openAtLogin: patch.autoStart })
      if (typeof patch?.fullScreen === 'boolean') { settings.fullScreen = patch.fullScreen; save(); main.setFullScreen(patch.fullScreen) }
      return state()
    })
    createWindow()
  })
}
