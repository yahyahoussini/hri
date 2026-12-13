// Demo records: two quotes (devis), one sent to Supérette Anfa at the gros price and waiting for an answer,
// one accepted by Épicerie Al Amal and not sold yet, so the dashboard's "Devis en attente" and the till's
// "Transformer en vente" have something to show. The price list needs nothing more: it reads the products.
import type { SeedCtx } from './index'

export async function seedOffers(ctx: SeedCtx): Promise<void> {
  const list = await ctx.gerant<any[]>('list_products', { p_org: ctx.org, p_include_inactive: false })
  const byName = (name: string) => list.find((p) => p.name === name)
  const line = (name: string, qty: number, level: string, pack = false) => {
    const p = byName(name)
    return { product_id: p.id, packaging_id: pack ? p.packagings[0]?.id ?? null : null, qty, price_level: level }
  }

  const sent = await ctx.gerant('save_quote', { p_org: ctx.org, p_quote: {
    client_uuid: ctx.newId(), customer_id: ctx.customers.anfa, valid_until: ctx.dateIn(12),
    note: 'Livraison au magasin sous 48 h. Paiement à la livraison.',
    lines: [line('Huile de table 1 L', 5, 'gros', true), line('Sucre pain 2 kg', 4, 'gros', true), line('Thé vert 200 g', 2, 'gros', true), line('Farine 5 kg', 20, 'gros')],
  } })
  await ctx.gerant('set_quote_status', { p_org: ctx.org, p_quote: sent.id, p_status: 'sent' })

  const accepted = await ctx.owner('save_quote', { p_org: ctx.org, p_quote: {
    client_uuid: ctx.newId(), customer_id: ctx.customers.amal, valid_until: ctx.dateIn(14), discount: 10,
    note: 'Livraison jeudi matin.',
    lines: [line('Lait UHT 1 L', 6, 'gros', true), line('Sardines à l’huile 125 g', 48, 'gros'), line('Semoule fine 1 kg', 10, 'demi_gros')],
  } })
  await ctx.owner('set_quote_status', { p_org: ctx.org, p_quote: accepted.id, p_status: 'sent' })
  await ctx.owner('set_quote_status', { p_org: ctx.org, p_quote: accepted.id, p_status: 'accepted' })

  // Made a few days ago, answered since.
  const back = async (id: string, made: number, answered: number) => {
    await ctx.q(`update hri.quotes set created_at = now() - $2 * interval '1 day', updated_at = now() - $3 * interval '1 day',
                   sent_at = case when sent_at is not null then now() - $2 * interval '1 day' + interval '2 hours' end,
                   decided_at = case when decided_at is not null then now() - $3 * interval '1 day' end
                 where id = $1`, [id, made, answered])
    await ctx.q(`update hri.audit_log set created_at = now() - $2 * interval '1 day' + interval '1 hour'
                 where entity_id = $1 and action like 'quote.%'`, [id, made])
  }
  await back(sent.id, 3, 3)
  await back(accepted.id, 5, 1)
}
