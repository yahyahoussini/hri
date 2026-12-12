// What the back office and the shop program say to each other without any server:
// the invitation link (#invite=), the activation link (#code=), the shop's activation request
// (a line "HRI-REQ:<ref or ->:<computer code>"), and the messages that carry them, in the client's language.
import { translate } from '../../../src/lib/i18n'
import { toB64u } from '../../../src/lib/licence'
import type { Lang } from '../../../src/lib/types'

export interface InviteDevices {
  printer?: { width: 58 | 80; link: 'usb' | 'serial' | 'browser' }
  drawer?: boolean
  scanner?: boolean
  card?: boolean
}
export interface Invite {
  v: 1
  ref?: string
  lang?: Lang
  shop?: { name?: string; city?: string; phone?: string; ice?: string }
  seller?: { name?: string; phone?: string; whatsapp?: string; email?: string }
  devices?: InviteDevices
}

/** A link into the shop program: `<address>/#<what>`, or `<address>#<what>` when the address names an .html page. */
export function shopLink(base: string, hash: string): string {
  const b = base.trim().split('#')[0].replace(/\/+$/, '')
  return /\.html?$/i.test(b) ? `${b}#${hash}` : `${b}/#${hash}`
}

const clean = <T extends Record<string, unknown>>(o: T): Partial<T> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '')) as Partial<T>

export function inviteLink(base: string, invite: Invite): string {
  const body: Invite = { v: 1, ...clean({ ref: invite.ref, lang: invite.lang }) }
  if (invite.shop) body.shop = clean(invite.shop)
  if (invite.seller) body.seller = clean(invite.seller)
  if (invite.devices) body.devices = invite.devices
  return shopLink(base, `invite=${toB64u(new TextEncoder().encode(JSON.stringify(body)))}`)
}

export const activationLink = (base: string, code: string): string => shopLink(base, `code=${code}`)

export const REF_RE = /^[A-Z0-9]{4,12}$/

/**
 * Reads what the shop sent: its whole message (the line HRI-REQ:<ref or ->:<code>), or only the computer's code.
 * Gives null when neither is there.
 */
export function parseRequest(text: string): { ref: string | null; code: string } | null {
  const m = /HRI-REQ:([A-Za-z0-9]{4,12}|-):([A-Za-z0-9]{4}-?[A-Za-z0-9]{4})(?![A-Za-z0-9])/.exec(text)
  if (m) {
    const ref = m[1] === '-' ? null : m[1].toUpperCase()
    return { ref, code: formatDevice(m[2]) }
  }
  const only = text.trim().replace(/[\s-]/g, '')
  if (/^[A-Za-z0-9]{8}$/.test(only)) return { ref: null, code: formatDevice(only) }
  return null
}
const formatDevice = (raw: string): string => {
  const d = raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  return `${d.slice(0, 4)}-${d.slice(4, 8)}`
}

// ── Messages ──────────────────────────────────────────────────────────────────────────────

/** Every message the back office prepares, and the blanks each one may use. */
export const TEMPLATES: Record<string, string[]> = {
  invite: ['shop', 'owner', 'link', 'seller', 'seller_phone'],
  code: ['shop', 'terms', 'link', 'code', 'seller'],
  renewed: ['shop', 'until', 'link', 'code', 'seller'],
  ending: ['shop', 'until', 'amount', 'seller', 'seller_phone'],
  trial: ['shop', 'until', 'offer', 'seller', 'seller_phone'],
  grace: ['shop', 'until', 'amount', 'seller', 'seller_phone'],
  late_soft: ['shop', 'amount', 'since', 'seller', 'seller_phone'],
  late_firm: ['shop', 'amount', 'since', 'seller', 'seller_phone'],
  backup: ['shop', 'last', 'seller'],
}
export type TemplateId = keyof typeof TEMPLATES
export const TEMPLATE_IDS = Object.keys(TEMPLATES) as TemplateId[]
export const LANGS: Lang[] = ['fr', 'ar', 'en']

export type Templates = Partial<Record<string, Partial<Record<Lang, string>>>>

/** The text of a template in one language: the seller's own, or the program's. */
export function templateText(lang: Lang, id: string, own?: Templates | null): string {
  const mine = own?.[id]?.[lang]
  return mine && mine.trim() ? mine : translate(lang, `bo.tpl.${id}`) ?? ''
}

/** Puts the values in the blanks; a blank with no value is left out. */
export function fill(text: string, vars: Record<string, string | number | null | undefined>): string {
  return text.replace(/\{([a-z_]+)\}/g, (all, k: string) => (k in vars ? String(vars[k] ?? '') : all))
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

export const message = (lang: Lang, id: string, vars: Record<string, string | number | null | undefined>, own?: Templates | null): string =>
  fill(templateText(lang, id, own), vars)

/** The subject of the e-mail that carries a message. */
export const subjectOf = (lang: Lang, id: string, shop: string): string => translate(lang, `bo.tpl_subject.${id}`, { shop }) ?? shop

const LOCALE: Record<Lang, string> = { fr: 'fr-MA', ar: 'ar-MA', en: 'en-GB' }

/** Money and dates in the client's language, for the messages (which leave the program). */
export function fmtMoney(lang: Lang, n: number | string | null | undefined): string {
  const v = Number(n ?? 0)
  const s = new Intl.NumberFormat(lang === 'en' ? 'en-GB' : 'fr-MA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v)
  return `${s} ${lang === 'ar' ? 'درهم' : 'DH'}`
}
export function fmtDate(lang: Lang, iso: string | null | undefined): string {
  if (!iso) return ''
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00Z`) : new Date(iso)
  return new Intl.DateTimeFormat(LOCALE[lang], { day: '2-digit', month: '2-digit', year: 'numeric', numberingSystem: 'latn', timeZone: 'UTC' }).format(d)
}

export const langOf = (v: unknown): Lang => (v === 'ar' || v === 'en' ? v : 'fr')
