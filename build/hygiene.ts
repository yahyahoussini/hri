// What a production build of either program must not carry: source maps, console output, `debugger`,
// the hooks that tests and development use to hand settings in (globalThis.__HRI_…__), and anything
// that hands the database or the session to the page's global object.
//
// Three parts:
//   productionMinify  the minifier's options: drop console.* and debugger in every file, ours and the libraries'.
//   hygiene()         a plug-in that, in a production build only, turns every read of a test hook into
//                     `undefined` and then refuses to finish a build that still carries a hook, a source map
//                     or a source map's link. A build that breaks this rule fails instead of shipping.
//   stripCspInDev()   the development server injects inline scripts (hot reload) that the page's
//                     Content-Security-Policy refuses: the policy is left out while developing, and kept in builds.
import type { Plugin } from 'vite'

/** The minifier's options for production builds (Vite passes them to its own minifier). */
export const productionMinify = {
  compress: { dropConsole: true, dropDebugger: true },
  mangle: true,
} as const

/** Reads of the test hooks, in the shapes the compiler leaves them: globalThis.__HRI_X__, (globalThis).__HRI_X__, window.__HRI_X__. */
const HOOK_READ = /\(?\b(?:globalThis|window|self)\)?\s*\.\s*(__HRI_[A-Z0-9_]+__)\b/g
/** Any trace of a test hook's name left in a built file. */
export const HOOK_NAME = /__HRI_(?!BUILD__|FILES__)[A-Z0-9_]+__/
/** Code that would hand something of the program to the page's global object. */
export const GLOBAL_WRITE = /\b(?:window|globalThis|self)\s*\.\s*(?:hri|HRI|db|shop|session|pg|pglite|driver|__hri\w*)\s*=(?!=)/

/** What the minifier leaves of the console: references (`out = console.log.bind(console)`, `logger = console.log`). */
const CONSOLE_REF = /\bconsole\s*\.\s*(?:log|warn|error|info|debug|trace|dir|table|group|groupEnd|time|timeEnd|assert)\b(?:\s*\.\s*bind\s*\(\s*console\s*\))?/g

/**
 * Turns every read of a test hook into `void 0` (the hooks are for tests and development only), and every
 * remaining reference to the console into a function that does nothing: the libraries only print with them.
 */
export function stripHooks(code: string): string {
  return code.replace(HOOK_READ, 'void 0').replace(CONSOLE_REF, '(()=>{})')
}

export function hygiene(): Plugin {
  let production = false
  return {
    name: 'hri-hygiene',
    apply: 'build',
    enforce: 'post',
    configResolved(c) { production = c.mode === 'production' },
    renderChunk(code) {
      if (!production) return null
      const out = stripHooks(code)
      return out === code ? null : { code: out, map: null }
    },
    generateBundle(_o, bundle) {
      if (!production) return
      for (const [name, item] of Object.entries(bundle)) {
        if (name.endsWith('.map')) { delete bundle[name]; continue }
        if (item.type !== 'chunk') continue
        const hook = HOOK_NAME.exec(item.code)
        if (hook) this.error(`${name} still carries the test hook ${hook[0]}`)
        if (/[#@]\s*sourceMappingURL=/.test(item.code)) this.error(`${name} links to a source map`)
        const leak = GLOBAL_WRITE.exec(item.code)
        if (leak) this.error(`${name} hands something to the page's global object: ${leak[0]}`)
      }
    },
  }
}

/** Leaves the Content-Security-Policy out of the page while developing (the dev server's inline scripts would be refused). */
export function stripCspInDev(): Plugin {
  return {
    name: 'hri-csp-dev',
    apply: 'serve',
    transformIndexHtml(html) {
      return html.replace(/\s*<meta http-equiv="Content-Security-Policy"[^>]*>/i, '')
    },
  }
}
