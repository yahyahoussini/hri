import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { hygiene, productionMinify, stripCspInDev } from './build/hygiene'
import { hardenBuild } from './build/obfuscate'

/**
 * Fills the two marks of the hand-written service worker (public/sw.js) once the build is written:
 * the build's id, and the list of the program's files to keep for working offline. The settings
 * file and the list of stopped licences are never in that list.
 */
function serviceWorkerFiles(): Plugin {
  let outDir = 'dist'
  let files: string[] = []
  return {
    name: 'hri-service-worker-files',
    apply: 'build',
    configResolved(c) { outDir = resolve(c.root, c.build.outDir) },
    generateBundle(_options, bundle) {
      // The help videos are never part of the install: the service worker keeps one only once it was played.
      files = Object.keys(bundle).filter((f) => !f.endsWith('.map') && f !== 'index.html' && !f.startsWith('videos/') && !/(^|\/)(hri-config\.json|hri-licences\.txt|sw\.js)$/.test(f)).sort()
    },
    closeBundle() {
      const sw = join(outDir, 'sw.js')
      if (!existsSync(sw)) return
      const text = readFileSync(sw, 'utf8')
      const index = existsSync(join(outDir, 'index.html')) ? readFileSync(join(outDir, 'index.html'), 'utf8') : ''
      const build = createHash('sha256').update(text).update(index).update(files.join('\n')).digest('hex').slice(0, 16)
      writeFileSync(sw, text
        .replace("'__HRI_BUILD__'", JSON.stringify(build))
        .replace('[/*__HRI_FILES__*/]', JSON.stringify(files.map((f) => `./${f}`))))
    },
  }
}

/**
 * Builds the seller's public keys into the page: HRI_LICENCE_KEYS (keys separated by commas or spaces)
 * fills <meta name="hri-licence-keys">. A shop program built this way trusts those keys and no other.
 */
export function licenceKeys(value = process.env.HRI_LICENCE_KEYS ?? ''): Plugin {
  const items = value.split(/[\s,]+/).filter(Boolean)
  const bad = items.filter((k) => !/^[A-Za-z0-9_-]{40,200}$/.test(k))
  if (bad.length) throw new Error(`HRI_LICENCE_KEYS holds something that is not a public key: ${bad[0].slice(0, 20)}…`)
  return {
    name: 'hri-licence-keys',
    transformIndexHtml(html) {
      if (!items.length) return html
      return html.replace(/(<meta name="hri-licence-keys" content=")[^"]*(")/, `$1${[...new Set(items)].join(',')}$2`)
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [react(), serviceWorkerFiles(), licenceKeys(), hardenBuild(), hygiene(), stripCspInDev()],
  // PGlite ships its own WebAssembly files; Vite must leave the package as it is.
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
  // No source maps, no console output, no debugger in what goes to shops (see build/hygiene.ts).
  build: { target: 'es2022', chunkSizeWarningLimit: 1500, sourcemap: false, rolldownOptions: { output: { minify: productionMinify } } },
  worker: { format: 'es' },
})
