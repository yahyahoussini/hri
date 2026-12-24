// Texts of the camera used as a barcode scanner. Rows are [français, العربية, English].
import type { Row } from './base'

export const CAM: Record<string, Row> = {
  'cam.title': ['Scanner avec la caméra', 'المسح بالكاميرا', 'Scan with the camera'],
  'cam.start': ['Scanner avec la caméra', 'المسح بالكاميرا', 'Scan with the camera'],
  'cam.stop': ['Fermer la caméra', 'إغلاق الكاميرا', 'Close the camera'],
  'cam.hold': ['Placez le code-barres dans le cadre', 'ضع الباركود داخل الإطار', 'Hold the barcode in the frame'],
  'cam.read': ['Code lu :', 'الرمز المقروء:', 'Code read:'],
  'cam.paused': ['En pause : une fenêtre est ouverte', 'متوقف مؤقتا: هناك نافذة مفتوحة', 'Paused: a window is open'],
  'cam.light': ['Lampe', 'المصباح', 'Light'],
  'cam.other': ['Autre caméra', 'كاميرا أخرى', 'Other camera'],
  'cam.retry': ['Réessayer', 'إعادة المحاولة', 'Try again'],
  'cam.err_none': ['Aucune caméra ne s’ouvre sur cet appareil. Le lecteur de code-barres et la saisie du code marchent toujours.', 'لا توجد كاميرا تفتح على هذا الجهاز. قارئ الباركود وكتابة الرمز يعملان دائما.', 'No camera opens on this device. The barcode scanner and typing the code still work.'],
  'cam.err_refused': ['La caméra est bloquée pour HRI. Autorisez-la dans les réglages du site (l’icône à gauche de l’adresse) ou de l’appareil, puis réessayez.', 'الكاميرا محظورة على HRI. اسمح بها في إعدادات الموقع (الأيقونة بجانب العنوان) أو في إعدادات الجهاز ثم أعد المحاولة.', 'The camera is blocked for HRI. Allow it in the site’s settings (the icon left of the address) or the device’s, then try again.'],
  'cam.err_busy': ['La caméra est déjà utilisée par un autre programme. Fermez-le, puis réessayez.', 'الكاميرا مستعملة من طرف برنامج آخر. أغلقه ثم أعد المحاولة.', 'Another program is using the camera. Close it, then try again.'],
  'cam.err_insecure': ['La caméra ne marche que si l’adresse du programme commence par https.', 'الكاميرا لا تعمل إلا إذا كان عنوان البرنامج يبدأ بـ https.', 'The camera works only when the program’s address starts with https.'],
  'cam.err_reader': ['La lecture des codes n’a pas pu démarrer. Vérifiez internet la première fois, puis réessayez.', 'تعذر تشغيل قراءة الرموز. تحقق من الإنترنت في المرة الأولى ثم أعد المحاولة.', 'Code reading could not start. Check the internet the first time, then try again.'],
  'cam.pref': ['Bouton « caméra » sur les écrans qui scannent', 'زر «الكاميرا» في شاشات المسح', '“Camera” button on the screens that scan'],
  'cam.pref_hint': ['Pour scanner sans lecteur, avec la caméra du téléphone, de la tablette ou une webcam. Il apparaît seulement si l’appareil a une caméra.', 'للمسح بدون قارئ، بكاميرا الهاتف أو اللوحة أو كاميرا الحاسوب. يظهر فقط إذا كان للجهاز كاميرا.', 'To scan without a scanner, with the phone’s or tablet’s camera or a webcam. It shows only when the device has a camera.'],
}
