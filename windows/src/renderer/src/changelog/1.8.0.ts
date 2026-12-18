import type { Release } from '.'

export default {
  version: '1.8.0',
  date: '2026-12-18',
  en: [
    'New sale: the "Save & create receipt" button is now a receipt coming out of a printer. Point at it to see the total, and it prints out while the sale is saved',
    'New sale: a price you changed has a small "Reset to …" button, and "Remaining" stays grey until something is added',
    'Receipts: calmer rows with print and WhatsApp at hand, the rest under "…", and the list fits a small window',
    'Settings on the iPad: every section fits on screen, none hides past the edge',
    'Auto-lock is chosen from a list (5 minutes to 2 hours, or never); backups show their kind and time instead of a file name',
    'Activity log shows people\'s names and hides logins unless you choose them',
    'Small clean-ups: appointments say "30 min", fully paid invoices say so, fewer black buttons, labels on every icon button'
  ],
  ar: [
    'بيع جديد: زر "حفظ وإنشاء الإيصال" أصبح إيصالاً يخرج من طابعة. مرّر الماوس عليه لترى الإجمالي، ويُطبع أثناء حفظ البيع',
    'بيع جديد: السعر الذي غيّرته له زر صغير "رجوع إلى …"، و"المتبقي" يبقى رمادياً حتى تضيف شيئاً',
    'الإيصالات: صفوف أهدأ مع الطباعة وواتساب في متناول اليد والباقي تحت "…"، والقائمة تناسب النافذة الصغيرة',
    'الإعدادات على الآيباد: كل الأقسام تظهر على الشاشة ولا يختفي أي منها عند الحافة',
    'القفل التلقائي يُختار من قائمة (من 5 دقائق إلى ساعتين أو أبداً)، والنسخ الاحتياطية تظهر بنوعها ووقتها بدلاً من اسم الملف',
    'سجل النشاط يعرض أسماء الأشخاص ويخفي تسجيلات الدخول إلا إذا اخترتها',
    'تحسينات صغيرة: المواعيد تقول "30 دقيقة"، والفواتير المدفوعة بالكامل توضح ذلك، وأزرار سوداء أقل، وكل زر بأيقونة له اسم'
  ]
} satisfies Release
