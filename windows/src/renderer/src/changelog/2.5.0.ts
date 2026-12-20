import type { Release } from '.'

export default {
  version: '2.5.0',
  date: '2026-12-20',
  en: [
    "Today's appointments on the dashboard: the next visit is shown big with Arrived, Open file and a WhatsApp reminder, and the rest of the day sits under it",
    'Appointments have a new status, Arrived, for a patient who is waiting. Mark them Done from the dashboard when the visit ends',
    'Recent sales on the dashboard are now tiles with the amount, the patient and what is still to pay',
    'New sale: the visit details (area, follow-up, done by, notes, receipt) open as small lists you pick from with one click: past areas, the clinic team, follow-up in 1 week to 3 months. Typing is only for something new',
    'A sale takes stock only from its branch: an item that is short in that branch is marked, and switching branch tells you which items are kept elsewhere',
    'Expired and used-up boxes no longer count as stock you can sell',
    'Every button has the same corner, and highlights follow the corner of the card they sit in',
    'The dashboard fits smaller windows: cards shrink and lists show only whole rows',
    'The search bar sits exactly in the middle of the top bar, and the folded side menu no longer looks squashed',
    'On the iPad, table titles stay solid when you scroll'
  ],
  ar: [
    'مواعيد اليوم في الرئيسية: الزيارة التالية تظهر كبيرة مع «وصل» و«فتح الملف» وتذكير واتساب، وبقية اليوم تحتها',
    'حالة جديدة للمواعيد، «وصل»، للمريض المنتظر. اجعلها «تم» من الرئيسية عند انتهاء الزيارة',
    'آخر المبيعات في الرئيسية أصبحت بطاقات فيها المبلغ والمريض والمتبقي',
    'بيع جديد: تفاصيل الزيارة (المنطقة، المتابعة، المنفذ، الملاحظات، الإيصال) تفتح كقوائم قصيرة تختار منها بنقرة: المناطق السابقة، فريق العيادة، متابعة بعد أسبوع حتى 3 أشهر. الكتابة فقط لشيء جديد',
    'البيع يأخذ المخزون من فرعه فقط: البند الناقص في هذا الفرع يظهر بعلامة، وعند تغيير الفرع يخبرك بالبنود الموجودة في فروع أخرى',
    'العلب المنتهية أو الفارغة لم تعد تُحسب مخزوناً قابلاً للبيع',
    'كل الأزرار بنفس الزاوية، والتظليل يتبع زاوية البطاقة التي هو فيها',
    'الرئيسية تتسع للنوافذ الأصغر: البطاقات تصغر والقوائم تعرض صفوفاً كاملة فقط',
    'شريط البحث في منتصف الشريط العلوي تماماً، والقائمة الجانبية المطوية لم تعد مضغوطة',
    'على الآيباد عناوين الجداول تبقى واضحة عند التمرير'
  ]
} satisfies Release
