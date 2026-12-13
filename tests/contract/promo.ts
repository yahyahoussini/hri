// Fixed lists of codes for promotions and loyalty: a promotion's state, the days of the week (1 Monday … 7 Sunday)
// and the kinds of lines on a card's points history (supabase/migrations/20261213000600_promo.sql).
export const families: Record<string, string[]> = {
  'promo.state_': ['on', 'planned', 'ended', 'stopped'],
  'promo.day_': ['1', '2', '3', '4', '5', '6', '7'],
  'promo.points_kind_': ['earn', 'use', 'return', 'void', 'adjust'],
}
