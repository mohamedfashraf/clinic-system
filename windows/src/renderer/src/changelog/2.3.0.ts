import type { Release } from '.'

export default {
  version: '2.3.0',
  date: '2026-12-20',
  en: [
    'When the internet drops for a moment, the update check quietly tries once more before saying anything',
    "A failed update check now shows in the button itself (\"Couldn't check · Try again\"), and a stopped download stays in the menu so you can carry on",
    'Errors say what happened in plain words (for example "there is no internet connection" or "the disk is full") instead of technical codes',
    'If a page ever has a problem, it shows a short message with a reload button instead of an empty window. Your data is not touched'
  ],
  ar: [
    'عند انقطاع الإنترنت للحظة، يعيد البحث عن التحديثات المحاولة مرة واحدة بهدوء قبل أن يُظهر أي رسالة',
    'إذا تعذر البحث عن تحديثات يظهر ذلك داخل الزر نفسه («تعذر البحث · حاول مجدداً»)، وإذا توقف التنزيل يبقى الزر في القائمة لتكمل',
    'رسائل الأخطاء تقول ما حدث بكلمات واضحة (مثل «لا يوجد اتصال بالإنترنت» أو «القرص ممتلئ») بدلاً من رموز تقنية',
    'إذا حدثت مشكلة في صفحة تظهر رسالة قصيرة مع زر لإعادة التحميل بدلاً من نافذة فارغة، ولا تتأثر بياناتك'
  ]
} satisfies Release
