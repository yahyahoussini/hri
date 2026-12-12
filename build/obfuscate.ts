// A build that is hard to read: the modules that hold the licence and the program's own checks are put
// through javascript-obfuscator in production builds, with conservative options. The rest of the program is
// left to the normal minifier.
//
// Conservative means: local names renamed, the texts moved into an encoded table read through one small
// function (cached), and nothing that changes how the code runs: no control-flow flattening, no dead code,
// no self-defending code, no debugger traps, no console blocking, exported names and property names kept.
// Those other tricks can freeze or slow a browser, or break on the next browser version; speed and no bugs
// come first.
//
// On by default in production builds. HRI_HARDEN=0 switches it off (for a build to debug).
import JavaScriptObfuscator from 'javascript-obfuscator'
import type { Plugin } from 'vite'
import { stripHooks } from './hygiene'

/** The modules that are made hard to read. */
export const PROTECTED: RegExp[] = [
  /\/src\/lib\/licence\.ts$/,
  /\/src\/lib\/guard\/[^/]+\.ts$/,
  /\/src\/lib\/local\/shop\.ts$/,
  /\/src\/lib\/local\/licenceCode\.ts$/,
  /\/src\/lib\/config\.ts$/,
]

export const isProtected = (id: string): boolean => {
  const path = id.split('?')[0].replace(/\\/g, '/')
  return PROTECTED.some((r) => r.test(path))
}

/** A fixed seed per file, so the same source always gives the same build. */
function seedOf(id: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193) }
  return (h >>> 0) % 1_000_000_007
}

type Options = NonNullable<Parameters<typeof JavaScriptObfuscator.obfuscate>[1]>

export const OBFUSCATION: Options = {
  target: 'browser',
  sourceType: 'module',
  compact: true,
  // Names: local variables, parameters and functions only. Top-level and exported names, and every
  // property name, stay as they are, so the rest of the program still finds them.
  identifierNamesGenerator: 'mangled-shuffled',
  renameGlobals: false,
  renameProperties: false,
  transformObjectKeys: false,
  // Texts in one encoded table, read through a small cached function.
  stringArray: true,
  stringArrayEncoding: ['base64'],
  stringArrayThreshold: 0.8,
  stringArrayRotate: true,
  stringArrayShuffle: true,
  stringArrayIndexShift: true,
  stringArrayWrappersCount: 1,
  stringArrayWrappersType: 'variable',
  stringArrayCallsTransform: false,
  splitStrings: false,
  // Nothing that changes how fast or how the code runs.
  controlFlowFlattening: false,
  deadCodeInjection: false,
  selfDefending: false,
  debugProtection: false,
  disableConsoleOutput: false,
  numbersToExpressions: false,
  simplify: true,
  unicodeEscapeSequence: false,
  sourceMap: false,
}

/** Puts one module's JavaScript through the obfuscator (the test hooks are taken out first). */
export function obfuscateModule(code: string, id = 'module'): string {
  return JavaScriptObfuscator.obfuscate(stripHooks(code), { ...OBFUSCATION, seed: seedOf(id.replace(/\\/g, '/').replace(/^.*\/src\//, 'src/')) }).getObfuscatedCode()
}

export interface HardenOptions {
  /** Default: on, unless HRI_HARDEN=0. */
  enabled?: boolean
  /** Also when serving (tests load the protected modules through it, exactly as the build transforms them). */
  always?: boolean
}

export function hardenBuild(o: HardenOptions = {}): Plugin {
  const enabled = o.enabled ?? process.env.HRI_HARDEN !== '0'
  let production = !!o.always
  return {
    name: 'hri-harden',
    enforce: 'post',
    ...(o.always ? {} : { apply: 'build' as const }),
    configResolved(c) { if (!o.always) production = c.mode === 'production' },
    transform(code, id) {
      if (!enabled || !production || !isProtected(id)) return null
      return { code: obfuscateModule(code, id), map: null }
    },
  }
}
