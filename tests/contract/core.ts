// Fixed lists of codes shown by the frame, the till, the credit book, the stock screens and the team screen.
export const families: Record<string, string[]> = {
  'permgroup.': ['till', 'credit', 'cash', 'stock', 'reports', 'team'],
  'audit.': ['cash.cash_in', 'cash.cash_out', 'cheque.deposited', 'cheque.cleared', 'cheque.bounced', 'team.paused', 'team.reactivated'],
  'ledger.': ['opening', 'sale', 'payment', 'return', 'void', 'cheque_bounced', 'adjustment'],
  'move.': ['opening', 'sale', 'return', 'void', 'purchase', 'supplier_return', 'transfer_in', 'transfer_out', 'adjustment', 'inventory', 'loss'],
  'role.': ['owner', 'gerant', 'caissier'],
  'level.': ['detail', 'demi_gros', 'gros'],
  'method.': ['cash', 'card', 'cheque', 'transfer', 'credit'],
  'unit.': ['piece', 'kg', 'l', 'm'],
  'nav.': ['dashboard', 'reports', 'till', 'tickets', 'customers', 'purchases', 'stock', 'cash', 'charges', 'staff', 'team', 'settings'].flatMap((n) => [n, `${n}.short`]),
  'nav.group.': ['steer', 'sell', 'buy', 'stock', 'money', 'people', 'setup'],
  'module.': ['till', 'credit', 'stock', 'purchases', 'charges', 'staff', 'reports', 'backup'],
  'boot.': ['engine', 'schema', 'data'],
  'signin.': ['owner', 'gerant', 'caissier'].flatMap((r) => [1, 2, 3].map((n) => `${r}.${n}`)),
  'approval.': ['locked', 'no_pin', 'approver_not_allowed'],
  'cheques.status_': ['holding', 'deposited', 'cleared', 'bounced', 'cancelled'],
  'stock.level_': ['out', 'low', 'ok'],
  'team.role_desc_': ['caissier', 'gerant'],
  // errorText's sentence for a refusal whose detail lacks the values its usual sentence names.
  'err.': ['barcode_taken.plain', 'till_limit.plain'],
}
