import type { Release } from '.'

export default {
  version: '1.6.1',
  date: '2026-12-18',
  en: [
    'Sync: a change to the clinic details on another laptop or the iPad (name, phone, website, currency, receipts) now shows here right away, without logging in again',
    'Fingerprint or face login is now a switch that shows clearly whether it is on, in Settings > Security and in the menu under your name',
    'After logging in with the password, the app offers once to turn on fingerprint or face login on that device',
    'When the app locks itself after some idle time, it asks for your fingerprint or face as soon as you are back',
    'While an update downloads, the button shows the speed and the time left'
  ],
  ar: [
    'المزامنة: أي تغيير في بيانات العيادة على جهاز آخر أو الآيباد (الاسم، الهاتف، الموقع، العملة، الإيصالات) يظهر هنا فوراً بدون إعادة الدخول',
    'الدخول بالبصمة أو الوجه أصبح مفتاحاً يوضح هل هو مفعّل، في الإعدادات > الأمان وفي القائمة تحت اسمك',
    'بعد الدخول بكلمة المرور، يعرض البرنامج مرة واحدة تفعيل الدخول بالبصمة أو الوجه على هذا الجهاز',
    'عندما يُقفل البرنامج نفسه بعد فترة بدون استخدام، يطلب بصمتك أو وجهك بمجرد عودتك',
    'أثناء تنزيل التحديث يعرض الزر السرعة والوقت المتبقي'
  ]
} satisfies Release
