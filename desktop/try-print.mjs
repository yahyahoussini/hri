// On Windows: sends bytes to a printer of Windows through app/spool.cjs, for real. It makes its own pretend printer
// (the "Generic / Text Only" driver writing to a file), so nothing comes out on paper, and removes it afterwards.
// Needs an administrator, as on a build machine. What it proves: Windows takes the ticket as it is, byte for byte.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const need = createRequire(import.meta.url)
const { spooler } = need('./app/spool.cjs')
const { rawJob } = need('./app/lib.cjs')
const ps = (script) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: ['ignore', 'pipe', 'inherit'] }).toString()
const check = (what, ok) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) process.exitCode = 1 }

const dir = mkdtempSync(join(tmpdir(), 'hri-print-'))
const file = join(dir, 'ticket.bin'), name = 'HRI essai é'
const s = spooler()
try {
  ps(`Add-PrinterDriver -Name 'Generic / Text Only'; Add-PrinterPort -Name '${file}'; Add-Printer -Name '${name}' -DriverName 'Generic / Text Only' -PortName '${file}'`)
  // ESC @, the French table, "Crème", the drawer's pulse, the cut, and every byte there is.
  const bytes = Uint8Array.from([27, 64, 27, 116, 2, 67, 114, 0x8a, 109, 101, 10, 27, 112, 0, 25, 250, 29, 86, 66, 0, ...Array.from({ length: 256 }, (_, i) => i)])
  check('Windows takes the ticket', (await s.send(rawJob(name, bytes))) === null)
  let got = null
  for (let i = 0; i < 60 && !(got && got.length >= bytes.length); i++) { await new Promise((r) => setTimeout(r, 500)); if (existsSync(file)) try { got = readFileSync(file) } catch { /* still being written */ } }
  check('the ticket arrives byte for byte', !!got && Buffer.compare(got, Buffer.from(bytes)) === 0)
  if (got && got.length !== bytes.length) console.log(`sent ${bytes.length}, got ${got.length}`)
  check('a printer that does not exist is said so', (await s.send(rawJob('nothing by that name', bytes))) === 'not_found')
} finally {
  s.stop()
  try { ps(`Remove-Printer -Name '${name}'; Start-Sleep 1; Remove-PrinterPort -Name '${file}'`) } catch { /* the build machine is thrown away */ }
  try { rmSync(dir, { recursive: true, force: true }) } catch { /* same */ }
}
