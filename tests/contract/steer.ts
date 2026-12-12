// Fixed lists of codes for the reports and the day list.
export const families: Record<string, string[]> = {
  'rep.title.': ['day', 'week', 'month', 'year', 'range'],
  'rep.kind.': ['day', 'week', 'month', 'year', 'range'],
  'rep.how.': ['auto', 'manual'],
  'rep.channel.': ['email', 'whatsapp'],
  'rep.status.': ['pending', 'sent', 'failed'],
  'watch.ready.': ['day', 'week', 'month', 'year'],
  'todo.': ['cheques_due', 'stock_out', 'stock_low', 'over_limit', 'bills_overdue', 'bills_week', 'salaries_due', 'supplier_overdue', 'supplier_week', 'report_ready'],
}
