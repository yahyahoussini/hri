// The online server, built into dist-server/server.mjs for Node 22 on the seller's own machine.
// Everything of ours is inside the one file; the database engine (it loads its own files from its
// package) and the optional mail library stay outside and are installed next to it from the small
// package.json this build writes.
import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'

const root = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))

/** Writes the package.json the server's folder needs: what to install, how to start. */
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

export default defineConfig({
  plugins: [serverPackage()],
  // The shop program's public files (its settings file, its icons) have no place next to the server.
  publicDir: false,
  ssr: { noExternal: true, external: ['@electric-sql/pglite', 'nodemailer'] },
  build: {
    ssr: 'server/main.ts',
    outDir: 'dist-server', emptyOutDir: true, target: 'node22', minify: false, sourcemap: false,
    rolldownOptions: { output: { format: 'es', entryFileNames: 'server.mjs' } },
  },
})
