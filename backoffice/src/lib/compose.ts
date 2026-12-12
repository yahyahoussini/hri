// The messages the back office prepares for a client, in his language, from what it knows:
// his file, the seller's settings, and (for a code) the licence just signed.
import { translate } from '../../../src/lib/i18n'
import type { Lang } from '../../../src/lib/types'
import { activationLink, fmtDate, fmtMoney, inviteLink, langOf, message, subjectOf, type InviteDevices, type Templates } from './links'

type Row = Record<string, any>
export interface Seller { name: string | null; phone: string | null; whatsapp: string | null; email: string | null }
export interface Ctx { shopUrl: string | null; seller: Seller; sellerName: string; templates: Templates }

export interface Prepared {
  kind: string
  lang: Lang
  text: string
  subject: string
  phone: string | null
  email: string | null
  link: string | null
}

const phoneOf = (c: Row): string | null => c.whatsapp || c.phone || null

function base(ctx: Ctx, c: Row, kind: string, vars: Record<string, string | number | null | undefined>, link: string | null): Prepared {
  const lang = langOf(c.lang)
  const all = { shop: c.shop_name, owner: c.owner_name ?? '', seller: ctx.sellerName, seller_phone: ctx.seller.phone ?? ctx.seller.whatsapp ?? '', link: link ?? '', ...vars }
  return { kind, lang, text: message(lang, kind, all, ctx.templates), subject: subjectOf(lang, kind, c.shop_name), phone: phoneOf(c), email: c.email ?? null, link }
}

/** The invitation: the link that opens the shop program with the shop already filled in. */
export function invitation(ctx: Ctx, c: Row): Prepared {
  const lang = langOf(c.lang)
  const link = ctx.shopUrl ? inviteLink(ctx.shopUrl, {
    v: 1, ref: c.ref, lang,
    shop: { name: c.shop_name, city: c.city ?? undefined, phone: phoneOf(c) ?? undefined, ice: c.ice ?? undefined },
    seller: { name: ctx.seller.name ?? ctx.sellerName, phone: ctx.seller.phone ?? undefined, whatsapp: ctx.seller.whatsapp ?? undefined, email: ctx.seller.email ?? undefined },
    devices: (c.equipment ?? undefined) as InviteDevices | undefined,
  }) : null
  return base(ctx, c, 'invite', {}, link)
}

/** A code just made: the activation link, and the code in plain for typing. */
export function codeMessage(ctx: Ctx, c: Row, licence: Row, terms: (lang: Lang) => string, renewed = false): Prepared {
  const lang = langOf(c.lang)
  const link = ctx.shopUrl ? activationLink(ctx.shopUrl, licence.code) : null
  return base(ctx, c, renewed ? 'renewed' : 'code', { code: licence.code, terms: terms(lang), until: fmtDate(lang, licence.until) }, link)
}

/** A reminder or an offer, from the client's line. */
export function reminder(ctx: Ctx, c: Row, kind: string, offer?: Row | null): Prepared {
  const lang = langOf(c.lang)
  const owed = Number(c.owed ?? 0)
  const vars: Record<string, string> = {
    until: fmtDate(lang, c.paid_until),
    amount: fmtMoney(lang, kind === 'ending' || kind === 'grace' ? (owed > 0 ? owed : Number(c.price ?? 0)) : owed),
    since: fmtDate(lang, c.owed_since),
    last: c.last_backup_at ? fmtDate(lang, c.last_backup_at) : translate(lang, 'bo.msg.no_backup') ?? '',
    offer: offer ? `${offer.name} · ${fmtMoney(lang, offer.price)}` : translate(lang, 'bo.msg.offer_ask') ?? '',
  }
  return base(ctx, c, kind, vars, null)
}
