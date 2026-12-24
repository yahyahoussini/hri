// On Windows: sends bytes to a printer of Windows through app/spool.cjs, for real. It makes its own pretend printer
// (a network one at this computer's own address, as many ticket printers are, answered here), so nothing comes out on
// paper, and removes it afterwards.
// Needs an administrator, as on a build machine. What it proves: Windows takes the ticket as it is, byte for byte.
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'

const need = createRequire(import.meta.url)
const { spooler } = need('./app/spool.cjs')
const { rawJob } = need('./app/lib.cjs')
const ps = (script) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: ['ignore', 'pipe', 'inherit'] }).toString()
const check = (what, ok) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) process.exitCode = 1 }

const name = 'HRI essai é', port = 'HRI essai'
let got = Buffer.alloc(0)
const paper = createServer((c) => { c.on('data', (d) => { got = Buffer.concat([got, d]) }); c.on('error', () => undefined) })
await new Promise((r) => paper.listen(0, '127.0.0.1', r))
const s = spooler()
try {
  ps(`Add-PrinterDriver -Name 'Generic / Text Only'; Add-PrinterPort -Name '${port}' -PrinterHostAddress '127.0.0.1' -PortNumber ${paper.address().port}; Add-Printer -Name '${name}' -DriverName 'Generic / Text Only' -PortName '${port}'`)
  // ESC @, the French table, "Crème", the drawer's pulse, the cut, and every byte there is.
  const bytes = Uint8Array.from([27, 64, 27, 116, 2, 67, 114, 0x8a, 109, 101, 10, 27, 112, 0, 25, 250, 29, 86, 66, 0, ...Array.from({ length: 256 }, (_, i) => i)])
  check('Windows takes the ticket', (await s.send(rawJob(name, bytes))) === null)
  for (let i = 0; i < 120 && got.length < bytes.length; i++) await new Promise((r) => setTimeout(r, 500))
  const same = Buffer.compare(got, Buffer.from(bytes)) === 0
  check('the ticket arrives byte for byte', same)
  if (!same) console.log(`sent ${bytes.length}, got ${got.length}: ${got.toString('hex')}\n${ps(`Get-Printer -Name '${name}' | Format-List PrinterStatus, PortName; Get-PrintJob -PrinterName '${name}' | Format-List *`)}`)
  check('a printer that does not exist is said so', (await s.send(rawJob('nothing by that name', bytes))) === 'not_found')
} finally {
  s.stop()
  try { ps(`Remove-Printer -Name '${name}'; Start-Sleep 1; Remove-PrinterPort -Name '${port}'`) } catch { /* the build machine is thrown away */ }
  paper.close(); paper.unref()
}
