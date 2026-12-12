// The back office is built on its own, into dist-backoffice, from the same package as the shop program.
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { hygiene, productionMinify, stripCspInDev } from './build/hygiene'

export default defineConfig({
  root: 'backoffice',
  base: './',
  plugins: [react(), hygiene(), stripCspInDev()],
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
  build: {
    outDir: '../dist-backoffice', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 1500,
    // No source maps, no console output, no debugger (see build/hygiene.ts).
    sourcemap: false, rolldownOptions: { output: { minify: productionMinify } },
  },
  worker: { format: 'es' },
  // The back office reuses the shop program's building blocks, which live outside its own folder.
  server: { port: 5174, fs: { allow: ['..'] } },
})
