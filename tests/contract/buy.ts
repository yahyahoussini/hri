// Fixed lists of codes for buying: suppliers, deliveries and their invoices.
export const families: Record<string, string[]> = {
  'purchases.tab_': ['deliveries', 'dues', 'suppliers', 'cheques', 'deposits'],
  'purchases.dep_': ['received', 'returned', 'given', 'back'],
  'purchases.dep_suggest_': ['casier', 'bouteille', 'palette', 'gaz'],
  'purchases.state_': ['paid', 'partial', 'unpaid', 'overdue'],
  'purchases.term_': ['0', '15', '30', '60', 'date'],
  'purchases.method_': ['cash_till', 'cash', 'transfer', 'cheque', 'effet'],
  'purchases.refund_': ['cash_till', 'cash', 'transfer'],
  'purchases.kind_': ['cheque', 'effet'],
  'purchases.cheque_status_': ['holding', 'cleared', 'bounced', 'cancelled'],
  'purchases.entry_': ['opening', 'purchase', 'payment', 'return', 'cheque_bounced', 'adjustment', 'credit_note'],
  'purchases.credit_reason_': ['rebate', 'price', 'damaged', 'other'],
  'purchases.cheque_marked_': ['cleared', 'bounced', 'cancelled'],
  'audit.': ['cheque.cancelled'],
}
