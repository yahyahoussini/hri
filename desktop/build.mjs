// Packs the built shop program (../dist, from `npm run build` at the root) as a Windows program and its installer:
//
//   npm run build                       at the root: the shop program, as for the web
//   cd desktop && npm ci && npm run build
//
// makes desktop/out/HRI-Setup-<version>.exe. Works on Windows, Linux and macOS; needs NSIS (makensis).
//   --dir            stop after the program's folder, with no installer
//   --platform=linux the same program for this Linux machine, to try it (with --dir)
//   --quick          a larger installer, made in seconds, to try things
//   --site=<folder>  another built site than ../dist
//   --config=<file>  the seller's hri-config.json to build in
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { packager } from '@electron/packager'
import { FuseV1Options, FuseVersion, flipFuses } from '@electron/fuses'

const here = dirname(fileURLToPath(import.meta.url))
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const has = (name) => process.argv.includes(`--${name}`)
const platform = arg('platform') ?? 'win32'
const site = resolve(arg('site') ?? join(here, '..', 'dist'))
const out = join(here, 'out')
const version = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8')).version
const electron = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8')).devDependencies.electron

if (!existsSync(join(site, 'index.html'))) throw new Error(`${site} holds no built program: run "npm run build" at the root first.`)

/** An .ico holding PNG pictures (Windows reads them since Vista). */
function ico(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length)
  head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4)
  let at = head.length
  pngs.forEach((png, i) => {
    const w = png.readUInt32BE(16), h = png.readUInt32BE(20), e = 6 + 16 * i
    head[e] = w >= 256 ? 0 : w; head[e + 1] = h >= 256 ? 0 : h
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6); head.writeUInt32LE(png.length, e + 8); head.writeUInt32LE(at, e + 12)
    at += png.length
  })
  return Buffer.concat([head, ...pngs])
}
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : [join(dir, f.name)]))

// ───────── The program: the shell (app/) with the site inside ─────────
rmSync(out, { recursive: true, force: true })
const work = join(out, 'app')
mkdirSync(work, { recursive: true })
cpSync(join(here, 'app'), work, { recursive: true })
writeFileSync(join(work, 'package.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(here, 'app', 'package.json'), 'utf8')), version }, null, 2))
cpSync(site, join(work, 'site'), { recursive: true })
if (arg('config')) cpSync(resolve(arg('config')), join(work, 'site', 'hri-config.json'))
const icon = join(out, 'hri.ico')
writeFileSync(icon, ico([readFileSync(join(here, 'icon-48.png')), readFileSync(join(here, 'icon-256.png'))]))

const [folder] = await packager({
  dir: work, out: join(out, 'packed'), name: 'HRI', executableName: 'HRI', platform, arch: 'x64', electronVersion: electron,
  appVersion: version, appBundleId: 'ma.hri.caisse', icon, asar: true, prune: false, quiet: true, overwrite: true,
  win32metadata: { CompanyName: 'HRI', ProductName: 'HRI', FileDescription: 'HRI', InternalName: 'HRI', OriginalFilename: 'HRI.exe' },
})
// Windows' own words (the print window, a file to save) in the program's three languages; the other fifty go.
for (const f of readdirSync(join(folder, 'locales'))) if (!['fr.pak', 'ar.pak', 'en-US.pak'].includes(f)) rmSync(join(folder, 'locales', f))
// The doors Electron leaves open by default, shut for good in the .exe: it cannot be used as a plain Node, nor
// opened to a debugger from the command line, and it loads the program only from its own archive.
await flipFuses(join(folder, platform === 'win32' ? 'HRI.exe' : 'HRI'), {
  version: FuseVersion.V1,
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
  [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
})
console.log(`Program: ${folder}`)

// ───────── The installer ─────────
if (!has('dir')) {
  const all = files(folder)
  const list = join(out, 'uninstall-files.nsh')
  const win = (f) => relative(folder, f).split(/[\\/]/).join('\\')
  const dirs = [...new Set(all.map((f) => dirname(win(f).replaceAll('\\', '/'))))].filter((d) => d !== '.')
    .flatMap((d) => d.split('/').map((_, i, p) => p.slice(0, i + 1).join('\\')))
  writeFileSync(list, [
    ...all.map((f) => `Delete "$INSTDIR\\${win(f)}"`),
    ...[...new Set(dirs)].sort((a, b) => b.length - a.length).map((d) => `RMDir "$INSTDIR\\${d}"`),
  ].join('\n') + '\n')
  const setup = join(out, `HRI-Setup-${version}.exe`)
  const size = Math.round(all.reduce((n, f) => n + statSync(f).size, 0) / 1024)
  const makensis = process.env.MAKENSIS ?? (process.platform === 'win32' && existsSync('C:\\Program Files (x86)\\NSIS\\makensis.exe') ? 'C:\\Program Files (x86)\\NSIS\\makensis.exe' : 'makensis')
  execFileSync(makensis, ['-V2', '-INPUTCHARSET', 'UTF8', `-DVERSION=${version}`, `-DAPPDIR=${folder}`, `-DICON=${icon}`, `-DOUTFILE=${setup}`, `-DSIZE_KB=${size}`, `-DFILELIST=${list}`, ...(has('quick') ? ['-DQUICK'] : []), join(here, 'installer.nsi')], { stdio: 'inherit' })
  console.log(`Installer: ${setup} (${Math.round(statSync(setup).size / 1048576)} MB)`)
}
