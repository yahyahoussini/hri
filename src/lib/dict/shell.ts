// Texts of the frame once the program grew past the till: the menu's groups and
// new entries, the parts a client can buy, the settings screen, and the words
// for the codes that came with parts and licences.
import type { Row } from './base'

export const SHELL: Record<string, Row> = {
  // ── Menu ──
  'nav.reports': ['Rapports', 'التقارير', 'Reports'],
  'nav.purchases': ['Achats & fournisseurs', 'المشتريات والمورّدون', 'Purchases & suppliers'],
  'nav.charges': ['Charges & factures', 'المصاريف والفواتير', 'Charges & bills'],
  'nav.staff': ['Personnel & salaires', 'المستخدمون والأجور', 'Staff & salaries'],
  'nav.settings': ['Réglages', 'الإعدادات', 'Settings'],
  'nav.reports.short': ['Rapports', 'التقارير', 'Reports'],
  'nav.purchases.short': ['Achats', 'المشتريات', 'Buying'],
  'nav.charges.short': ['Charges', 'المصاريف', 'Charges'],
  'nav.staff.short': ['Personnel', 'المستخدمون', 'Staff'],
  'nav.settings.short': ['Réglages', 'الإعدادات', 'Settings'],
  'nav.group.steer': ['Pilotage', 'التسيير', 'Steering'],
  'nav.group.sell': ['Vendre', 'البيع', 'Selling'],
  'nav.group.buy': ['Acheter', 'الشراء', 'Buying'],
  'nav.group.stock': ['Produits', 'السلع', 'Goods'],
  'nav.group.money': ['Argent', 'المال', 'Money'],
  'nav.group.people': ['Équipe', 'الفريق', 'People'],
  'nav.group.setup': ['Magasin', 'المتجر', 'Shop'],

  // ── The parts of the program ──
  'module.till': ['Caisse', 'الصندوق', 'Till'],
  'module.credit': ['Clients & crédit', 'الزبناء والكريدي', 'Customers & credit'],
  'module.stock': ['Stock', 'المخزون', 'Stock'],
  'module.purchases': ['Achats & fournisseurs', 'المشتريات والمورّدون', 'Purchases & suppliers'],
  'module.charges': ['Charges & factures', 'المصاريف والفواتير', 'Charges & bills'],
  'module.staff': ['Personnel & salaires', 'المستخدمون والأجور', 'Staff & salaries'],
  'module.reports': ['Rapports automatiques', 'التقارير التلقائية', 'Automatic reports'],
  'module.backup': ['Sauvegarde externe', 'النسخ الاحتياطي الخارجي', 'Outside backup'],

  // ── Settings ──
  'settings.kicker': ['Votre magasin', 'متجرك', 'Your shop'],
  'settings.sub': ['Les informations du magasin, les appareils, les rapports, la sauvegarde et la licence.', 'معلومات المتجر، الأجهزة، التقارير، النسخ الاحتياطي والرخصة.', 'Shop details, devices, reports, backup and licence.'],
  'settings.tab_shop': ['Magasin', 'المتجر', 'Shop'],
  'settings.tab_devices': ['Appareils', 'الأجهزة', 'Devices'],
  'settings.tab_reports': ['Rapports', 'التقارير', 'Reports'],
  'settings.tab_backup': ['Sauvegarde', 'النسخ الاحتياطي', 'Backup'],
  'settings.tab_licence': ['Licence', 'الرخصة', 'Licence'],

  // ── Codes ──
  'perm.staff.manage': ['Gérer le personnel et les salaires', 'تدبير المستخدمين والأجور', 'Manage staff and salaries'],
  'perm.reports.periods': ['Voir les rapports par semaine, mois et année', 'رؤية تقارير الأسبوع والشهر والسنة', 'See week, month and year reports'],
  'err.module_off': ['Cette partie du programme n’est pas comprise dans votre licence.', 'هذا الجزء من البرنامج غير مشمول في رخصتك.', 'This part of the program is not included in your licence.'],
  'err.licence_ended': ['La licence est terminée : le magasin est en lecture seule. Renouvelez-la dans Réglages.', 'انتهت الرخصة: المتجر في وضع القراءة فقط. جدّدها من الإعدادات.', 'The licence has ended: the shop is read only. Renew it in Settings.'],
  'err.licence_invalid': ['Ce code de licence n’est pas valable.', 'رمز الرخصة هذا غير صالح.', 'This licence code is not valid.'],
  'err.till_limit': ['Votre licence permet {max} caisses, et elles sont toutes déjà en place : impossible d’en ajouter une.', 'عدد الصناديق المسموح به في رخصتك: {max}، وكلها موجودة بالفعل، فلا يمكن إضافة صندوق آخر.', 'Your licence allows {max} tills, and they are all in place already: no more can be added.'],
  'err.till_limit.one': ['Votre licence permet 1 caisse, et elle est déjà en place : impossible d’en ajouter une autre.', 'رخصتك تسمح بصندوق واحد، وهو موجود بالفعل، فلا يمكن إضافة صندوق آخر.', 'Your licence allows 1 till, and it is in place already: no other can be added.'],
  'err.till_limit.two': ['Votre licence permet 2 caisses, et elles sont toutes déjà en place : impossible d’en ajouter une.', 'رخصتك تسمح بصندوقين، وهما موجودان بالفعل، فلا يمكن إضافة صندوق آخر.', 'Your licence allows 2 tills, and they are all in place already: no more can be added.'],
  'err.till_limit.few': ['Votre licence permet {max} caisses, et elles sont toutes déjà en place : impossible d’en ajouter une.', 'رخصتك تسمح بـ {max} صناديق، وكلها موجودة بالفعل، فلا يمكن إضافة صندوق آخر.', 'Your licence allows {max} tills, and they are all in place already: no more can be added.'],
  'err.till_limit.plain': ['Votre licence ne permet pas une caisse de plus.', 'رخصتك لا تسمح بصندوق إضافي.', 'Your licence does not allow one more till.'],
  'audit.licence.applied': ['Licence enregistrée', 'تسجيل الرخصة', 'Licence saved'],
  'move.supplier_return': ['Retour au fournisseur', 'إرجاع إلى المورّد', 'Return to supplier'],
  'move.loss': ['Perte ou casse', 'ضياع أو تلف', 'Loss or breakage'],
}
