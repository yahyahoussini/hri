// Demo records: the usual supplier of each packed product (dry goods from Grossiste Central Derb Omar, drinks and
// cleaning goods from Distribution Atlas), an order sent to the Grossiste two days ago by WhatsApp, waiting for its
// goods, and a draft for Distribution Atlas made from the program's suggestion. Achats › Commandes then shows
// both suppliers with something to order, and the dashboard its "À commander".
import type { SeedCtx } from './index'

const CENTRAL = ['Sucre pain 2 kg', 'Sucre granulé 1 kg', 'Huile de table 1 L', 'Huile de table 5 L', 'Thé vert 200 g', 'Farine 5 kg',
  'Semoule fine 1 kg', 'Riz 1 kg', 'Concentré de tomate 400 g', 'Sardines à l’huile 125 g']
const ATLAS = ['Lait UHT 1 L', 'Eau minérale 1,5 L', 'Limonade 1 L', 'Savon de ménage 400 g', 'Lessive en poudre 1 kg', 'Eau de javel 1 L']

export async function seedReorder(ctx: SeedCtx): Promise<void> {
  const { org, gerant, owner, suppliers, products, newId, dateIn, q } = ctx
  const id = (name: string) => products.find((p) => p.name === name)!.id
  for (const name of CENTRAL) await gerant('set_product_supplier', { p_org: org, p_product: id(name), p_supplier: suppliers.central })
  for (const name of ATLAS) await gerant('set_product_supplier', { p_org: org, p_product: id(name), p_supplier: suppliers.atlas })
  await gerant('set_product_supplier', { p_org: org, p_product: id('Thé vert 200 g'), p_supplier: suppliers.central, p_ref: 'GC-TH200' })

  const asLines = (rows: any[]) => rows.map((l) => (l.pack
    ? { product_id: l.product_id, packaging_id: l.pack.id, packs: Math.max(Number(l.packs ?? 1), 1), unit_cost: l.unit_cost }
    : { product_id: l.product_id, qty: Math.max(Number(l.qty), 1), unit_cost: l.unit_cost }))

  // Sent two days ago: sugar and tea by the carton, flour by the sack (fixed, whatever the week's sales were).
  const sent = await gerant('save_supplier_order', { p_org: org, p_order: {
    client_uuid: newId(), supplier_id: suppliers.central, days_cover: 7, wanted_date: dateIn(2), note: 'Livraison au dépôt avant 10 h.',
    lines: asLines(((await gerant('reorder_suggest', { p_org: org, p_supplier: suppliers.central, p_days: 7 })).lines as any[])
      .filter((l) => ['Sucre pain 2 kg', 'Thé vert 200 g', 'Farine 5 kg'].includes(l.name))
      .map((l) => ({ ...l, packs: l.pack ? 2 : null, qty: l.pack ? 0 : 10 }))),
  } })
  await gerant('mark_order_sent', { p_org: org, p_order: sent.id, p_via: 'whatsapp' })
  await q(`update hri.supplier_orders set created_at = now() - interval '2 days', updated_at = now() - interval '2 days',
             sent_at = now() - interval '2 days' + interval '10 minutes' where id = $1`, [sent.id])

  // A draft for Distribution Atlas, from what the program proposes today (two lines at least).
  const atlas = ((await owner('reorder_suggest', { p_org: org, p_supplier: suppliers.atlas, p_days: 7 })).lines as any[])
  const proposed = atlas.filter((l) => l.suggested)
  const lines = proposed.length >= 2 ? proposed : [...proposed, ...atlas.filter((l) => !l.suggested).slice(0, 2 - proposed.length)
    .map((l) => ({ ...l, packs: 1, qty: 12 }))]
  await owner('save_supplier_order', { p_org: org, p_order: {
    client_uuid: newId(), supplier_id: suppliers.atlas, days_cover: 7, note: 'Prévenir avant de passer.', lines: asLines(lines),
  } })
}
