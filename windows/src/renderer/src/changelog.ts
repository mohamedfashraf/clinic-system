/**
 * What changed in each version, shown in Settings > About (newest first). Every release adds its entry at the top,
 * in both languages, in words the clinic understands (no technical details).
 */
export interface Release {
  version: string
  date: string
  en: string[]
  ar: string[]
}

export const CHANGELOG: Release[] = [
  {
    version: '2.0.0',
    date: '2026-12-18',
    en: [
      'A new side menu: a floating card with the pages in groups (Today, Money, Clinic) and "New sale" on top. Press ☰ to fold it into a slim strip of icons and give the page more room; it slides open and closed and remembers your choice',
      'Every page and every Settings tab now opens at once, and the grey loading shapes only appear when something really takes a moment',
      'New sale: when you point at the receipt button, the paper shows the items and the total like a real receipt',
      'A calmer top bar: it blends into the page, the search sits in the middle, and the bell, language, dark mode and online status are plain round buttons. Online is shown by sync arrows with a small dot (green online, orange connecting, grey offline, red problem) that turn while changes are sent',
      'A cleaner logo on the sign-in screen and in About, without the app-icon square'
    ],
    ar: [
      'قائمة جانبية جديدة: بطاقة عائمة فيها الصفحات في مجموعات (اليوم، الحسابات، العيادة) و"بيع جديد" في أعلاها. اضغط ☰ لتصغيرها إلى شريط أيقونات رفيع وإعطاء الصفحة مساحة أكبر؛ تنفتح وتنطوي بحركة ناعمة وتتذكر اختيارك',
      'كل الصفحات وكل أقسام الإعدادات تفتح فوراً، وأشكال التحميل الرمادية تظهر فقط عندما يستغرق الأمر وقتاً فعلاً',
      'بيع جديد: عند تمرير الماوس على زر الإيصال تُظهر الورقة العناصر والإجمالي مثل إيصال حقيقي',
      'شريط علوي أهدأ: يندمج مع الصفحة، والبحث في المنتصف، والجرس واللغة والوضع الداكن وحالة الاتصال أزرار دائرية بسيطة. الاتصال يظهر بأسهم المزامنة مع نقطة صغيرة (أخضر متصل، برتقالي جارٍ الاتصال، رمادي غير متصل، أحمر مشكلة) وتدور أثناء إرسال التغييرات',
      'شعار أنظف في شاشة الدخول وفي "حول البرنامج" بدون مربع أيقونة التطبيق'
    ]
  },
  {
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
  },
  {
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
  },
  {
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
  },
  {
    version: '1.6.0',
    date: '2026-12-17',
    en: [
      'Log in with your fingerprint, face or PIN on a PC with Windows Hello, and with Face ID, Touch ID or the passcode on iPhone and iPad. Turn it on from the menu under your name; it is off until you do, and your password keeps working',
      'The update button now also shows the download speed'
    ],
    ar: [
      'الدخول بالبصمة أو الوجه أو رمز PIN على أجهزة ويندوز التي بها Windows Hello، وباستخدام Face ID أو Touch ID أو رمز الجهاز على الآيفون والآيباد. فعّله من القائمة تحت اسمك؛ يظل مغلقاً حتى تفعّله، وكلمة المرور تظل تعمل',
      'زر التحديث يعرض الآن سرعة التنزيل أيضاً'
    ]
  },
  {
    version: '1.5.1',
    date: '2026-12-17',
    en: ['Settings: the corner of the bar at the top now follows the rounded card'],
    ar: ['الإعدادات: زاوية الشريط العلوي أصبحت مطابقة لاستدارة البطاقة']
  },
  {
    version: '1.5.0',
    date: '2026-12-17',
    en: [
      'A new logo: a C for Clinic around a cross, the same on the app icon, the login screen and here',
      'A calmer look on every page: plain greys, softer cards and lighter titles, and small grey text is easier to read',
      'Dark mode is darker and clearer, and the main button is now white',
      'The home page starts with today’s date; in the chart, today is black and the days before it are grey',
      'In the side menu the open page is a quiet grey, so the main button stands out'
    ],
    ar: [
      'شعار جديد: حرف C حول علامة الصليب الطبي، وهو نفسه في أيقونة البرنامج وشاشة الدخول وهنا',
      'شكل أهدأ في كل الصفحات: رمادي صافٍ وبطاقات أنعم وعناوين أخف، والنص الرمادي الصغير أسهل في القراءة',
      'الوضع الداكن أغمق وأوضح، والزر الرئيسي أصبح أبيض',
      'الصفحة الرئيسية تبدأ بتاريخ اليوم، وفي الرسم البياني اليوم بالأسود والأيام السابقة بالرمادي',
      'في القائمة الجانبية الصفحة المفتوحة بلون رمادي هادئ، ليبقى الزر الرئيسي هو الأوضح'
    ]
  },
  {
    version: '1.4.2',
    date: '2026-12-17',
    en: [
      'iPhone/iPad: the area behind the clock and battery is now one piece with the app, so it changes to dark or light at the same moment and never shows another colour',
      'iPhone/iPad: on the login screen the form stays above the keyboard and nothing slides under the clock',
      'iPhone/iPad: the glass effect is gone; menus and the tab bar are solid and clear again'
    ],
    ar: [
      'iPhone/iPad: المنطقة خلف الساعة والبطارية أصبحت جزءاً واحداً مع البرنامج، فتتغير للوضع الداكن أو الفاتح في نفس اللحظة ولا تظهر بلون آخر',
      'iPhone/iPad: في شاشة الدخول يبقى النموذج فوق لوحة المفاتيح ولا ينزلق شيء تحت الساعة',
      'iPhone/iPad: أُزيل تأثير الزجاج، وعادت القوائم وشريط الأقسام بلون ثابت وواضح'
    ]
  },
  {
    version: '1.4.1',
    date: '2026-12-17',
    en: [
      'Every page now shows its shape in grey while it loads, like the dashboard: Insights, patient page, invoices, receipts, users, devices, branches and product boxes. No more moving dots, and no "nothing here" before the data arrives',
      'iPhone/iPad: side panels (product, invoice) slide in, and the bar with the clock and battery no longer takes the colour of the panel',
      'New sale: it is now clear that you can type a higher or lower price for one sale; one tap goes back to the default price. On the iPhone the name, quantity and price now fit the screen',
      'Times are shown with AM and PM everywhere, also on receipts and in reminders, and an appointment is set with AM or PM',
      'iPhone/iPad: tidier screens. Dashboard amounts use the whole card, rows no longer show names without a value, the chosen Settings tab is always in view, and all page titles look the same',
      'iPhone/iPad with iOS 26 or later: menus and the iPhone tab bar use the real Liquid Glass of iOS'
    ],
    ar: [
      'كل الصفحات تعرض شكلها باللون الرمادي أثناء التحميل مثل الرئيسية: التحليلات وملف المريض والفواتير والإيصالات والمستخدمون والأجهزة والفروع وعلب المنتج. لا نقاط متحركة، ولا عبارة «لا يوجد» قبل وصول البيانات',
      'iPhone/iPad: اللوحات الجانبية (المنتج والفاتورة) تنزلق عند الفتح، وشريط الساعة والبطارية لم يعد يأخذ لون اللوحة',
      'بيع جديد: أصبح واضحاً أنه يمكنك كتابة سعر أعلى أو أقل لبيع واحد، وبضغطة واحدة ترجع للسعر الأساسي. وعلى iPhone أصبح الاسم والكمية والسعر ظاهرة كلها على الشاشة',
      'الأوقات تظهر بصيغة ص / م في كل مكان، حتى في الإيصالات ورسائل التذكير، ويُحدَّد الموعد بـ ص أو م',
      'iPhone/iPad: شاشات أكثر ترتيباً. مبالغ الرئيسية تأخذ عرض البطاقة كله، ولا تظهر أسماء بلا قيمة في القوائم، والقسم المختار في الإعدادات ظاهر دائماً، وعناوين الصفحات بشكل واحد',
      'iPhone/iPad بنظام iOS 26 أو أحدث: القوائم وشريط الأقسام في iPhone بتأثير الزجاج الحقيقي من iOS'
    ]
  },
  {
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
  },
  {
    version: '1.3.0',
    date: '2026-12-17',
    en: ['iPhone/iPad: an update button in the app. It backs up your data, then opens SideStore to install the new version'],
    ar: ['iPhone/iPad: زر للتحديث داخل البرنامج. يحفظ نسخة احتياطية من بياناتك ثم يفتح SideStore لتثبيت الإصدار الجديد']
  },
  {
    version: '1.2.0',
    date: '2026-12-17',
    en: [
      'The dashboard shows its layout at once and fills in as it loads',
      'What you just saved pulses once (patients, stock, appointments, payments, users, backups)',
      'Icons change smoothly: dark mode, copy → done, online/offline',
      'iPhone/iPad: Save and Cancel stay at the bottom of forms; bigger buttons in lists',
      'Pop-ups open with a short, smooth animation'
    ],
    ar: [
      'الرئيسية تظهر فوراً وتكتمل أثناء التحميل',
      'ما حفظته للتو يومض مرة واحدة (المرضى، المخزون، المواعيد، الدفعات، المستخدمون، النسخ الاحتياطي)',
      'الأيقونات تتغير بنعومة: الوضع الداكن، النسخ ← تم، متصل/غير متصل',
      'iPhone/iPad: زرا الحفظ والإلغاء يبقيان أسفل النماذج، وأزرار أكبر في القوائم',
      'النوافذ المنبثقة تفتح بحركة قصيرة وناعمة'
    ]
  },
  {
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
  },
  {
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
  },
  {
    version: '1.0.0',
    date: '2026-12-12',
    en: [
      'A laptop or iPad on an older version is told to update',
      'Laptops list marks devices that need an update',
      'Spinning buttons while password actions and saves run',
      'New iPhone/iPad icon; iPad uses the whole screen'
    ],
    ar: [
      'الجهاز الذي عليه إصدار أقدم يُنبَّه للتحديث',
      'قائمة الأجهزة تُظهر الأجهزة التي تحتاج تحديثاً',
      'مؤشر انتظار أثناء الإجراءات بكلمة المرور والحفظ',
      'أيقونة جديدة لـ iPhone/iPad، وiPad يستخدم الشاشة كاملة'
    ]
  },
  {
    version: '0.8.2',
    date: '2026-12-12',
    en: ['New setup and login screens: full screen, three clear ways to start'],
    ar: ['شاشات إعداد ودخول جديدة: بملء الشاشة وثلاث طرق واضحة للبدء']
  },
  {
    version: '0.8.1',
    date: '2026-12-12',
    en: [
      'The iPhone and iPad app: joins the clinic like another laptop',
      'iPhone look: bottom tab bar, large titles, lists instead of wide tables',
      'Windows and iPhone/iPad always share the same version'
    ],
    ar: [
      'برنامج iPhone وiPad: ينضم إلى العيادة مثل أي جهاز آخر',
      'شكل iPhone: شريط تبويب سفلي، عناوين كبيرة، قوائم بدل الجداول العريضة',
      'نسخة Windows ونسخة iPhone/iPad دائماً بنفس رقم الإصدار'
    ]
  },
  {
    version: '0.8.0',
    date: '2026-12-02',
    en: [
      'Developer screens: health, logins and errors',
      'Clinic website on receipts',
      'A new laptop finds a copied invitation by itself'
    ],
    ar: ['شاشات المطوّر: الحالة وتسجيلات الدخول والأخطاء', 'موقع العيادة على الإيصالات', 'الجهاز الجديد يجد الدعوة المنسوخة تلقائياً']
  },
  {
    version: '0.7.1',
    date: '2026-12-01',
    en: ['Personal invitations: join with an invitation and your own password', 'Easier sync setup'],
    ar: ['دعوات شخصية: الانضمام بدعوة وكلمة مرورك', 'إعداد أسهل للمزامنة']
  },
  {
    version: '0.6.2',
    date: '2026-11-30',
    en: [
      'Online sync: several laptops on the same data, online and offline',
      'Laptops screen: who is connected and logged in',
      'Choose who can log in on each laptop'
    ],
    ar: ['المزامنة عبر الإنترنت: عدة أجهزة على نفس البيانات، متصلة أو غير متصلة', 'شاشة الأجهزة: من المتصل ومن سجّل الدخول', 'اختيار من يمكنه الدخول على كل جهاز']
  },
  {
    version: '0.5.0',
    date: '2026-11-30',
    en: ['Backups include patient photos, with a second copy and status', 'Restore daily backups on a new PC', 'Profit in Insights'],
    ar: ['النسخ الاحتياطية تشمل صور المرضى مع نسخة ثانية وحالتها', 'استعادة النسخ اليومية على جهاز جديد', 'الأرباح في التحليلات']
  },
  {
    version: '0.4.0',
    date: '2026-11-30',
    en: ['Custom access: choose the pages each user can open', 'Edit users', 'Pay in any currency'],
    ar: ['صلاحيات مخصصة: اختيار الصفحات لكل مستخدم', 'تعديل المستخدمين', 'الدفع بأي عملة']
  },
  {
    version: '0.3.5',
    date: '2026-11-30',
    en: ['Clinic logo and receipt preview', 'Discount switch', 'Softer tables and tabs'],
    ar: ['شعار العيادة ومعاينة الإيصال', 'مفتاح الخصم', 'جداول وتبويبات أنعم']
  },
  {
    version: '0.3.2',
    date: '2026-11-29',
    en: ['Insights page', 'Every page fills the window', 'Readable activity log'],
    ar: ['صفحة التحليلات', 'كل صفحة تملأ النافذة', 'سجل نشاط أوضح']
  },
  {
    version: '0.3.0',
    date: '2026-11-29',
    en: ['New inventory: your own products and stock notifications', 'Staff see inventory without changing it'],
    ar: ['مخزون جديد: منتجاتك الخاصة وتنبيهات المخزون', 'الموظفون يرون المخزون دون تعديله']
  },
  {
    version: '0.2.2',
    date: '2026-11-27',
    en: ['Sales in other currencies (USD, EUR, SAR…)'],
    ar: ['البيع بعملات أخرى (دولار، يورو، ريال…)']
  },
  {
    version: '0.2.0',
    date: '2026-11-27',
    en: ['Redesigned dashboard'],
    ar: ['تصميم جديد للرئيسية']
  },
  {
    version: '0.1.9',
    date: '2026-11-27',
    en: ['One-click receipt printing', 'Discount in %', 'Who owes money list'],
    ar: ['طباعة الإيصال بضغطة واحدة', 'الخصم بالنسبة المئوية', 'قائمة من عليهم مبالغ']
  },
  {
    version: '0.1.0',
    date: '2026-11-27',
    en: ['First version: patients, visits and sales, receipts, inventory, appointments'],
    ar: ['الإصدار الأول: المرضى، الزيارات والمبيعات، الإيصالات، المخزون، المواعيد']
  }
]
