// Demo records: the till's extras. The shop's legal identifiers (printed on invoices), a card
// payment with the reference of the terminal's slip, one invoice already issued, and two tickets
// waiting on hold. Everything goes through the API; nothing here adds debt, a cheque or a till day.
import type { SeedCtx } from './index'

export async function seedTill(ctx: SeedCtx): Promise<void> {
  const { org, owner, youssef, till, products: p, customers, newId } = ctx

  await owner('update_org_settings', { p_org: org, p_settings: {
    address: '12, rue des Oudayas, Derb Sultan', ice: '001234567000089', ticket_footer: 'Merci de votre visite · شكرا على زيارتكم',
  } })
  await owner('set_shop_identity', { p_org: org, p_identity: {
    legal_name: 'Hri Al Baraka SARL', tax_id: '40123456', rc: '389211', patente: '35710042', cnss: '7712054',
    invoice_note: 'Paiement à réception. Marchandise vendue ni reprise ni échangée après 7 jours.',
  } })

  // A walk-in customer paid this morning's ticket with a bank card: the slip's authorisation number is on the ticket.
  await youssef('create_sale', { p_org: org, p_sale: {
    client_uuid: newId(), register_id: till,
    lines: [{ product_id: p[1].id, qty: 2 }, { product_id: p[12].id, qty: 4 }],
    payments: [{ method: 'card', amount: 2 * p[1].prices.detail + 4 * p[12].prices.detail, reference: '284519' }],
  } })

  // Supérette Anfa asked for an invoice for one of last week's tickets.
  const [sale] = await ctx.q<{ id: string }>(
    `select id from hri.sales where customer_id = $1 and status = 'completed' order by created_at limit 1`, [customers.anfa])
  if (sale) {
    await owner('issue_invoice', { p_org: org, p_sale_id: sale.id, p_customer: { address: '45, boulevard d’Anfa, Casablanca', ice: '002345678000041' } })
  }

  // Two customers stepped out and will be back: their tickets wait on the till.
  await youssef('hold_ticket', { p_org: org, p_ticket: {
    client_uuid: newId(), register_id: till, label: 'Monsieur au bonnet bleu', total: 3 * p[4].prices.detail + p[5].prices.detail,
    lines: [{ product_id: p[4].id, qty: 3 }, { product_id: p[5].id, qty: 1 }],
  } })
  await youssef('hold_ticket', { p_org: org, p_ticket: {
    client_uuid: newId(), register_id: till, customer_id: customers.snack, total: 6 * p[10].prices.detail + 2 * p[7].prices.detail,
    lines: [{ product_id: p[10].id, qty: 6 }, { product_id: p[7].id, qty: 2 }],
  } })
}
