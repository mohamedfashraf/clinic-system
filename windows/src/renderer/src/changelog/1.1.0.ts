import type { Release } from '.'

export default {
  version: '1.1.0',
  date: '2026-12-13',
  en: [
    'Version history with what changed, right here in About',
    'iPad: pop-up forms look like iOS sheets; calendars open full size',
    'iPhone/iPad: no white flash on start; the top bar has the right colour at once',
    'iPhone/iPad: no "backups only on this device" warning (its data is also on the laptops)'
  ],
  ar: [
    'سجل الإصدارات وما تغيّر في كل إصدار، هنا في صفحة حول البرنامج',
    'iPad: النوافذ المنبثقة بشكل iOS، والتقويم يفتح بحجم كامل',
    'iPhone/iPad: لا وميض أبيض عند الفتح، والشريط العلوي بلونه الصحيح فوراً',
    'iPhone/iPad: لا تحذير "النسخ الاحتياطية على هذا الجهاز فقط" (البيانات موجودة على الأجهزة الأخرى أيضاً)'
  ]
} satisfies Release
