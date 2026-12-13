// Demo records: two promotions running (-10 % on the tomato paste, all day; "3 achetés = 2 payés" on the bleach,
// which sells it below cost, so the owner saved it knowingly), loyalty switched on (1 point per 10 DH paid on
// détail lines, a point worth 0,10 DH, from 50 points), and two détail customers holding points (a paper card
// carried over). No sale is made here: the till's week stays as it was.
import type { SeedCtx } from './index'

export async function seedPromo(ctx: SeedCtx): Promise<void> {
  const byName = (name: string) => ctx.products.find((p) => p.name === name)!
  const tomato = byName('Concentré de tomate 400 g')
  const bleach = byName('Eau de javel 1 L')
  const promo = (p: Record<string, unknown>) => ctx.owner('save_promotion', { p_org: ctx.org, p_promo: p })
  const ten = await promo({ name: 'Tomate -10 %', starts_on: ctx.dateIn(-2), ends_on: ctx.dateIn(12), scope: 'products', product_ids: [tomato.id], kind: 'percent', value: 10 })
  const three = await promo({ name: 'Javel 3 pour 2', starts_on: ctx.dateIn(-1), ends_on: ctx.dateIn(20), scope: 'products', product_ids: [bleach.id],
    kind: 'x_for_y', buy_qty: 3, pay_qty: 2, confirm_below_cost: true })
  for (const [id, days] of [[ten.id, 2], [three.id, 1]] as const) {
    await ctx.q(`update hri.promotions set created_at = now() - $2 * interval '1 day' where id = $1`, [id, days])
    await ctx.q(`update hri.audit_log set created_at = now() - $2 * interval '1 day' where entity_id = $1 and action = 'promo.saved'`, [id, days])
  }

  await ctx.owner('set_loyalty', { p_org: ctx.org, p_settings: { enabled: true, dh_per_point: 10, point_value: 0.1, min_use: 50 } })
  await ctx.owner('adjust_points', { p_org: ctx.org, p_customer: ctx.customers.naima, p_points: 180, p_note: 'Carte papier reprise' })
  await ctx.owner('adjust_points', { p_org: ctx.org, p_customer: ctx.customers.snack, p_points: 65, p_note: 'Carte papier reprise' })
}
