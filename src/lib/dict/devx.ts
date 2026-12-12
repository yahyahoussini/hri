// Texts of the devices: guided set-up, tests, presets. Rows are [français, العربية, English].
import type { Row } from './base'

export const DEVX: Record<string, Row> = {
  // ── The guided set-up ──
  'devx.title': ['Brancher mes appareils', 'ربط أجهزتي', 'Connect my devices'],
  'devx.sub': ['Quatre étapes, un bouton chacune. Une coche verte quand l’essai a marché.', 'أربع خطوات، لكل واحدة زر. علامة خضراء عندما تنجح التجربة.', 'Four steps, one button each. A green tick when the test worked.'],
  'devx.preset_used': ['Les choix prévus par votre vendeur sont déjà cochés : il reste à les essayer.', 'الاختيارات التي حددها البائع مختارة مسبقا: بقي تجربتها فقط.', 'The choices your seller planned are already selected: only the tests are left.'],
  'devx.details': ['Réglages détaillés', 'إعدادات مفصلة', 'Detailed settings'],
  'devx.ready': ['Prêt', 'جاهز', 'Ready'],
  'devx.not_here': ['Pas sur ce poste', 'غير موجود في هذا الجهاز', 'Not on this computer'],
  'devx.step_printer': ['Imprimante de tickets', 'طابعة التذاكر', 'Receipt printer'],
  'devx.step_printer_sub': ['Largeur du papier, branchement, ticket d’essai.', 'عرض الورق، الربط، تذكرة تجربة.', 'Paper width, connection, test ticket.'],
  'devx.step_drawer': ['Tiroir-caisse', 'درج الصندوق', 'Cash drawer'],
  'devx.step_drawer_sub': ['Il s’ouvre par l’imprimante.', 'يُفتح عبر الطابعة.', 'It opens through the printer.'],
  'devx.step_scanner': ['Lecteur de codes-barres', 'قارئ الكود بار', 'Barcode scanner'],
  'devx.step_scanner_sub': ['Un essai sur n’importe quel produit.', 'تجربة على أي سلعة.', 'A test on any product.'],
  'devx.step_card': ['Terminal de paiement (TPE)', 'جهاز الأداء بالبطاقة', 'Card terminal'],
  'devx.step_card_sub': ['Rien à brancher : comment s’en servir avec HRI.', 'لا شيء للربط: كيف تستعمله مع HRI.', 'Nothing to connect: how to use it with HRI.'],
  'devx.yes_good': ['Oui, il est bon', 'نعم، هي جيدة', 'Yes, it is right'],
  'devx.no': ['Non', 'لا', 'No'],

  // ── 1. The printer ──
  'devx.paper_width': ['Largeur du papier', 'عرض الورق', 'Paper width'],
  'devx.usual': ['Réglages habituels de mon imprimante', 'الإعدادات المعتادة لطابعتي', 'Usual settings of my printer'],
  'devx.usual_pick': ['Choisir la marque et le modèle…', 'اختر العلامة والطراز…', 'Choose the make and model…'],
  'devx.usual_generic': ['Autre imprimante {width} mm (générique)', 'طابعة أخرى {width} مم (عامة)', 'Other {width} mm printer (generic)'],
  'devx.usual_hint': ['Largeur, accents, coupe et tiroir réglés d’un coup. Votre modèle n’est pas là ? Prenez « générique ».', 'العرض والحروف والقطع والدرج تُضبط مرة واحدة. طرازك غير موجود؟ اختر «عامة».', 'Width, accents, cut and drawer set at once. Your model is not there? Take “generic”.'],
  'devx.connect': ['Connecter l’imprimante', 'ربط الطابعة', 'Connect the printer'],
  'devx.use_windows': ['Utiliser l’imprimante de Windows', 'استعمال طابعة ويندوز', 'Use the Windows printer'],
  'devx.no_direct_browser': ['Ce navigateur ne peut pas parler directement à l’imprimante. Ouvrez HRI dans Chrome ou Edge, ou utilisez l’imprimante de Windows.', 'هذا المتصفح لا يستطيع التواصل مباشرة مع الطابعة. افتح HRI في Chrome أو Edge، أو استعمل طابعة ويندوز.', 'This browser cannot talk to the printer directly. Open HRI in Chrome or Edge, or use the Windows printer.'],
  'devx.not_in_list': ['Votre imprimante n’était pas dans la liste ? Elle est peut-être vue comme un port série.', 'لم تكن طابعتك في القائمة؟ ربما تظهر كمنفذ تسلسلي.', 'Your printer was not in the list? It may show as a serial port.'],
  'devx.try_serial': ['Chercher sur un port série', 'البحث في منفذ تسلسلي', 'Look on a serial port'],
  'devx.way_windows': ['Les tickets passent par la fenêtre d’impression de Windows.', 'تمر التذاكر عبر نافذة الطباعة في ويندوز.', 'Tickets go through the Windows print window.'],
  'devx.way_direct': ['Imprimante connectée : {name}', 'الطابعة موصولة: {name}', 'Printer connected: {name}'],
  'devx.print_test': ['Imprimer un ticket d’essai', 'طبع تذكرة تجربة', 'Print a test ticket'],
  'devx.test_title': ['Ticket d’essai', 'تذكرة تجربة', 'Test ticket'],
  'devx.test_look': ['Vérifiez : les accents, la ligne en arabe, le code-barres, la coupe.', 'تحقق من: الحروف الفرنسية، السطر العربي، الكود بار، القطع.', 'Check: the accents, the Arabic line, the barcode, the cut.'],
  'devx.test_came_out': ['Le ticket d’essai est-il bien sorti, avec les accents, l’arabe et le code-barres lisibles ?', 'هل خرجت تذكرة التجربة جيدة، مع الحروف والعربية والكود بار واضحة؟', 'Did the test ticket come out right, with the accents, the Arabic and the barcode readable?'],
  'devx.what_to_check': ['Ce qu’il faut vérifier', 'ما يجب التحقق منه', 'What to check'],
  'devx.hint_nothing': ['Rien n’est sorti : l’imprimante est-elle allumée, le capot fermé, le rouleau dans le bon sens (face brillante vers la tête) ?', 'لم يخرج شيء: هل الطابعة مشغلة، والغطاء مغلق، والورق في الاتجاه الصحيح (الوجه اللامع نحو الرأس)؟', 'Nothing came out: is the printer on, the lid closed, the roll the right way round (shiny side to the head)?'],
  'devx.hint_accents': ['Les accents sont faux (é, à, ç) : choisissez un autre réglage habituel, puis refaites l’essai.', 'الحروف الفرنسية خاطئة (é، à، ç): اختر إعدادا معتادا آخر ثم أعد التجربة.', 'The accents are wrong (é, à, ç): choose other usual settings, then test again.'],
  'devx.hint_width': ['Le texte est coupé sur le côté : changez la largeur du papier.', 'النص مقطوع من الجانب: غيّر عرض الورق.', 'The text is cut off at the side: change the paper width.'],
  'devx.hint_windows': ['Toujours rien : utilisez l’imprimante de Windows, elle marche avec toute imprimante installée.', 'لا شيء بعد: استعمل طابعة ويندوز، فهي تعمل مع أي طابعة مثبتة.', 'Still nothing: use the Windows printer, it works with any installed printer.'],

  // ── 2. The drawer ──
  'devx.drawer_how': ['Le tiroir se branche derrière l’imprimante (prise téléphone), pas sur l’ordinateur.', 'يُوصل الدرج خلف الطابعة (مقبس الهاتف)، وليس بالحاسوب.', 'The drawer plugs into the back of the printer (phone-type socket), not into the computer.'],
  'devx.drawer_opened_q': ['Le tiroir s’est-il ouvert ?', 'هل انفتح الدرج؟', 'Did the drawer open?'],
  'devx.yes_opened': ['Oui, il s’est ouvert', 'نعم، انفتح', 'Yes, it opened'],
  'devx.drawer_try_pin': ['Certains tiroirs répondent à l’autre broche de l’imprimante. Essayez-la :', 'بعض الأدراج تستجيب للمنفذ الآخر في الطابعة. جربه:', 'Some drawers answer to the printer’s other pin. Try it:'],
  'devx.drawer_cable': ['Toujours fermé : vérifiez que le câble du tiroir est bien enfoncé dans la prise « DK » ou « Cash drawer » de l’imprimante.', 'ما زال مغلقا: تحقق أن كابل الدرج موصول جيدا في مقبس «DK» أو «Cash drawer» في الطابعة.', 'Still closed: check the drawer’s cable is pushed into the printer’s “DK” or “Cash drawer” socket.'],
  'devx.other_pin': ['Essayer la broche {pin}', 'تجربة المنفذ {pin}', 'Try pin {pin}'],
  'devx.no_drawer': ['Je n’ai pas de tiroir', 'ليس لدي درج', 'I have no drawer'],

  // ── 3. The scanner ──
  'devx.scan_now': ['Scannez n’importe quel produit', 'امسح أي سلعة', 'Scan any product'],
  'devx.enter_key': ['Touche Entrée à la fin', 'زر Enter في النهاية', 'Enter key at the end'],
  'devx.enter_yes': ['Oui : parfait', 'نعم: ممتاز', 'Yes: perfect'],
  'devx.enter_no': ['Non', 'لا', 'No'],
  'devx.enter_fix': ['Le lecteur n’envoie pas Entrée à la fin du code : la caisse ne saura pas quand il a fini. Dans le petit guide du lecteur, scannez le code « Add CR suffix » (ou « Enter »), puis refaites l’essai.', 'القارئ لا يرسل Enter في نهاية الكود: لن يعرف الصندوق متى انتهى. في الدليل الصغير للقارئ، امسح كود «Add CR suffix» (أو «Enter») ثم أعد التجربة.', 'The scanner sends no Enter after the code: the till cannot tell when it has finished. In the scanner’s little guide, scan the “Add CR suffix” (or “Enter”) code, then test again.'],
  'devx.scan_nothing': ['Rien ne s’affiche ? Le lecteur doit biper : sinon branchez-le sur un autre port USB.', 'لا يظهر شيء؟ يجب أن يصدر القارئ صوتا: وإلا صِله بمنفذ USB آخر.', 'Nothing shows? The scanner must beep: if not, plug it into another USB port.'],
  'devx.no_scanner': ['Je n’ai pas de lecteur', 'ليس لدي قارئ', 'I have no scanner'],

  // ── 4. The card terminal ──
  'devx.card_nothing': ['Rien à brancher : le terminal de la banque reste à part.', 'لا شيء للربط: جهاز البنك يبقى منفصلا.', 'Nothing to connect: the bank’s terminal stands apart.'],
  'devx.card_understood': ['C’est compris', 'فهمت', 'Understood'],
  'devx.no_card': ['Je n’ai pas de TPE', 'ليس لدي جهاز البطاقة', 'I have no card terminal'],

  // ── What is ready ──
  'devx.sum_title': ['Où en est ce poste', 'حالة هذا الجهاز', 'Where this computer stands'],
  'devx.sum_finished': ['Ce poste est prêt', 'هذا الجهاز جاهز', 'This computer is ready'],
  'devx.ready_count': ['{n} appareils prêts', 'عدد الأجهزة الجاهزة: {n}', '{n} devices ready'],
  'devx.ready_count.one': ['1 appareil prêt', 'جهاز واحد جاهز', '1 device ready'],
  'devx.ready_count.two': ['2 appareils prêts', 'جهازان جاهزان', '2 devices ready'],
  'devx.ready_count.few': ['{n} appareils prêts', '{n} أجهزة جاهزة', '{n} devices ready'],
  'devx.sum_todo': ['à faire', 'لم يتم بعد', 'to do'],
  'devx.sum_printer_ok': ['tickets de {width} mm', 'تذاكر بعرض {width} مم', '{width} mm tickets'],
  'devx.sum_printer_none': ['pas d’imprimante', 'بدون طابعة', 'no printer'],
  'devx.sum_drawer_ok': ['s’ouvre à chaque vente en espèces', 'يُفتح عند كل بيع نقدا', 'opens at every cash sale'],
  'devx.sum_drawer_none': ['pas de tiroir', 'بدون درج', 'no drawer'],
  'devx.sum_scanner_ok': ['scanne à la caisse sans cliquer', 'يمسح في الصندوق دون نقر', 'scans at the till without clicking'],
  'devx.sum_scanner_none': ['pas de lecteur', 'بدون قارئ', 'no scanner'],
  'devx.sum_card_ok': ['montant tapé sur le TPE, numéro recopié dans HRI', 'المبلغ يُكتب في الجهاز، والرقم يُنقل إلى HRI', 'amount keyed on the terminal, number copied into HRI'],
  'devx.sum_card_none': ['pas de TPE', 'بدون جهاز البطاقة', 'no card terminal'],

  // ── A ticket that did not come out ──
  'devx.trouble_title': ['Le ticket n’est pas sorti', 'لم تخرج التذكرة', 'The ticket did not come out'],
  'devx.trouble_saved': ['La vente est bien enregistrée. Le ticket n’est pas perdu : il se réimprime aussi depuis Tickets.', 'البيع مسجل. التذكرة غير ضائعة: يمكن إعادة طبعها أيضا من التذاكر.', 'The sale is saved. The ticket is not lost: it can also be printed again from Tickets.'],
  'devx.trouble_retry': ['Réessayer', 'إعادة المحاولة', 'Try again'],
  'devx.trouble_windows': ['Imprimer avec Windows', 'الطبع عبر ويندوز', 'Print with Windows'],
  'devx.trouble_printed': ['Ticket imprimé', 'تم طبع التذكرة', 'Ticket printed'],

  // ── The printer's state in the till's header ──
  'devx.status_checking': ['Imprimante…', 'الطابعة…', 'Printer…'],
  'devx.status_ready': ['Imprimante prête', 'الطابعة جاهزة', 'Printer ready'],
  'devx.status_off': ['Imprimante non connectée', 'الطابعة غير موصولة', 'Printer not connected'],
  'devx.status_windows': ['Impression par Windows', 'الطبع عبر ويندوز', 'Printing through Windows'],
  'devx.status_open': ['Régler les appareils', 'ضبط الأجهزة', 'Set up the devices'],
  'devx.status_no_right': ['Les appareils se règlent par le gérant ou le propriétaire.', 'يضبط المسيّر أو المالك الأجهزة.', 'The manager or the owner sets up the devices.'],
}
