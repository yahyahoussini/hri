// Fixed lists of codes for the orders to suppliers (Achats › Commandes): the states an order shows, its tab, and the
// list's two filters.
export const families: Record<string, string[]> = {
  'reorder.status.': ['draft', 'sent', 'partial', 'received', 'cancelled'],
  'reorder.filter_': ['open', 'all'],
  'purchases.tab_': ['orders'],
}
