// Texts of the program's own safety checks. Rows are [français, العربية, English].
import type { Row } from './base'

export const GUARDX: Record<string, Row> = {
  // A sale refused by the second check of the licence (src/lib/guard/).
  'err.guard_refused': [
    'Vente refusée : la licence de ce poste ne correspond pas à son code. Contactez votre vendeur.',
    'البيع مرفوض: رخصة هذا الجهاز لا توافق رمزها. اتصل بالبائع.',
    'Sale refused: this computer’s licence does not match its code. Contact your seller.',
  ],
  // Journal lines written by the checks.
  'audit.guard.repaired': ['Contrôles du programme remis en état', 'إصلاح مراقبة البرنامج تلقائيا', 'Program checks repaired'],
  'audit.guard.mismatch': ['Licence différente de son code', 'الرخصة لا توافق رمزها', 'Licence differs from its code'],
  'audit.guard.refused': ['Vente refusée : licence non vérifiée', 'بيع مرفوض: رخصة غير متحقق منها', 'Sale refused: licence not verified'],
  // Équipe › Journal: the chain of seals.
  'guardx.journal_ok': ['Journal intact', 'السجل سليم', 'Journal intact'],
  'guardx.journal_code': ['Code de fin : {code}', 'رمز النهاية: {code}', 'End code: {code}'],
  'guardx.journal_broken': [
    'Journal modifié : une ligne a été changée, retirée ou ajoutée hors du programme.',
    'السجل معدّل: سطر تم تغييره أو حذفه أو إضافته خارج البرنامج.',
    'Journal altered: a line was changed, removed or added outside the program.',
  ],
  'guardx.journal_broken_at': [
    'Première ligne touchée : n° {no}, du {date}.',
    'أول سطر معني: رقم {no}، بتاريخ {date}.',
    'First line affected: no. {no}, of {date}.',
  ],
}
