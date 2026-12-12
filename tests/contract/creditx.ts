// Fixed lists of codes for the credit notebook's papers: receipts, statements, reminders, the collecting round.
export const families: Record<string, string[]> = {
  'acct.method_': ['cash', 'card', 'cheque', 'effet', 'transfer'],
  'acct.kind_': ['cheque', 'effet'],
  'acct.remind_': ['gentle', 'firm'],
  'acct.tone_': ['gentle', 'firm'],
  'acct.lang_': ['fr', 'ar'],
  'acct.age_': ['30', '60', '90', '90p'],
  'acct.period_': ['month', 'last', '3m', 'all', 'range'],
}
