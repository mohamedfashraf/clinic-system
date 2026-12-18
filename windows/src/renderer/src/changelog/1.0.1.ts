import type { Release } from '.'

export default {
  version: '1.0.1',
  date: '2026-12-13',
  en: [
    'iPhone/iPad: backups keep working after the app is updated',
    'Scrollbar on the left in Arabic, and kept off the cards',
    'The top bar follows dark/light mode at once',
    'Dashboard: "View all" is never cut off'
  ],
  ar: [
    'iPhone/iPad: النسخ الاحتياطي يستمر بعد تحديث البرنامج',
    'شريط التمرير على اليسار بالعربية وبعيد عن البطاقات',
    'الشريط العلوي يتبع الوضع الداكن/الفاتح فوراً',
    'الرئيسية: "عرض الكل" لا يُقطع أبداً'
  ]
} satisfies Release
