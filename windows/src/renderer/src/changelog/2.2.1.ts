import type { Release } from '.'

export default {
  version: '2.2.1',
  date: '2026-12-19',
  en: [
    'Fixed: the update button on the sign-in screen has the same rounded corners as the sign-in button again',
    'Fixed: while an update downloads, the small button in the folded side menu no longer looks like a pill: it has the same corners as the other menu buttons'
  ],
  ar: [
    'إصلاح: زر التحديث في شاشة الدخول أصبح بنفس زوايا زر تسجيل الدخول',
    'إصلاح: أثناء تنزيل التحديث لم يعد الزر الصغير في القائمة الجانبية المطوية بشكل كبسولة، وأصبح بنفس زوايا باقي أزرار القائمة'
  ]
} satisfies Release
