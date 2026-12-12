// The demo shop's credit papers: one effet (LCN) in hand and one reminder already sent,
// so the "À encaisser" tab and the customers' list show what they are for.
import type { SeedCtx } from './index'

export async function seedCredit(ctx: SeedCtx) {
  // Supérette Anfa pays part of its debt with an effet falling due in a month.
  await ctx.gerant('record_customer_payment', {
    p_org: ctx.org,
    p_payment: {
      client_uuid: ctx.newId(),
      customer_id: ctx.customers.anfa,
      amount: 1500,
      method: 'effet',
      effet: { bank: 'Attijariwafa bank', number: 'LCN 0458812', due_date: ctx.dateIn(30) },
    },
  })

  // Brahim was reminded two days ago, gently, by WhatsApp.
  await ctx.gerant('record_customer_reminder', {
    p_org: ctx.org, p_customer: ctx.customers.brahim, p_tone: 'gentle', p_channel: 'whatsapp',
  })
  await ctx.q("update hri.customer_reminders set created_at = now() - interval '2 days' where customer_id = $1", [ctx.customers.brahim])
}
