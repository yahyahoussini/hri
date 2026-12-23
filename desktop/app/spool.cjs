// Sends a ticket's bytes straight to a printer installed in Windows ("RAW"), so the paper is cut and the cash drawer
// opens with the printer's usual Windows driver in place and no window to answer. Windows has no command for this:
// its print service (winspool) is called through a small PowerShell process, started with the first ticket and kept
// waiting for the next ones, because starting it takes about a second.
'use strict'
const { spawn } = require('node:child_process')
const { faultOf } = require('./lib.cjs')

const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class HriSpool {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  class DocInfo { public string Name; public string Output; public string Type; }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool OpenPrinterW(string name, out IntPtr h, IntPtr defaults);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern int StartDocPrinterW(IntPtr h, int level, [In] DocInfo info);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr h, byte[] data, int count, out int written);
  static int Err() { int e = Marshal.GetLastWin32Error(); return e == 0 ? -1 : e; }
  public static int Send(string printer, byte[] data) {
    IntPtr h;
    if (!OpenPrinterW(printer, out h, IntPtr.Zero)) return Err();
    try {
      DocInfo d = new DocInfo(); d.Name = "HRI"; d.Type = "RAW";
      if (StartDocPrinterW(h, 1, d) == 0) return Err();
      int result = 0, written;
      if (!StartPagePrinter(h)) result = Err();
      else {
        if (!WritePrinter(h, data, data.Length, out written) || written != data.Length) result = Err();
        EndPagePrinter(h);
      }
      if (!EndDocPrinter(h) && result == 0) result = Err();
      return result;
    } finally { ClosePrinter(h); }
  }
}
"@
[Console]::Out.WriteLine('READY')
while (($line = [Console]::In.ReadLine()) -ne $null) {
  $p = $line.Split(' ')
  try {
    $name = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($p[1]))
    $code = [HriSpool]::Send($name, [Convert]::FromBase64String($p[2]))
  } catch { $code = -1 }
  [Console]::Out.WriteLine($p[0] + ' ' + $code)
}
`

/** Where PowerShell lives, whatever the PATH says. */
const powershell = () => `${process.env.SystemRoot || 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`

/** `start` is the process to talk to; a test puts its own in its place. */
function spooler(start = () => spawn(powershell(), ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })) {
  let child = null
  let next = 1
  let text = ''
  const waiting = new Map()
  const drop = (gone) => {
    if (child !== gone) return
    child = null; text = ''
    for (const done of waiting.values()) done(-1)
    waiting.clear()
  }
  const open = () => {
    if (child) return child
    const c = start()
    child = c
    c.on('error', () => drop(c))
    c.on('exit', () => drop(c))
    c.stdin.on('error', () => drop(c))
    c.stdout.setEncoding('utf8')
    c.stdout.on('data', (chunk) => {
      text += chunk
      let at
      while ((at = text.indexOf('\n')) >= 0) {
        const m = /^(\d+) (-?\d+)\s*$/.exec(text.slice(0, at))
        text = text.slice(at + 1)
        if (m && waiting.has(Number(m[1]))) { waiting.get(Number(m[1]))(Number(m[2])); waiting.delete(Number(m[1])) }
      }
    })
    return c
  }
  return {
    /** Answers null when Windows took the ticket, else what went wrong. */
    send: (job) => new Promise((resolve) => {
      const id = next++
      waiting.set(id, (code) => resolve(faultOf(code)))
      try { open().stdin.write(`${id} ${Buffer.from(job.name, 'utf8').toString('base64')} ${job.data.toString('base64')}\n`) } catch { waiting.delete(id); resolve('failed') }
    }),
    stop: () => { const c = child; child = null; try { c?.stdin.end(); c?.kill() } catch { /* gone already */ } },
  }
}

module.exports = { spooler, SCRIPT }
