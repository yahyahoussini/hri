// The back office as the seller's server serves it: the same program, built to call that server
// instead of keeping its database in the browser. It lands next to the server, in dist-server/public.
import { mergeConfig } from 'vite'
import base from './vite.backoffice.config'

export default mergeConfig(base, {
  define: { 'import.meta.env.VITE_HRI_REMOTE': JSON.stringify('1') },
  build: { outDir: '../dist-server/public', emptyOutDir: true },
})
