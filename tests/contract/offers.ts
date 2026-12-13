// Fixed lists of codes for the price lists and the quotes: the states a quote shows, the dashboard's line,
// the plain refusals (when a refusal comes without its number), and the words of the paper that model.ts
// takes in the paper's own language (French, Arabic or both), whatever the screen's language.
export const families: Record<string, string[]> = {
  'offer.state.': ['draft', 'sent', 'accepted', 'refused', 'expired', 'sold'],
  'offer.': ['sheet_level', 'sheet_for', 'sheet_date', 'valid_on', 'valid_until', 'from_qty'],
  'todo.': ['quotes_waiting'],
  // save_quote picks one of the two in a CASE, which the reading of the SQL does not see.
  'audit.': ['quote.created', 'quote.changed'],
  'err.': ['quote_already_sold.plain', 'quote_expired.plain', 'quote_refused.plain', 'quote_not_accepted.plain'],
}
