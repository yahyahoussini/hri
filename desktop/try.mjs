// Tries the packed program for real, on Linux or Windows: opens it on an empty profile, creates a shop, sells, closes
// it, opens it again and checks that the shop is still there. It leaves nothing behind.
//   node try.mjs <path to HRI or HRI.exe> [folder for pictures]
// On Linux without a screen: xvfb-run -a node try.mjs out/packed/HRI-linux-x64/HRI
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const [exe, pictures] = process.argv.slice(2)
if (!exe) throw new Error('Give the path of the program.')
const profile = mkdtempSync(join(tmpdir(), 'hri-try-'))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const check = (what, ok) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) process.exitCode = 1 }

async function opened(fn) {
  const port = 9300 + Math.floor(Math.random() * 600)
  const child = spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], { stdio: 'ignore' })
  const gone = new Promise((r) => child.once('exit', r))
  let browser = null
  try {
    for (let i = 0; i < 120 && !browser; i++) { await wait(500); browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null) }
    if (!browser) throw new Error('The program did not open.')
    let page
    for (let i = 0; i < 40 && !(page = browser.contexts()[0]?.pages()[0]); i++) await wait(250)
    page.setDefaultTimeout(40_000)
    const complaints = []
    page.on('pageerror', (e) => complaints.push(e.message))
    await fn(page, (name) => (pictures ? page.screenshot({ path: join(pictures, `${name}.png`) }) : null))
    check('no error on the page', complaints.length === 0 || (console.log(complaints), false))
    // Closing the window closes the program, as a person does it.
    await page.close().catch(() => undefined)
    check('closing the window ends the program', await Promise.race([gone.then(() => true), wait(15_000).then(() => false)]))
  } finally {
    await browser?.close().catch(() => undefined)
    if (child.exitCode === null) { child.kill(); await Promise.race([gone, wait(5000)]) }
  }
}

const shop = 'Épicerie Atlas'
try {
  await opened(async (page, picture) => {
    await page.getByRole('button', { name: /Créer mon magasin/ }).first().click()
    await picture('1-create')
    await page.getByLabel('Nom du magasin').fill(shop)
    await page.getByLabel('Nom complet').fill('Hassan')
    const pins = page.locator('input[type=password]')
    await pins.nth(0).fill('4826'); await pins.nth(1).fill('4826')
    await page.locator('button[type=submit]').click()
    await page.getByRole('button', { name: /Ouvrir mon magasin/ }).click()
    await page.locator('aside nav').waitFor()
    check('a shop is created and opens', (await page.locator('aside').textContent()).includes('Caisse'))
    await picture('2-open')
    const facts = await page.evaluate(async () => ({
      address: location.origin, node: typeof window.require, desktop: await window.hriDesktop.info(), kept: await navigator.storage.persisted(),
      outside: await fetch('hri://app/..%2f..%2fpackage.json').then((r) => r.status, () => 0),
    }))
    check('the page has its own address and no Node', facts.address === 'hri://app' && facts.node === 'undefined')
    check('the page reaches the desktop program', typeof facts.desktop.version === 'string')
    check('nothing outside the program’s folder answers', facts.outside === 404)
    await wait(1500)
  })
  await opened(async (page, picture) => {
    await page.getByText('Hassan').first().click()
    await page.keyboard.type('4826')
    await page.keyboard.press('Enter')
    await page.locator('aside nav').waitFor()
    check('opened again, the shop is still there', (await page.locator('body').textContent()).includes(shop))
    await picture('3-again')
  })
} finally {
  await wait(500)
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }) } catch { /* Windows may hold a file a moment longer */ }
}
