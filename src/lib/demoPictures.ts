// Pictures for the made-up shop of the demonstration: small flat drawings made here, in code.
// No photo and no brand: a sugar loaf, a bottle, a sack… enough to show what the till looks
// like once a shop has put pictures on its products. A few products are left without one on
// purpose, so the demonstration also shows how those look beside the others.
import type { Picture, Pictures } from './pictures'

const svg = (inner: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" width="320" height="320"><rect width="160" height="160" fill="#fff"/>` +
  `<ellipse cx="80" cy="140" rx="46" ry="6" fill="#0b1437" opacity=".07"/>${inner}</svg>`

const bottle = (body: string, cap: string, label: string) => svg(
  `<rect x="70" y="20" width="20" height="12" rx="3" fill="${cap}"/><path d="M72 32h16v14c0 6 12 10 12 24v62a8 8 0 0 1-8 8H68a8 8 0 0 1-8-8V70c0-14 12-18 12-24z" fill="${body}"/>` +
  `<rect x="60" y="82" width="40" height="30" fill="${label}"/><rect x="66" y="90" width="28" height="4" rx="2" fill="#fff" opacity=".8"/><rect x="66" y="99" width="18" height="4" rx="2" fill="#fff" opacity=".6"/>`)

const jug = (body: string, cap: string, label: string) => svg(
  `<rect x="58" y="24" width="24" height="12" rx="3" fill="${cap}"/><path d="M48 44a8 8 0 0 1 8-8h40c14 0 22 10 22 24v72a8 8 0 0 1-8 8H56a8 8 0 0 1-8-8z" fill="${body}"/>` +
  `<path d="M96 50c7 0 12 5 12 12v20H96z" fill="#fff" opacity=".55"/><rect x="48" y="92" width="70" height="30" fill="${label}"/><rect x="56" y="101" width="40" height="5" rx="2.5" fill="#fff" opacity=".8"/>`)

const box = (body: string, top: string, band: string) => svg(
  `<path d="M44 46l12-12h60l-12 12z" fill="${top}"/><path d="M104 46l12-12v94l-12 12z" fill="${body}" opacity=".75"/><rect x="44" y="46" width="60" height="94" rx="2" fill="${body}"/>` +
  `<rect x="44" y="78" width="60" height="30" fill="${band}"/><circle cx="74" cy="93" r="9" fill="#fff" opacity=".85"/>`)

const sack = (body: string, band: string) => svg(
  `<path d="M62 30c6 6 30 6 36 0l4 10c-8 6-36 6-44 0z" fill="${band}"/><path d="M58 42c10 6 34 6 44 0 12 16 18 40 18 62 0 22-12 36-40 36s-40-14-40-36c0-22 6-46 18-62z" fill="${body}"/>` +
  `<rect x="56" y="80" width="48" height="26" rx="4" fill="${band}"/><rect x="63" y="88" width="34" height="4" rx="2" fill="#fff" opacity=".85"/><rect x="63" y="96" width="22" height="4" rx="2" fill="#fff" opacity=".6"/>`)

const cone = (paper: string) => svg(
  `<path d="M80 18c10 0 16 8 18 18l16 92a8 8 0 0 1-8 10H54a8 8 0 0 1-8-10l16-92c2-10 8-18 18-18z" fill="#f4f6fb"/>` +
  `<path d="M53 96h54l7 32a8 8 0 0 1-8 10H54a8 8 0 0 1-8-10z" fill="${paper}"/><path d="M66 40c4-10 10-14 14-14" stroke="#fff" stroke-width="5" stroke-linecap="round" fill="none"/>`)

const carton = (body: string, band: string) => svg(
  `<path d="M52 52l14-22h28l14 22z" fill="${band}"/><rect x="74" y="22" width="12" height="10" rx="2" fill="#0b1437" opacity=".25"/><rect x="52" y="52" width="56" height="88" rx="3" fill="${body}"/>` +
  `<rect x="52" y="84" width="56" height="28" fill="${band}"/><circle cx="80" cy="98" r="8" fill="#fff" opacity=".9"/>`)

const can = (body: string, label: string) => svg(
  `<rect x="50" y="42" width="60" height="96" rx="8" fill="${body}"/><ellipse cx="80" cy="44" rx="30" ry="8" fill="#d9dde8"/><ellipse cx="80" cy="44" rx="22" ry="5" fill="#eef0f6"/>` +
  `<rect x="50" y="68" width="60" height="46" fill="${label}"/><circle cx="80" cy="91" r="13" fill="#fff" opacity=".9"/><circle cx="80" cy="91" r="8" fill="${body}"/>`)

const tin = (body: string, label: string) => svg(
  `<rect x="30" y="64" width="100" height="62" rx="14" fill="#c9ced9"/><rect x="34" y="60" width="92" height="56" rx="12" fill="${body}"/><rect x="44" y="70" width="72" height="36" rx="7" fill="${label}"/>` +
  `<path d="M56 96c10-14 30-16 44-4-12 8-30 10-44 4z" fill="#fff" opacity=".9"/><circle cx="92" cy="90" r="2" fill="${label}"/>`)

const bar = (body: string, shade: string) => svg(
  `<rect x="34" y="72" width="92" height="56" rx="14" fill="${shade}"/><rect x="34" y="62" width="92" height="56" rx="14" fill="${body}"/><rect x="52" y="78" width="56" height="24" rx="8" fill="#fff" opacity=".45"/>`)

const bowl = (grain: string, dark: string) => {
  let dots = ''
  const spots = [[58, 74], [70, 66], [82, 62], [94, 66], [104, 74], [64, 82], [76, 76], [88, 74], [98, 82], [72, 88], [86, 86], [80, 70]]
  spots.forEach(([x, y], i) => { dots += `<circle cx="${x}" cy="${y}" r="6" fill="${i % 3 === 0 ? dark : grain}"/>` })
  return svg(`${dots}<path d="M34 86h92c0 30-18 50-46 50S34 116 34 86z" fill="#e9ecf5"/><path d="M34 86h92c0 6-1 11-2 16H36c-1-5-2-10-2-16z" fill="#d3d8e6"/>`)
}

/** The drawing for a demo product, by its French name; a product missing here simply has no picture. */
const DRAWINGS: Record<string, string> = {
  'Sucre pain 2 kg': cone('#1A1BBF'),
  'Sucre granulé 1 kg': sack('#f1f3f9', '#3A6BFF'),
  'Huile de table 1 L': bottle('#f6c445', '#b54708', '#067647'),
  'Huile de table 5 L': jug('#f6c445', '#b54708', '#067647'),
  'Thé vert 200 g': box('#067647', '#0a8f5a', '#f6c445'),
  'Farine 5 kg': sack('#fbf3e3', '#b54708'),
  'Lait UHT 1 L': carton('#f4f7ff', '#3A6BFF'),
  'Eau minérale 1,5 L': bottle('#bfe1ff', '#3A6BFF', '#1A1BBF'),
  'Limonade 1 L': bottle('#7ad08a', '#067647', '#f6c445'),
  'Concentré de tomate 400 g': can('#d92d20', '#f6c445'),
  'Sardines à l’huile 125 g': tin('#3A6BFF', '#1A1BBF'),
  'Savon de ménage 400 g': bar('#e8d9a8', '#cdbb82'),
  'Lessive en poudre 1 kg': box('#3A6BFF', '#5b86ff', '#d92d20'),
  'Lentilles (vrac)': bowl('#a9672e', '#8a5223'),
  'Pois chiches (vrac)': bowl('#e9c98a', '#d6b06a'),
}

/** The pictures of the demo shop's products, from their ids and French names. */
export function demoPictures(products: Array<{ id: string; name: string }>, at = new Date()): Pictures {
  const out: Pictures = []
  for (const p of products) {
    const drawing = DRAWINGS[p.name]
    if (!drawing) continue
    const text = new TextEncoder().encode(drawing)
    const bytes = new Uint8Array(new ArrayBuffer(text.length))
    bytes.set(text)
    const picture: Picture = { type: 'image/svg+xml', w: 320, h: 320, at: at.toISOString(), bytes }
    out.push([p.id, picture])
  }
  return out
}
