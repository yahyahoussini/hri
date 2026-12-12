// Fixed lists of codes for charges, bills, employees and salaries.
export const families: Record<string, string[]> = {
  'expense.': ['rent', 'utilities', 'internet', 'phone', 'transport', 'salary', 'tax', 'insurance', 'maintenance', 'supplies', 'bank', 'other'],
  'charges.state_': ['overdue', 'week', 'later', 'paused', 'ended'],
  'charges.period_': ['monthly', 'bimonthly', 'quarterly', 'yearly'],
  'charges.method_': ['cash_till', 'cash', 'bank', 'cheque'],
  'staff.kind_': ['advance', 'bonus', 'deduction', 'absence', 'days', 'salary'],
  'staff.kind_sub_': ['advance', 'bonus', 'deduction', 'absence', 'days'],
  'staff.give_': ['advance', 'bonus', 'deduction', 'absence', 'days'],
}
