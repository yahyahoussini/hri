// Demo records: stock work beyond the week of selling.
//   · olives sold loose, with no printed barcode: the shop gave them one of its own codes (200…);
//   · two losses: bottles of oil broken in the shop, milk past its date;
//   · a count of the drinks shelf started by a cashier and saved as a draft, waiting for the gérant.
import type { SeedCtx } from './index'

export async function seedStock(ctx: SeedCtx): Promise<void> {
  const { owner, gerant, khadija, org, shop, products, q } = ctx

  // ── A product with a code of the shop's own ──
  const families: any[] = await gerant('list_families', { p_org: org })
  const loose = families.find((f) => f.name.startsWith('Vrac'))
  await owner('upsert_product', { p_org: org, p_product: {
    name: 'Olives vertes (vrac)', name_ar: 'زيتون أخضر بالميزان', family_id: loose?.id ?? null, sku: 'HRI-019',
    unit: 'kg', sold_by_weight: true, vat_rate: 20, price_detail: 30, price_demi_gros: 28, price_gros: 27, cost_price: 23.5, min_stock: 5,
    make_barcode: true, opening_stock: { warehouse_id: shop, qty: 18 },
  } })

  // ── Two losses, a few days back ──
  const oil = products[2]   // Huile de table 1 L
  const milk = products[8]  // Lait UHT 1 L
  const losses = [
    { product: oil, qty: 2, reason: 'breakage', note: 'Carton tombé de l’étagère', daysAgo: 4 },
    { product: milk, qty: 3, reason: 'expiry', note: 'Date dépassée, retirés du rayon', daysAgo: 2 },
  ]
  for (const l of losses) {
    const r = await gerant('record_stock_loss', { p_org: org, p_loss: {
      client_uuid: ctx.newId(), warehouse_id: shop, product_id: l.product.id, qty: l.qty, reason: l.reason, note: l.note,
    } })
    const at = `now() - interval '${l.daysAgo} days' - interval '3 hours'`
    await q(`update hri.stock_losses set created_at = ${at} where id = $1`, [r.id])
    await q(`update hri.stock_movements set created_at = ${at} where ref_type = 'stock_loss' and ref_id = $1`, [r.id])
  }

  // ── A count of the drinks, saved as a draft ──
  const drinks = families.find((f) => f.name === 'Boissons')
  if (!drinks) return
  const draft = await khadija('start_count_draft', { p_org: org, p_draft: { id: ctx.newId(), warehouse_id: shop, family_id: drinks.id, note: 'Rayon boissons' } })
  const sheet = await khadija('get_count_draft', { p_org: org, p_draft: draft.id })
  const expected = (name: string) => Number((sheet.products as any[]).find((p) => p.name === name)?.expected_qty ?? 0)
  const lines = [
    { name: 'Eau minérale 1,5 L', counted: expected('Eau minérale 1,5 L') },
    { name: 'Lait UHT 1 L', counted: Math.max(expected('Lait UHT 1 L') - 2, 0) },
  ].map((x) => ({ product_id: (sheet.products as any[]).find((p) => p.name === x.name)?.id, counted_qty: x.counted })).filter((x) => x.product_id)
  if (lines.length) await khadija('save_count_lines', { p_org: org, p_draft: draft.id, p_lines: lines })
  await q(`update hri.count_drafts set created_at = now() - interval '1 day', updated_at = now() - interval '20 hours' where id = $1`, [draft.id])
}
