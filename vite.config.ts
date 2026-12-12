import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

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
      files = Object.keys(bundle).filter((f) => !f.endsWith('.map') && f !== 'index.html' && !/(^|\/)(hri-config\.json|hri-licences\.txt|sw\.js)$/.test(f)).sort()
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

export default defineConfig({
  base: './',
  plugins: [react(), serviceWorkerFiles()],
  // PGlite ships its own WebAssembly files; Vite must leave the package as it is.
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  worker: { format: 'es' },
})
