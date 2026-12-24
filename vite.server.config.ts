// The online server, built into dist-server/server.mjs for Node 22 on the seller's own machine.
// Everything of ours is inside the one file. The database engine loads its own files from its package,
// so it stays a package: this build copies it beside the server, in dist-server/node_modules, and the
// folder starts on a machine that has Node and nothing else. The optional mail library is the one thing
// installed there, by whoever wants reports mailed.
import { cpSync, existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

const root = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))

/** Writes the folder's package.json: how to start, the engine's version, the optional mail library. */
function serverPackage(): Plugin {
  return {
    name: 'hri-server-package',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset', fileName: 'package.json',
        source: `${JSON.stringify({
          name: 'hri-server', version: root.version, private: true, type: 'module',
          engines: { node: '>=22' },
          scripts: { start: 'node server.mjs' },
          dependencies: { '@electric-sql/pglite': root.dependencies['@electric-sql/pglite'] },
          optionalDependencies: { nodemailer: '^6.9.0 || ^7.0.0' },
        }, null, 2)}\n`,
      })
    },
  }
}

/**
 * Puts the database engine beside the server: the very files the tests ran against, with nothing fetched
 * on the server's machine. Source maps and type files, which Node never loads, stay behind.
 */
export function engineBesideServer(): Plugin {
  let outDir = 'dist-server'
  return {
    name: 'hri-server-engine',
    apply: 'build',
    configResolved(c) { outDir = resolve(c.root, c.build.outDir) },
    closeBundle() {
      const from = fileURLToPath(new URL('./node_modules/@electric-sql/pglite', import.meta.url))
      if (!existsSync(join(from, 'package.json'))) throw new Error('The database engine is not installed here: run "npm ci" before building the server.')
      cpSync(from, join(outDir, 'node_modules', '@electric-sql', 'pglite'), {
        recursive: true, dereference: true,
        filter: (src) => !/\.(map|d\.ts|d\.cts)$/.test(src),
      })
    },
  }
}

export default defineConfig({
  plugins: [serverPackage(), engineBesideServer()],
  // The shop program's public files (its settings file, its icons) have no place next to the server.
  publicDir: false,
  ssr: { noExternal: true, external: ['@electric-sql/pglite', 'nodemailer'] },
  build: {
    ssr: 'server/main.ts',
    outDir: 'dist-server', emptyOutDir: true, target: 'node22', minify: false, sourcemap: false,
    rolldownOptions: { output: { format: 'es', entryFileNames: 'server.mjs' } },
  },
})
