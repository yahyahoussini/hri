// Sending a shop's report by WhatsApp with nobody tapping. It goes through Meta's WhatsApp Business
// Platform (the "Cloud API"), on an account the SELLER opens and owns: a business portfolio at Meta, a
// WhatsApp Business account, a sending number that is not in use in the WhatsApp app, and a permanent
// access token. Meta charges the seller for each message delivered, by the recipient's country.
//
// A message to someone who did not write first in the last 24 hours must be a TEMPLATE the seller wrote
// and Meta approved. The server therefore never sends free text: it names the seller's template and
// fills its three blanks, in this order:
//
//   {{1}}  the shop's name            {{2}}  the report's title            {{3}}  the report on one line
//
// The template to create at Meta (category "utility"), one version for each language the clients read:
//
//   fr   Bonjour, voici le rapport de {{1}}. {{2}} : {{3}}. Message automatique de HRI.
//   ar   مرحبا، هذا تقرير {{1}}. {{2}}: {{3}}. رسالة تلقائية من HRI.
//   en   Hello, here is the report of {{1}}. {{2}}: {{3}}. Automatic message from HRI.
//
// The token is read from the server's settings at start and lives nowhere else: not in the database,
// not in an answer, not in a line of the log.

export interface WaMessage {
  /** Digits with the country code, no "+": 212661234567. */
  to: string
  /** The client's language in the back office (fr, ar, en). */
  lang: string
  shop: string
  title: string
  /** The report on one line. */
  brief: string
}

export interface WaSender {
  name: string
  /** Hands the message to the company. Throws, with a sentence safe to show the seller, when it is refused. */
  send(m: WaMessage): Promise<{ id: string | null }>
}

export interface MetaSettings {
  token: string
  /** The "phone number ID" Meta shows beside the sending number (not the number itself). */
  phoneId: string
  template: string
  /** Our language → the language code the template was created with at Meta. */
  langs: Record<string, string>
  /** The language used for a client whose own language has no template. */
  first: string
  /** The Graph API version in the address, such as v26.0. */
  version: string
  fetcher?: typeof fetch
  base?: string
}

/** A blank of a template takes no line break, no tab and no run of spaces. */
export const flat = (s: string, max: number): string => {
  const one = String(s ?? '').replace(/\s+/g, ' ').trim()
  return one.length <= max ? one : `${one.slice(0, max - 1).trimEnd()}…`
}

/** A report's text on one line, for a shop whose program did not word one: its lines of figures, joined. */
export function briefOf(body: string, max = 600): string {
  const lines = String(body ?? '').split('\n').map((l) => l.replace(/```/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean)
  // The first line is the title ("shop · period"), the last one the program's signature: neither is a figure.
  const inner = lines.length > 2 ? lines.slice(1, -1) : lines
  let out = ''
  for (const l of inner) {
    const next = out ? `${out} · ${l}` : l
    if (next.length > max) break
    out = next
  }
  return out || flat(inner[0] ?? '', max)
}

/** "fr,ar,en:en_US" → which template language serves each client language. Null when the text is not that. */
export function readLangs(text: string): { langs: Record<string, string>; first: string } | null {
  const langs: Record<string, string> = {}
  let first = ''
  for (const part of text.split(',').map((x) => x.trim()).filter(Boolean)) {
    const m = /^(fr|ar|en)(?::([A-Za-z]{2,3}(?:_[A-Za-z]{2,4})?))?$/.exec(part)
    if (!m) return null
    langs[m[1]] = m[2] ?? m[1]
    first ||= m[1]
  }
  return first ? { langs, first } : null
}

/** The sender over Meta's Cloud API. */
export function metaWhatsApp(o: MetaSettings): WaSender {
  const base = (o.base ?? 'https://graph.facebook.com').replace(/\/+$/, '')
  const url = `${base}/${o.version}/${o.phoneId}/messages`
  return {
    name: 'meta',
    async send(m) {
      const fetcher = o.fetcher ?? globalThis.fetch
      const to = String(m.to).replace(/\D/g, '')
      if (!/^\d{8,15}$/.test(to)) throw new Error('numéro incorrect')
      const code = o.langs[m.lang] ?? o.langs[o.first]
      const stop = new AbortController()
      const timer = setTimeout(() => stop.abort(), 20_000)
      let res: Response
      try {
        res = await fetcher(url, {
          method: 'POST', signal: stop.signal,
          headers: { 'content-type': 'application/json', authorization: `Bearer ${o.token}` },
          body: JSON.stringify({
            messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'template',
            template: { name: o.template, language: { code }, components: [{ type: 'body', parameters: [
              { type: 'text', text: flat(m.shop, 80) || '—' },
              { type: 'text', text: flat(m.title, 120) || '—' },
              { type: 'text', text: flat(m.brief, 700) || '—' },
            ] }] },
          }),
        })
      } catch {
        throw new Error('Meta ne répond pas')
      } finally {
        clearTimeout(timer)
      }
      let body: any = null
      try { body = await res.json() } catch { /* an answer that is not JSON is read by its status alone */ }
      if (!res.ok) {
        const e = body?.error
        // What Meta says of the refusal (a template that does not exist in this language, a number without WhatsApp,
        // a token that ended). Never the token, never the request.
        throw new Error(flat(`Meta ${e?.code ?? res.status} : ${e?.error_data?.details ?? e?.message ?? 'refusé'}`, 280))
      }
      const id = body?.messages?.[0]?.id
      return { id: typeof id === 'string' ? id.slice(0, 200) : null }
    },
  }
}
