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
}
