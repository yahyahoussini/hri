// Texts of the desktop program (HRI installed on Windows). Rows are [français, العربية, English].
import type { Row } from './base'

export const DESK: Record<string, Row> = {
  'desk.title': ['HRI sur cet ordinateur', 'HRI على هذا الحاسوب', 'HRI on this computer'],
  'desk.sub': ['Le programme est installé ici. Il marche sans navigateur et sans internet.', 'البرنامج مثبت هنا. يعمل بدون متصفح وبدون إنترنت.', 'The program is installed here. It works with no browser and no internet.'],
  'desk.version': ['Version installée', 'النسخة المثبتة', 'Installed version'],
  'desk.data': ['Dossier des données', 'مجلد البيانات', 'Data folder'],
  'desk.data_hint': ['Les données du magasin restent là quand vous mettez à jour ou désinstallez le programme. Gardez quand même une sauvegarde ailleurs.', 'تبقى بيانات المتجر هناك عند تحديث البرنامج أو إزالته. احتفظ مع ذلك بنسخة احتياطية في مكان آخر.', 'The shop’s data stays there when you update or uninstall the program. Still keep a backup elsewhere.'],
  'desk.auto_start': ['Ouvrir HRI au démarrage de Windows', 'فتح HRI عند تشغيل ويندوز', 'Open HRI when Windows starts'],
  'desk.auto_start_hint': ['La caisse est prête dès que l’ordinateur est allumé.', 'الصندوق جاهز بمجرد تشغيل الحاسوب.', 'The till is ready as soon as the computer is on.'],
  'desk.full_screen': ['Plein écran', 'ملء الشاشة', 'Full screen'],
  'desk.full_screen_hint': ['Sans la barre de Windows. La touche F11 fait la même chose pour un moment.', 'بدون شريط ويندوز. المفتاح F11 يفعل نفس الشيء مؤقتا.', 'Without the Windows bar. The F11 key does the same for a while.'],
  'desk.failed': ['Windows n’a pas gardé ce réglage. Réessayez.', 'لم يحفظ ويندوز هذا الإعداد. أعد المحاولة.', 'Windows did not keep this setting. Try again.'],
  'desk.via_spool': ['Imprimante de Windows', 'طابعة ويندوز', 'Windows printer'],
  'desk.spool_hint': ['Le ticket part tout seul vers l’imprimante installée dans Windows, sans fenêtre. Il est coupé et le tiroir s’ouvre. Pour une imprimante de tickets ESC/POS.', 'تذهب التذكرة مباشرة إلى الطابعة المثبتة في ويندوز بدون نافذة. تُقطع ويُفتح الدرج. لطابعة تذاكر ESC/POS.', 'The ticket goes by itself to the printer installed in Windows, with no window. It is cut and the drawer opens. For an ESC/POS ticket printer.'],
  'desk.spool_pick': ['Quelle imprimante sort les tickets ?', 'أي طابعة تطبع التذاكر؟', 'Which printer prints the tickets?'],
  'desk.spool_none': ['Windows ne voit aucune imprimante. Installez d’abord le pilote donné avec l’imprimante, puis revenez ici.', 'لا يرى ويندوز أي طابعة. ثبّت أولا برنامج التشغيل المرفق مع الطابعة ثم عد إلى هنا.', 'Windows sees no printer. First install the driver that came with the printer, then come back here.'],
  'desk.spool_again': ['Chercher encore', 'ابحث مرة أخرى', 'Look again'],
  'desk.drawer_needs': ['Le tiroir s’ouvre par l’imprimante : choisissez d’abord l’imprimante de tickets dans la liste de Windows.', 'الدرج يُفتح عبر الطابعة: اختر أولا طابعة التذاكر من قائمة ويندوز.', 'The drawer opens through the printer: first pick the ticket printer in the Windows list.'],
  'desk.hint_queue': ['Toujours rien, et aucun message : Windows garde le ticket en attente tant que l’imprimante est éteinte ou débranchée. Regardez sa file d’attente dans Windows, ou essayez « Fenêtre d’impression ».', 'لا شيء بعد ولا رسالة: يحتفظ ويندوز بالتذكرة ما دامت الطابعة مطفأة أو مفصولة. انظر قائمة انتظارها في ويندوز، أو جرّب « نافذة الطباعة ».', 'Still nothing, and no message: Windows holds the ticket while the printer is off or unplugged. Look at its queue in Windows, or try “Print dialog”.'],
  'desk.other_ways': ['Autres façons de brancher', 'طرق أخرى للتوصيل', 'Other ways to connect'],
  'desk.paste': ['J’ai un lien de mon vendeur', 'لدي رابط من البائع', 'I have a link from my seller'],
  'desk.paste_sub': ['Collez ici le lien reçu par WhatsApp ou par e-mail : votre magasin se remplit tout seul.', 'ألصق هنا الرابط الذي وصلك عبر واتساب أو البريد: تُملأ معلومات متجرك وحدها.', 'Paste here the link you received by WhatsApp or e-mail: your shop fills itself in.'],
  'desk.paste_go': ['Utiliser ce lien', 'استعمل هذا الرابط', 'Use this link'],
  'desk.paste_bad': ['Ce n’est pas un lien d’invitation de HRI. Copiez-le en entier, puis collez-le.', 'هذا ليس رابط دعوة من HRI. انسخه كاملا ثم ألصقه.', 'This is not an HRI invitation link. Copy all of it, then paste it.'],
}
