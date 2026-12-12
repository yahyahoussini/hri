// Texts of the faster screens: the caissier's till (frequent products, sounds, the change shown big,
// the last ticket), the folding menu and the owner's shortcuts. Rows are [français, العربية, English].
import type { Row } from './base'

export const UX: Record<string, Row> = {
  // ── The till ──
  'ux.frequent': ['Fréquents', 'الأكثر مبيعا', 'Frequent'],
  'ux.sound_on': ['Sons de la caisse : activés', 'أصوات الصندوق: مفعّلة', 'Till sounds: on'],
  'ux.sound_off': ['Sons de la caisse : coupés', 'أصوات الصندوق: متوقفة', 'Till sounds: off'],
  'ux.full': ['Plein écran', 'ملء الشاشة', 'Full screen'],
  'ux.full_leave': ['Quitter le plein écran', 'الخروج من ملء الشاشة', 'Leave full screen'],
  'ux.change_due': ['À rendre', 'الباقي للإرجاع', 'Change to give'],
  'ux.received_total': ['Reçu {received} · total {total}', 'المستلم {received} · المجموع {total}', 'Received {received} · total {total}'],
  'ux.total_of': ['sur un total de {total}', 'من مجموع {total}', 'out of a total of {total}'],
  'ux.paid_exact': ['Payé, compte juste : {total}', 'تم الدفع، المبلغ مضبوط: {total}', 'Paid, exact amount: {total}'],
  'ux.last_ticket': ['Dernier ticket', 'آخر تذكرة', 'Last ticket'],
  'ux.reprint': ['Réimprimer', 'إعادة الطباعة', 'Print again'],
  'ux.see_ticket': ['Voir le ticket', 'عرض التذكرة', 'See the ticket'],
  'ux.pad': ['Clavier à l’écran', 'لوحة أرقام على الشاشة', 'On-screen number pad'],
  // ── The menu ──
  'ux.menu_fold': ['Réduire le menu', 'طيّ القائمة', 'Fold the menu'],
  'ux.menu_open': ['Ouvrir le menu', 'فتح القائمة', 'Open the menu'],
  // ── The owner's day ──
  'ux.quick': ['Raccourcis', 'اختصارات', 'Shortcuts'],
  'ux.q_sale': ['Nouvelle vente', 'بيع جديد', 'New sale'],
  'ux.q_receive': ['Réception fournisseur', 'استلام من المورد', 'Receive a delivery'],
  'ux.q_collect': ['Encaisser un crédit', 'تحصيل كريدي', 'Collect a credit'],
  'ux.q_product': ['Produits et stock', 'السلع والمخزون', 'Products and stock'],
  'ux.q_charge': ['Noter une charge', 'تسجيل مصروف', 'Note a charge'],
  'ux.q_reports': ['Rapports', 'التقارير', 'Reports'],
  'ux.q_team': ['Équipe et droits', 'الفريق والصلاحيات', 'Team and rights'],
  'ux.yesterday': ['Hier : {amount}', 'أمس: {amount}', 'Yesterday: {amount}'],
  'ux.vs_yesterday': ['{pct} % d’hier', '{pct}% من أمس', '{pct}% of yesterday'],
}
