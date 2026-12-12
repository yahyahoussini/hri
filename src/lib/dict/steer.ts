// Texts of steering the shop: the reports by day, week, month and year, and what to do today.
import type { Row } from './base'

export const STEER: Record<string, Row> = {
  // ── Refusals and the journal ──
  'err.bad_period': ['Cette période n’est pas valable : la fin doit venir après le début, et pas plus de trois ans.', 'هذه المدة غير صالحة: يجب أن تأتي النهاية بعد البداية، وألا تتجاوز ثلاث سنوات.', 'This period is not valid: the end must come after the start, and no more than three years.'],
  'err.report_not_found': ['Ce rapport n’existe plus.', 'هذا التقرير لم يعد موجوداً.', 'This report no longer exists.'],
  'audit.report.archived': ['Rapport gardé', 'تم حفظ التقرير', 'Report kept'],
  'audit.report.sent': ['Rapport envoyé', 'تم إرسال التقرير', 'Report sent'],
  'audit.report.settings_changed': ['Réglages des rapports modifiés', 'تم تغيير إعدادات التقارير', 'Report settings changed'],

  // ── Periods ──
  'rep.title.day': ['Rapport du {date}', 'تقرير يوم {date}', 'Report for {date}'],
  'rep.title.week': ['Semaine du {from} au {to}', 'أسبوع من {from} إلى {to}', 'Week of {from} to {to}'],
  'rep.title.month': ['Mois de {month}', 'شهر {month}', 'Month of {month}'],
  'rep.title.year': ['Année {year}', 'سنة {year}', 'Year {year}'],
  'rep.title.range': ['Du {from} au {to}', 'من {from} إلى {to}', 'From {from} to {to}'],
  'rep.running': ['Période en cours : les chiffres bougent encore.', 'المدة جارية: الأرقام مازالت تتغير.', 'Period still running: the figures are still moving.'],
  'rep.text_footer': ['Envoyé par HRI', 'مرسل من HRI', 'Sent by HRI'],
  'rep.top_line': ['Meilleures ventes : {list}', 'الأكثر مبيعاً: {list}', 'Best sellers: {list}'],

  // ── The lines of a report ──
  'rep.line.sales': ['Ventes', 'المبيعات', 'Sales'],
  'rep.line.tickets': ['Tickets', 'التذاكر', 'Tickets'],
  'rep.line.avg': ['Ticket moyen', 'متوسط التذكرة', 'Average ticket'],
  'rep.line.returns': ['Retours', 'المرجوعات', 'Returns'],
  'rep.line.discounts': ['Remises', 'التخفيضات', 'Discounts'],
  'rep.line.voided': ['Tickets annulés', 'تذاكر ملغاة', 'Cancelled tickets'],
  'rep.line.credit_given': ['Vendu à crédit', 'مباع بالكريدي', 'Sold on credit'],
  'rep.line.credit_collected': ['Crédit encaissé', 'كريدي مستخلَص', 'Credit collected'],
  'rep.line.owed': ['Les clients doivent', 'ديون الزبناء', 'Customers owe'],
  'rep.line.purchases': ['Achats reçus', 'المشتريات المستلمة', 'Goods received'],
  'rep.line.owed_suppliers': ['Dû aux fournisseurs', 'المستحق للموردين', 'Owed to suppliers'],
  'rep.line.charges': ['Charges', 'المصاريف', 'Charges'],
  'rep.line.salaries': ['dont salaires', 'منها الأجور', 'of which wages'],
  'rep.line.margin': ['Marge', 'الهامش', 'Margin'],
  'rep.line.result': ['Résultat', 'النتيجة', 'Result'],
  'rep.line.till_gap': ['Écart de caisse', 'فرق الصندوق', 'Till gap'],
  'rep.line.stock': ['Valeur du stock', 'قيمة السلعة', 'Stock value'],

  // ── The spreadsheet file ──
  'rep.csv.section': ['Rubrique', 'الباب', 'Section'],
  'rep.csv.label': ['Libellé', 'البيان', 'Item'],
  'rep.csv.value': ['Valeur', 'القيمة', 'Value'],
  'rep.csv.before': ['Avant / nombre', 'قبل / العدد', 'Before / count'],
  'rep.sec.summary': ['Résumé', 'الملخص', 'Summary'],
  'rep.sec.methods': ['Par moyen de paiement', 'حسب طريقة الأداء', 'By payment method'],
  'rep.sec.families': ['Par famille', 'حسب العائلة', 'By family'],
  'rep.sec.top': ['Meilleurs produits', 'أفضل المنتجات', 'Top products'],
  'rep.sec.cashiers': ['Par caissier', 'حسب أمين الصندوق', 'By cashier'],
  'rep.sec.hours': ['Par heure', 'حسب الساعة', 'By hour'],
  'rep.sec.days': ['Jour par jour', 'يوماً بيوم', 'Day by day'],
  'rep.sec.charges': ['Charges par catégorie', 'المصاريف حسب النوع', 'Charges by category'],
  'rep.sec.till': ['Journées de caisse', 'أيام الصندوق', 'Till days'],
}
