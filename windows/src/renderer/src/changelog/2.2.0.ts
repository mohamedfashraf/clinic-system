import type { Release } from '.'

export default {
  version: '2.2.0',
  date: '2026-12-19',
  en: [
    'Search: the search box at the top moves to the middle of the screen when you open it, so there is only ever one box',
    'On the iPad the search results no longer go under the keyboard',
    'On iPhone and iPad the bar at the top of Settings stays solid while you scroll',
    'On the sign-in screen the English/Arabic switch now sits in the corner, away from the logo and the fields',
    'Small hints that appear over buttons have a smaller corner, and the "Sync now" and update buttons follow the same corners as the rest of the app',
    'In the folded side menu the add button is the same size as the other buttons'
  ],
  ar: [
    'البحث: خانة البحث في الأعلى تنتقل إلى منتصف الشاشة عند فتحها، فتظهر خانة واحدة فقط',
    'على الآيباد لم تعد نتائج البحث تختفي تحت لوحة المفاتيح',
    'على الآيفون والآيباد يبقى الشريط في أعلى الإعدادات ثابتاً وغير شفاف أثناء التمرير',
    'في شاشة الدخول أصبح زر العربية/الإنجليزية في زاوية الشاشة بعيداً عن الشعار والحقول',
    'التلميحات الصغيرة فوق الأزرار أصبحت بزاوية أصغر، وزر "مزامنة الآن" وزر التحديث يتبعان نفس زوايا باقي البرنامج',
    'في القائمة الجانبية المطوية أصبح زر الإضافة بنفس حجم باقي الأزرار'
  ]
} satisfies Release
