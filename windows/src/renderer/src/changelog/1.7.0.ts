import type { Release } from '.'

export default {
  version: '1.7.0',
  date: '2026-12-18',
  en: [
    'Sync is now instant: a change on one laptop or the iPad shows on the others within a moment, sent and received over the live connection',
    'Settings > Laptops and the sync window now say whether all devices have the same data, and if not, which kind of data is different',
    'Sync reconnects by itself as soon as the computer wakes up or is unlocked, the internet comes back, or you return to the app'
  ],
  ar: [
    'المزامنة أصبحت فورية: أي تغيير على جهاز أو على الآيباد يظهر على الأجهزة الأخرى خلال لحظة، عبر الاتصال المباشر',
    'الإعدادات > الأجهزة ونافذة المزامنة توضح الآن هل كل الأجهزة عليها نفس البيانات، وإن لم تكن، ما نوع البيانات المختلفة',
    'المزامنة تعيد الاتصال وحدها فور استيقاظ الجهاز أو فتح قفله، أو عودة الإنترنت، أو رجوعك إلى البرنامج'
  ]
} satisfies Release
