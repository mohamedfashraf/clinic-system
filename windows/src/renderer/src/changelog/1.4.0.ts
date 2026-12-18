import type { Release } from '.'

export default {
  version: '1.4.0',
  date: '2026-12-17',
  en: [
    'Inventory: several branches. Choose which of your products each branch keeps, receive boxes into it, move boxes between branches, and choose where a sale takes its stock from',
    'Users: two switches let a staff member add stock, remove stock, or both, without seeing costs',
    'Users: the last login from any device, and who is online now, updated by itself',
    'The Online badge shows who is logged in on each device',
    'About: "You have the latest version" stays visible and is no longer cut off'
  ],
  ar: [
    'المخزون: عدة فروع. اختر منتجات كل فرع، واستلم العلب فيه، وانقلها بين الفروع، واختر من أين تسحب عملية البيع',
    'المستخدمون: خياران يسمحان للموظف بإضافة المخزون أو خصمه أو كليهما، دون رؤية التكاليف',
    'المستخدمون: آخر دخول من أي جهاز، ومن المتصل الآن، ويتحدّث وحده',
    'علامة «متصل» تعرض من سجّل الدخول على كل جهاز',
    'حول البرنامج: تبقى عبارة «لديك أحدث إصدار» ظاهرة وكاملة'
  ]
} satisfies Release
