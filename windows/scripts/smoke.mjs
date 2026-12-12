// End-to-end smoke test: launches the built app with a throwaway data folder and walks the
// main flow in the Arabic UI, taking screenshots. Run `npm run build` first, then:
//   node scripts/smoke.mjs <empty-data-dir> <screenshot-dir>
import { _electron as electron } from 'playwright-core'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const APP = resolve(import.meta.dirname, '..')
const DATA = resolve(process.argv[2] ?? join(APP, '.smoke-data'))
const SHOTS = resolve(process.argv[3] ?? join(APP, '.smoke-shots'))
mkdirSync(SHOTS, { recursive: true })
// The test needs an empty data folder (it starts at the setup wizard). Clear the default one.
if (!process.argv[2]) rmSync(DATA, { recursive: true, force: true })

const exe = join(APP, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron')
const PACKAGED = process.env.SMOKE_EXE
const app = await electron.launch({ executablePath: PACKAGED || exe, args: PACKAGED ? [] : [APP], env: (() => { const e = { ...process.env, CLINIC_DATA_DIR: DATA }; delete e.ELECTRON_RUN_AS_NODE; return e })() })
const page = await app.firstWindow()
page.on('console', (m) => m.type() === 'error' && console.log('[renderer error]', m.text()))
const shot = async (name) => {
  await page.waitForTimeout(400)
  await page.screenshot({ path: join(SHOTS, `${name}.png`) })
  console.log('shot', name)
}
const step = (s) => console.log('▶', s)

try {
  await page.waitForSelector('text=مرحباً بك في إدارة العيادة', { timeout: 20000 })
  step('setup wizard')
  await shot('01-setup')
  await page.getByText('إعداد عيادة جديدة', { exact: true }).click()
  await page.getByLabel('اسم العيادة').fill('عيادة د. أشرف للتجميل')
  await page.getByLabel('اسمك').fill('د. أشرف')
  await page.getByLabel('اسم المستخدم').fill('doctor')
  await page.getByLabel('كلمة المرور', { exact: false }).first().fill('secret123')
  await page.getByLabel('تأكيد كلمة المرور').fill('secret123')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 600))
  await shot('02-setup-admin-small-screen')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1180, 760))
  await page.getByRole('button', { name: 'إنشاء الحساب' }).click()
  await page.waitForSelector('.recovery-code', { timeout: 15000 })
  await shot('03-recovery-code')
  await page.getByLabel('لقد طبعت').check()
  await page.getByRole('button', { name: 'ابدأ استخدام البرنامج' }).click()
  await page.waitForSelector('text=المحصّل اليوم', { timeout: 15000 })
  await shot('04-dashboard')

  step('add product + receive 3 boxes')
  await page.getByRole('link', { name: 'المخزون' }).click()
  await page.getByRole('button', { name: 'منتج جديد' }).first().click()
  await page.getByLabel('اسم المنتج').fill('Juvederm Voluma')
  await page.getByLabel('الماركة').fill('Allergan')
  await page.getByRole('textbox', { name: 'العدد داخل العلبة' }).fill('2')
  await page.getByRole('textbox', { name: 'كمية كل زجاجة' }).fill('0.5')
  await page.getByRole('textbox', { name: 'المستخدم لكل مريض' }).fill('0.5')
  await shot('04b-product-form')
  const boxes = () => page.evaluate(() => JSON.stringify([...document.querySelectorAll('.mantine-Modal-content, .mantine-Modal-content [role=radiogroup] > *, .mantine-Modal-content input:not([aria-label])')].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round) })))
  const still = await boxes()
  for (const name of ['فيال', 'بدون عبوة', 'أخرى…', 'سرنجات', 'زجاجات']) {
    await page.getByRole('radiogroup', { name: 'ماذا يوجد داخل العلبة' }).getByRole('radio', { name }).click()
    await page.waitForTimeout(250)
    if ((await boxes()) !== still) throw new Error('the product form moved after choosing ' + name)
  }
  await page.getByLabel('سعر البيع').fill('6000')
  await page.getByLabel('التكلفة').fill('3500')
  await page.getByLabel('تنبيه انخفاض').fill('2')
  await page.getByRole('dialog').getByRole('button', { name: 'حفظ' }).click()
  await page.waitForSelector('text=Juvederm Voluma')
  await page.getByRole('row', { name: /Juvederm/ }).getByRole('button', { name: 'استلام مخزون' }).click()
  await page.getByLabel('عدد العلب').fill('3')
  await page.getByLabel('رقم التشغيلة').fill('JV-2026-A')
  await page.getByRole('dialog').getByRole('button', { name: 'استلام مخزون' }).click()
  await page.waitForTimeout(600)
  await shot('05-inventory')
  // Nothing is fixed: own unit, container and category.
  await page.getByRole('button', { name: 'منتج جديد' }).first().click()
  await page.getByLabel('اسم المنتج').fill('خيط خاص')
  await page.getByRole('textbox', { name: 'الفئة' }).fill('فئتي')
  await page.getByRole('radiogroup', { name: 'كيف تقيسه' }).getByRole('radio', { name: 'أخرى…' }).click()
  await page.getByRole('textbox', { name: 'اكتب ما تريد' }).fill('خيط')
  await page.getByRole('radiogroup', { name: 'ماذا يوجد داخل العلبة' }).getByRole('radio', { name: 'أخرى…' }).click()
  await page.getByRole('textbox', { name: 'اكتب ما تريد' }).first().fill('كيس')
  await page.getByRole('textbox', { name: 'العدد داخل العلبة' }).fill('3')
  await page.getByRole('textbox', { name: 'كمية كل كيس' }).fill('4')
  await page.keyboard.press('Tab')
  await shot('05a-custom-product')
  await page.getByRole('dialog').getByRole('button', { name: 'حفظ' }).click()
  await page.getByRole('row', { name: /خيط خاص.*فئتي/ }).waitFor()

  step('open a box from the product drawer')
  await page.getByRole('row', { name: /Juvederm/ }).getByText('Juvederm Voluma').click()
  await page.getByRole('button', { name: 'فتح علبة' }).first().click()
  await page.getByRole('button', { name: 'تأكيد' }).click()
  await page.waitForTimeout(600)
  await shot('06-box-opened')
  await page.getByRole('button', { name: 'تعديل', exact: true }).click()
  await page.waitForTimeout(600)
  await shot('06a-edit-in-front')
  // A real click on the field: fails if the side panel covers the pop-up.
  await page.getByRole('textbox', { name: 'المستخدم لكل مريض' }).click({ timeout: 5000 })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(500)
  if (await page.getByText('تعديل المنتج').count()) throw new Error('Escape did not close the edit pop-up')
  if (!(await page.getByText('قيد الاستخدام الآن').isVisible())) throw new Error('Escape also closed the side panel')
  await page.keyboard.press('Escape')

  step('add a service')
  await page.getByRole('tab', { name: 'قائمة الخدمات' }).click()
  await page.getByRole('button', { name: 'خدمة جديدة' }).first().click()
  await page.getByRole('dialog').getByLabel('الخدمة / الإجراء').fill('حقن فيلر')
  await page.getByRole('dialog').getByLabel('السعر الافتراضي').fill('1500')
  await page.getByRole('dialog').getByRole('button', { name: 'حفظ' }).click()
  await page.waitForSelector('text=ظاهرة')
  await shot('06c-services-catalog')

  step('new sale with new patient')
  await page.getByRole('link', { name: 'زيارة / بيع جديد' }).click()
  await page.getByRole('button', { name: 'مريض جديد' }).click()
  await page.waitForTimeout(600)
  await shot('06b-new-patient-form')
  await page.getByLabel('الاسم بالكامل').fill('منى محمد')
  await page.getByRole('textbox', { name: /^الهاتف/ }).fill('01012345678')
  await page.getByLabel('الحساسية').fill('ليدوكايين')
  await page.getByRole('dialog').getByRole('button', { name: 'حفظ' }).click()
  await page.waitForTimeout(800)
  await page.getByPlaceholder('ابحث وأضف خدمة…').click()
  await page.keyboard.type('حقن')
  await page.getByRole('option', { name: /حقن فيلر/ }).click()
  await page.getByPlaceholder('ابحث وأضف منتجاً…').click()
  await page.getByRole('option', { name: /Juvederm Voluma/ }).click()
  // The usual amount per patient is prefilled; this patient takes a whole box.
  const lineQty = page.getByRole('textbox', { name: 'الكمية' }).last()
  if ((await lineQty.inputValue()) !== '0.5') throw new Error('per-patient amount not prefilled: ' + (await lineQty.inputValue()))
  await lineQty.fill('1')
  await page.getByLabel('المنطقة المعالجة').fill('الخدود')
  // 10% discount via the % switch, then back to amount
  await page.getByText('%', { exact: true }).click()
  await page.getByLabel('الخصم').fill('10')
  await page.waitForTimeout(300)
  await shot('07b-discount-pct')
  await page.locator('.unit-switch label').first().click()
  const paid = page.getByLabel('المدفوع الآن')
  await paid.fill('5000')
  const doneBy = page.getByRole('textbox', { name: 'تمت بواسطة' })
  await doneBy.fill('المساعدة نور')
  await page.keyboard.press('Escape')
  // hover the ⓘ next to "Units per box"-style help: use the paid-now field help
  await page.locator('label:has-text("المدفوع الآن") svg').hover()
  await page.waitForTimeout(600)
  await shot('07a-tooltip')
  await shot('07-new-sale')
  await page.getByRole('button', { name: 'حفظ وإنشاء الإيصال' }).click()
  await page.waitForSelector('text=تم إنشاء إيصال PDF', { timeout: 30000 })
  await page.waitForSelector('iframe[title=receipt]')
  await page.waitForTimeout(800)
  await page.waitForSelector('text=انتهت العلبة')
  await shot('08-sale-saved')
  await page.getByRole('button', { name: 'عرض الإيصال' }).click()
  await page.waitForTimeout(1200)
  await shot('08b-receipt-modal')
  await page.keyboard.press('Escape')

  step('patient profile')
  await page.getByRole('button', { name: 'ملف المريض' }).click()
  await page.waitForTimeout(800)
  await shot('09-patient-profile')
  await page.getByRole('tab', { name: /المنتجات المستخدمة/ }).click()
  await shot('10-products-used')

  step('sale in USD')
  await page.getByRole('link', { name: 'زيارة / بيع جديد' }).click()
  await page.waitForTimeout(600)
  await page.getByPlaceholder('ابحث واختر المريض').click()
  await page.getByRole('option', { name: /منى محمد/ }).click()
  await page.getByRole('textbox', { name: 'العملة' }).click()
  await page.getByRole('option', { name: 'USD', exact: true }).click()
  if (await page.getByText('سعر الصرف').count()) throw new Error('the sale still asks for an exchange rate')
  await page.getByPlaceholder('ابحث وأضف خدمة…').click()
  await page.getByRole('option', { name: /حقن فيلر/ }).click()
  await page.waitForTimeout(400)
  // The EGP price must not become a USD price: it has to be typed.
  const usdPrice = page.getByRole('textbox', { name: 'سعر الوحدة' }).last()
  if ((await usdPrice.inputValue()) !== '') throw new Error('price carried over: ' + (await usdPrice.inputValue()))
  if (await page.getByRole('button', { name: 'حفظ وإنشاء الإيصال' }).isEnabled()) throw new Error('can save without a price')
  await page.getByText('سعر القائمة').waitFor()
  await usdPrice.fill('100')
  await shot('15-usd-sale')
  await page.getByRole('button', { name: 'حفظ وإنشاء الإيصال' }).click()
  await page.waitForSelector('text=تم إنشاء إيصال PDF', { timeout: 30000 })
  await page.getByRole('link', { name: 'الرئيسية' }).click()
  await page.waitForTimeout(800)
  await shot('16-dashboard-all')
  await page.getByRole('textbox', { name: 'عملة الرسم البياني' }).click()
  await page.getByRole('option', { name: '$', exact: true }).click()
  await page.waitForTimeout(800)
  await shot('17-dashboard-usd')

  step('patients who owe money')
  await page.getByRole('link', { name: 'المرضى' }).click()
  await page.getByText('عليهم مبالغ').click()
  await page.waitForSelector('text=إجمالي المستحق')
  await shot('10c-owing')

  step('receipts page')
  await page.getByRole('link', { name: 'الإيصالات' }).click()
  await page.waitForSelector('text=A-0001')
  await shot('10a-receipts')

  step('insights')
  await page.getByRole('link', { name: 'التحليلات' }).click()
  await page.waitForSelector('text=استهلاك المنتجات')
  await page.waitForTimeout(500)
  await shot('10d-insights')

  step('settings: about & updates')
  await page.getByRole('link', { name: 'الإعدادات' }).click()
  await page.getByRole('tab', { name: 'حول البرنامج والتحديثات' }).click()
  await page.waitForTimeout(500)
  await shot('10b-about-updates')

  step('English + dark mode')
  await page.getByText('EN', { exact: true }).click()
  await page.goto(page.url().replace(/#.*$/, '#/'))
  await page.waitForTimeout(800)
  await shot('11-dashboard-en')
  await page.evaluate(() => localStorage.setItem('cm.color-scheme', 'dark'))
  await page.reload()
  await page.waitForTimeout(1500)
  await shot('12-dashboard-dark')
  await page.evaluate(() => localStorage.setItem('cm.color-scheme', 'light'))
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.unmaximize(); w.setSize(900, 640) })
  await page.reload()
  await page.waitForTimeout(1500)
  await shot('13-narrow-window')
  await page.getByRole('link', { name: 'New Visit / Sale' }).click()
  await page.waitForTimeout(800)
  await shot('14-narrow-new-sale')

  step('staff: inventory is view-only, sales subtract stock')
  const api = (channel, payload) => page.evaluate(([c, p]) => window.api.invoke(c, p), [channel, payload])
  const ok = async (channel, payload) => {
    const r = await api(channel, payload)
    if (!r.ok) throw new Error(`${channel}: ${r.error}`)
    return r.data
  }
  const must = (cond, msg) => {
    if (!cond) throw new Error(msg)
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1180, 760))
  await ok('users:create', { username: 'nour', displayName: 'Nour', role: 'staff', password: 'secret456' })
  await ok('auth:logout')
  await ok('auth:login', { username: 'nour', password: 'secret456' })
  await page.evaluate(() => (location.hash = '#/'))
  await page.reload()
  await page.getByRole('link', { name: 'Inventory' }).waitFor()
  const changeButtons = page.getByRole('button', { name: /Receive stock|Open box|Add product|New product/i })
  await page.waitForTimeout(1000)
  must((await changeButtons.count()) === 0, 'staff see a stock button on the dashboard')
  await shot('18-staff-dashboard')
  await page.getByRole('link', { name: 'Inventory' }).click()
  await page.waitForSelector('text=View only.')
  await page.getByRole('row', { name: /Juvederm/ }).waitFor()
  must((await changeButtons.count()) === 0, 'staff see a stock button in the list')
  await shot('19-staff-inventory-en')
  await page.getByText('Juvederm Voluma').click()
  await page.getByRole('dialog').getByRole('tab', { name: 'Boxes' }).click()
  await page.getByRole('dialog').getByText('1 ml in each').waitFor()
  must((await page.getByRole('dialog').getByRole('button', { name: /Receive|Open box|Edit/i }).count()) === 0, 'staff see a stock button in the drawer')
  await shot('20-staff-drawer-en')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(500)
  await page.getByText('عربي', { exact: true }).click()
  await page.waitForSelector('text=للعرض فقط')
  await shot('21-staff-inventory-ar')

  await page.getByRole('button', { name: 'إشعارات المخزون' }).click()
  await page.waitForTimeout(400)
  await shot('22-bell')
  await page.getByRole('button', { name: 'إشعارات المخزون' }).click()
  // Opening a receipt as staff opens a copy, and a deleted receipt is made again from the database.
  const rec = (await ok('receipts:list', {})).rows[0]
  rmSync(rec.file_path)
  await app.evaluate(({ shell }) => { shell.openPath = async (p) => { globalThis.__opened = p; return '' } })
  await ok('receipts:open', rec.id)
  const openedPath = await app.evaluate(() => globalThis.__opened)
  must(existsSync(rec.file_path), 'the deleted receipt was not made again')
  must(openedPath !== rec.file_path && openedPath.includes('clinic-manager-copies'), 'staff opened the real file: ' + openedPath)
  must(statSync(openedPath).size > 1000 && readFileSync(openedPath).subarray(0, 4).toString() === '%PDF', 'the copy is not a PDF')
  await page.getByRole('link', { name: 'الإيصالات' }).click()
  await page.waitForSelector('text=A-0001')
  must((await page.getByRole('button', { name: 'فتح مجلد الإيصالات' }).count()) === 0, 'staff see the receipts folder button')
  const product = async () => (await ok('products:list')).find((p) => p.name === 'Juvederm Voluma')
  const before = await product()
  const sealed = (await ok('products:batches', before.id)).find((b) => b.status === 'sealed')
  must(sealed && before.opened_boxes === 0, 'the test needs only sealed boxes left')
  // Hidden buttons are not enough: the app itself must refuse.
  for (const [c, p] of [
    ['products:receive', { productId: before.id, boxes: 1 }],
    ['products:openBox', sealed.id],
    ['products:create', { name: 'x', unit: 'ml', units_per_box: 1 }],
    ['products:update', { id: before.id, data: before }],
    ['products:adjust', { id: sealed.id, qty: 99, note: 'x' }],
    ['products:discard', { id: sealed.id, note: 'x' }],
    ['services:save', { name: 'x', price: 1 }],
    ['services:delete', 1],
    ['invoices:void', { id: 1, reason: 'x' }],
    ['receipts:openFolder'],
    ['receipts:show', 1],
    ['receipts:saveAs', 1],
    ['users:update', { id: 1, username: 'x123' }]
  ]) {
    const r = await api(c, p)
    must(!r.ok && r.error === 'forbidden', `staff could call ${c}: ${JSON.stringify(r)}`)
  }
  must(JSON.stringify(await product()) === JSON.stringify(before), 'stock changed after refused calls')
  // A staff sale subtracts exactly what was sold and opens the sealed box by itself.
  const patient = (await ok('patients:search', { q: '' })).rows[0]
  await ok('invoices:create', {
    patientId: patient.id,
    items: [{ kind: 'product', productId: before.id, description: before.name, qty: 0.5, unitPrice: before.sell_price }],
    discount: 0
  })
  const after = await product()
  must(after.stock === before.stock - 0.5, `staff sale: stock ${before.stock} -> ${after.stock}`)
  await page.waitForSelector('text=تم فتح علبة جديدة')
  await shot('23-staff-sale-popup')
  must(after.opened_boxes === 1 && after.sealed_boxes === before.sealed_boxes - 1, 'staff sale did not open the sealed box')

  const find = (d) =>
    readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? find(join(d, f)) : [join(d, f)]))
  const receiptsRoot = join(DATA, 'documents', 'Clinic Manager', 'Receipts')
  const pdfs = existsSync(receiptsRoot) ? find(receiptsRoot).filter((f) => f.endsWith('.pdf')) : []
  console.log('receipts:', pdfs)
  console.log('data files:', readdirSync(DATA))
  step('custom access: only the Patients page')
  await ok('auth:logout')
  await ok('auth:login', { username: 'doctor', password: 'secret123' })
  await ok('users:create', { username: 'lina', displayName: 'Lina', role: 'staff', access: ['patients'], password: 'secret789' })
  await ok('auth:logout')
  await ok('auth:login', { username: 'lina', password: 'secret789' })
  await page.evaluate(() => (location.hash = '#/'))
  await page.reload()
  await page.getByRole('link', { name: 'المرضى' }).waitFor()
  await page.waitForTimeout(1000)
  must(page.url().endsWith('#/patients'), 'did not start on the only page: ' + page.url())
  const links = await page.locator('nav a[href^="#"]').count()
  must(links === 1, 'sees ' + links + ' pages instead of 1')
  must((await page.getByText('عليهم مبالغ').count()) === 0, 'sees who owes money')
  await shot('23-custom-patients')
  for (const h of ['#/new', '#/invoices', '#/inventory', '#/settings', '#/reports']) {
    await page.evaluate((x) => (location.hash = x), h)
    await page.waitForTimeout(400)
    must(page.url().endsWith('#/patients'), h + ' opened')
  }
  const people = await ok('patients:search', { q: '', owingOnly: true })
  must(people.rows.length > 0 && people.rows.every((x) => x.balance.length === 0), 'balances reached a patients-only user')
  for (const [c, p] of [['reports:dashboard'], ['invoices:list', {}], ['invoices:get', 1], ['invoices:create', {}], ['receipts:list', {}], ['receipts:html', 1], ['products:list', {}], ['notices:list'], ['appointments:list', { from: 'a', to: 'b' }], ['users:list'], ['users:update', { id: 1, access: null }], ['settings:save', {}], ['audit:list', {}]]) {
    const r = await api(c, p)
    must(!r.ok && r.error === 'forbidden', c + ' was allowed for a patients-only user')
  }
  await page.locator('tbody tr').first().click()
  await page.waitForTimeout(800)
  must((await page.getByRole('tab').count()) === 3, 'the profile shows more than info, products and photos')
  await shot('24-custom-profile')

  console.log('SMOKE OK')
} catch (e) {
  console.log('SMOKE FAILED:', e.message)
  await shot('zz-failure').catch(() => {})
  process.exitCode = 1
} finally {
  await app.close()
}
