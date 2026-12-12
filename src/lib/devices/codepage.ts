// French text as a receipt printer's own character table understands it (ESC t n).
// A thermal printer prints plain text fastest, but only in the one-byte table it was told to use:
// these encoders turn a JavaScript string into those bytes, so "é", "à", "ç" come out right.
// Arabic is never sent this way (the tables for it differ from one printer to the next): see textTicket.ts.

export type Encoding = 'cp850' | 'cp858' | 'cp1252'

/** The number given to ESC t for each table, on Epson and the printers that copy it. */
export const CODE_PAGE: Record<Encoding, number> = { cp850: 2, cp858: 19, cp1252: 16 }

// Characters above 0x7F, by table. Only what French (and money, units) needs; anything else falls back.
const CP850: Record<string, number> = {
  'Ç': 0x80, 'ü': 0x81, 'é': 0x82, 'â': 0x83, 'ä': 0x84, 'à': 0x85, 'å': 0x86, 'ç': 0x87, 'ê': 0x88, 'ë': 0x89,
  'è': 0x8a, 'ï': 0x8b, 'î': 0x8c, 'ì': 0x8d, 'Ä': 0x8e, 'Å': 0x8f, 'É': 0x90, 'æ': 0x91, 'Æ': 0x92, 'ô': 0x93,
  'ö': 0x94, 'ò': 0x95, 'û': 0x96, 'ù': 0x97, 'ÿ': 0x98, 'Ö': 0x99, 'Ü': 0x9a, '£': 0x9c, '×': 0x9e, 'á': 0xa0,
  'í': 0xa1, 'ó': 0xa2, 'ú': 0xa3, 'ñ': 0xa4, 'Ñ': 0xa5, 'ª': 0xa6, 'º': 0xa7, '«': 0xae, '»': 0xaf, 'Á': 0xb5,
  'Â': 0xb6, 'À': 0xb7, 'Ê': 0xd2, 'Ë': 0xd3, 'È': 0xd4, 'Í': 0xd6, 'Î': 0xd7, 'Ï': 0xd8, 'Ó': 0xe0, 'Ô': 0xe2,
  'Ú': 0xe9, 'Û': 0xea, 'Ù': 0xeb, '°': 0xf8, '·': 0xfa, '²': 0xfd, '±': 0xf1, '§': 0xf5,
}
const CP858: Record<string, number> = { ...CP850, '€': 0xd5 }
const CP1252: Record<string, number> = { '€': 0x80, '…': 0x85, 'Œ': 0x8c, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '–': 0x96, '—': 0x97, 'œ': 0x9c, 'Ÿ': 0x9f }
// Latin-1 (0xA0–0xFF) is the same in Windows-1252 and in Unicode.
for (let c = 0xa1; c <= 0xff; c++) CP1252[String.fromCharCode(c)] = c

const TABLES: Record<Encoding, Record<string, number>> = { cp850: CP850, cp858: CP858, cp1252: CP1252 }

/** Characters a printer table may lack, said another way. */
const SPELLED: Record<string, string> = {
  'œ': 'oe', 'Œ': 'OE', '€': 'EUR', '…': '...', '‘': "'", '’': "'", '“': '"', '”': '"', '–': '-', '—': '-', '−': '-',
  '«': '"', '»': '"', '×': 'x', '·': '.', '•': '*',
}
/** Spaces of every width become a plain space; direction marks and joiners disappear. */
const SPACE = /[\u00a0\u2000-\u200a\u202f\u205f\u3000]/
const INVISIBLE = /[\u200b-\u200f\u061c\u2028-\u202e\u2066-\u2069\ufeff]/

/** The bytes of `text` in the printer's table. Never throws: what cannot be printed becomes "?". */
export function encodeText(text: string | null | undefined, enc: Encoding): number[] {
  const table = TABLES[enc]
  const out: number[] = []
  const put = (ch: string): void => {
    const code = ch.codePointAt(0)!
    if (code >= 0x20 && code < 0x7f) { out.push(code); return }
    if (ch === '\n') { out.push(0x0a); return }
    if (SPACE.test(ch)) { out.push(0x20); return }
    if (INVISIBLE.test(ch)) return
    if (table[ch] !== undefined) { out.push(table[ch]); return }
    if (SPELLED[ch]) { for (const c of SPELLED[ch]) put(c); return }
    // A letter with an accent the table lacks: the letter alone.
    const bare = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    if (bare !== ch && bare.length === 1) { put(bare); return }
    out.push(0x3f)
  }
  for (const ch of String(text ?? '')) put(ch)
  return out
}

/** Arabic letters (and its presentation forms): a line that holds them is drawn, not sent as text. */
export const ARABIC = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/
