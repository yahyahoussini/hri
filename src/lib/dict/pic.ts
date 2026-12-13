// Texts of the products' pictures: the picture block of the product form, the till's switch,
// the backup page's line and what a restore says about them. Rows are [français, العربية, English].
import type { Row } from './base'

export const PIC: Record<string, Row> = {
  // ── The product form ──
  'pic.title': ['Photo du produit', 'صورة المنتج', 'Product picture'],
  'pic.hint': ['Facultative. Elle aide à reconnaître le produit à la caisse.', 'اختيارية. تساعد على معرفة المنتج في الصندوق.', 'Optional. It helps to recognise the product at the till.'],
  'pic.frame_hint': ['Placez le produit au milieu du carré, puis touchez « Prendre ».', 'ضع المنتج وسط المربع ثم اضغط «التقاط».', 'Put the product in the middle of the square, then tap “Capture”.'],
  'pic.take': ['Prendre une photo', 'التقاط صورة', 'Take a photo'],
  'pic.shoot': ['Prendre', 'التقاط', 'Capture'],
  'pic.choose': ['Choisir une image', 'اختيار صورة', 'Choose an image'],
  'pic.remove': ['Retirer la photo', 'حذف الصورة', 'Remove the picture'],
  'pic.no_camera': ['La caméra ne s’ouvre pas sur cet appareil. Choisissez une image à la place.', 'الكاميرا لا تفتح على هذا الجهاز. اختر صورة بدلا من ذلك.', 'The camera does not open on this device. Choose an image instead.'],
  'pic.not_kept': ['Le produit est enregistré, mais sa photo n’a pas pu être gardée sur cet ordinateur.', 'تم حفظ المنتج، لكن تعذر حفظ صورته على هذا الحاسوب.', 'The product is saved, but its picture could not be kept on this computer.'],
  // ── The product list ──
  'pic.only_without': ['Sans photo', 'بدون صورة', 'Without picture'],
  // ── The till ──
  'pic.till_on': ['Photos des produits : affichées', 'صور المنتجات: ظاهرة', 'Product pictures: shown'],
  'pic.till_off': ['Photos des produits : masquées', 'صور المنتجات: مخفية', 'Product pictures: hidden'],
  // ── Refusals ──
  'err.picture_not_image': ['Ce fichier n’est pas une image.', 'هذا الملف ليس صورة.', 'This file is not an image.'],
  'err.picture_too_big': ['Cette image est trop lourde (plus de 30 Mo).', 'هذه الصورة ثقيلة جدا (أكثر من 30 ميغابايت).', 'This image is too heavy (over 30 MB).'],
  'err.picture_unreadable': ['Cette image n’a pas pu être lue. Essayez une photo JPG ou PNG.', 'تعذرت قراءة هذه الصورة. جرّب صورة JPG أو PNG.', 'This image could not be read. Try a JPG or PNG photo.'],
  // ── Backups ──
  'pic.backup_line': ['{n} photos de produits sur cet ordinateur ({size}).', 'صور المنتجات على هذا الحاسوب: {n} ({size}).', '{n} product pictures on this computer ({size}).'],
  'pic.backup_line.one': ['1 photo de produit sur cet ordinateur ({size}).', 'صورة منتج واحدة على هذا الحاسوب ({size}).', '1 product picture on this computer ({size}).'],
  'pic.backup_where': [
    'Le fichier de sauvegarde et les copies du dossier les emportent. La copie envoyée au serveur du vendeur ne contient que les données.',
    'ملف النسخة الاحتياطية ونسخ المجلد تحملها معها. النسخة المرسلة إلى خادم البائع تحتوي على البيانات فقط.',
    'The backup file and the copies in the folder carry them. The copy sent to the seller’s server holds the data only.'],
  'pic.kb': ['{v} Ko', '{v} كيلوبايت', '{v} KB'],
  'pic.mb': ['{v} Mo', '{v} ميغابايت', '{v} MB'],
  'local.count_pictures': ['{n} photos', 'الصور: {n}', '{n} pictures'],
  'local.count_pictures.one': ['1 photo', 'صورة واحدة', '1 picture'],
  'pic.restore_back': ['Les photos des produits sont revenues aussi ({n}).', 'عادت صور المنتجات أيضا ({n}).', 'The product pictures came back too ({n}).'],
  'pic.restore_unreadable': [
    'Les données sont revenues, mais les photos de ce fichier n’ont pas pu être lues.',
    'عادت البيانات، لكن تعذرت قراءة صور هذا الملف.',
    'The data came back, but the pictures in this file could not be read.'],
}
