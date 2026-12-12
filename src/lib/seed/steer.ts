// Demo records: the reports kept by day and by week, and the latest ones waiting to be sent.
// Played last, once the week of selling, buying and paying is in place.
import type { SeedCtx } from './index'

export async function seedSteer(ctx: SeedCtx): Promise<void> {
  // Where the owner gets the reports.
  await ctx.owner('update_org_settings', { p_org: ctx.org, p_settings: { report_email: 'patron@hri.example', report_whatsapp: '0612345678' } })

  // Every report that is due is kept, as the app does at start; the freshest ones wait to be sent.
  for (let round = 0; round < 25; round++) {
    const r = await ctx.owner<{ more: boolean }>('close_due_reports', { p_org: ctx.org })
    if (!r.more) break
  }

  // The demo's week rarely holds a whole Monday-to-Sunday: keep last week's report by hand, as an owner would.
  const weeks = await ctx.owner<unknown[]>('list_reports', { p_org: ctx.org, p_kind: 'week', p_limit: 1 })
  if (weeks.length === 0) await ctx.owner('archive_report', { p_org: ctx.org, p_kind: 'week', p_day: ctx.dateIn(-7) })
}
