// Texts of the faster till moments: a debt payment taken at the till, a sale that also pays old credit,
// and the drawer counted note by note at closing. Rows are [français, العربية, English].
import type { Row } from './base'

export const TILLFAST: Record<string, Row> = {
  // ── A debt payment at the till ──
  'tillfast.versement': ['Versement', 'دفعة كريدي', 'Debt payment'],
  'tillfast.versement_title': ['Versement sur le crédit', 'دفعة على الكريدي', 'Payment on the credit'],
  'tillfast.versement_sub': ['Le ticket en cours reste tel quel.', 'التذكرة الحالية تبقى كما هي.', 'The ticket in progress stays as it is.'],
  'tillfast.pick_debtor': ['Qui paie son crédit ?', 'من يؤدي ما عليه؟', 'Who is paying their credit?'],
  'tillfast.no_debtor': ['Aucun client trouvé qui doit de l’argent.', 'لا يوجد زبون عليه دين بهذا الاسم.', 'No customer found who owes money.'],
  'tillfast.change_customer': ['Changer de client', 'تغيير الزبون', 'Change customer'],
  'tillfast.whole_balance': ['Tout le solde', 'كل الرصيد', 'The whole balance'],
  'tillfast.new_balance': ['Nouveau solde', 'الرصيد الجديد', 'New balance'],
  'tillfast.back_to_ticket': ['Retour au ticket', 'الرجوع إلى التذكرة', 'Back to the ticket'],
  // ── A sale that also pays old credit ──
  'tillfast.also_debt': ['Payer aussi une partie de l’ancien crédit', 'أداء جزء من الكريدي القديم أيضا', 'Also pay part of the old credit'],
  'tillfast.also_debt_sub': ['Sur la monnaie : au plus {amount}.', 'من الباقي: على الأكثر {amount}.', 'Out of the change: {amount} at most.'],
  'tillfast.on_old_credit': ['Sur l’ancien crédit', 'على الكريدي القديم', 'On the old credit'],
  'tillfast.all_change': ['Toute la monnaie', 'كل الباقي', 'All the change'],
  'tillfast.balance_move': ['Solde du client : {before} → {after}', 'رصيد الزبون: {before} ← {after}', 'Customer’s balance: {before} → {after}'],
  'tillfast.paper_versement': ['Versement sur crédit', 'دفعة على الكريدي', 'Paid on credit'],
  'tillfast.sold_versement': ['Versement de {amount} sur le crédit · nouveau solde {balance}', 'دفعة {amount} على الكريدي · الرصيد الجديد {balance}', '{amount} paid on the credit · new balance {balance}'],
  // ── Counting the drawer ──
  'tillfast.mode_grid': ['Billet par billet', 'ورقة بورقة', 'Note by note'],
  'tillfast.mode_total': ['Total seulement', 'المجموع فقط', 'Total only'],
  'tillfast.notes': ['Billets', 'الأوراق النقدية', 'Notes'],
  'tillfast.coins': ['Pièces', 'القطع النقدية', 'Coins'],
  'tillfast.note_or_coin': ['billet ou pièce', 'ورقة أو قطعة', 'note or coin'],
  'tillfast.count_of': ['Nombre de {value}', 'عدد {value}', 'How many {value}'],
  'tillfast.one_more': ['Un de plus : {value}', 'واحدة أخرى: {value}', 'One more: {value}'],
  'tillfast.one_less': ['Un de moins : {value}', 'واحدة أقل: {value}', 'One less: {value}'],
  'tillfast.total_counted': ['Total compté', 'المجموع المحسوب', 'Total counted'],
  'tillfast.short': ['Il manque {amount}', 'ينقص {amount}', '{amount} short'],
  'tillfast.over': ['Il y a {amount} de trop', 'يوجد {amount} زائدة', '{amount} too much'],
  'tillfast.right': ['Le compte est juste', 'الحساب مضبوط', 'The count is right'],
  'tillfast.keep': ['Fond de caisse pour demain', 'رصيد الصندوق للغد', 'Float for tomorrow'],
  'tillfast.keep_hint': ['Ce qui reste dans le tiroir pour rendre la monnaie demain.', 'ما يبقى في الدرج لرد الباقي غدا.', 'What stays in the drawer to give change tomorrow.'],
  'tillfast.deposit': ['À déposer', 'للإيداع', 'To deposit'],
  'tillfast.count_title': ['Comptage de la caisse', 'عدّ الصندوق', 'Drawer count'],
  'tillfast.count_total_only': ['Compté en un seul total.', 'تم العدّ بمجموع واحد.', 'Counted as one total.'],
  'tillfast.float_left': ['Laissé dans le tiroir à la dernière clôture : {amount}', 'ما بقي في الدرج عند آخر إغلاق: {amount}', 'Left in the drawer at the last closing: {amount}'],
  // ── Refusals ──
  'err.cash_count_bad': ['Le comptage n’est pas valable : vérifiez les nombres de billets et de pièces.', 'العدّ غير صالح: تحقق من عدد الأوراق والقطع.', 'The count is not valid: check the numbers of notes and coins.'],
  'err.cash_count_mismatch': ['Le total ne correspond pas aux billets et pièces comptés.', 'المجموع لا يطابق الأوراق والقطع المحسوبة.', 'The total does not match the notes and coins counted.'],
  'err.keep_over_counted': ['Le fond de caisse pour demain ne peut pas dépasser l’argent compté.', 'رصيد الغد لا يمكن أن يتجاوز النقد المحسوب.', 'Tomorrow’s float cannot be more than the cash counted.'],
}
