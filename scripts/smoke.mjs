// End-to-end smoke test: launches the built app with a throwaway data folder and walks the
// main flow in the Arabic UI, taking screenshots. Run `npm run build` first, then:
//   node scripts/smoke.mjs <empty-data-dir> <screenshot-dir>
import { _electron as electron } from 'playwright-core'
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const APP = resolve(import.meta.dirname, '..')
const DATA = resolve(process.argv[2] ?? join(APP, '.smoke-data'))
const SHOTS = resolve(process.argv[3] ?? join(APP, '.smoke-shots'))
mkdirSync(SHOTS, { recursive: true })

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
  await page.getByRole('button', { name: 'التالي' }).click()
  await page.getByLabel('اسم العيادة').fill('عيادة د. أشرف للتجميل')
  await page.getByLabel('اسمك').fill('د. أشرف')
  await page.getByLabel('اسم المستخدم').fill('doctor')
  await page.getByLabel('كلمة المرور', { exact: false }).first().fill('secret123')
  await page.getByLabel('تأكيد كلمة المرور').fill('secret123')
  await shot('02-setup-admin')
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

  step('open a box from the product drawer')
  await page.getByRole('row', { name: /Juvederm/ }).getByText('Juvederm Voluma').click()
  await page.getByRole('button', { name: 'فتح علبة' }).first().click()
  await page.getByRole('button', { name: 'تأكيد' }).click()
  await page.waitForTimeout(600)
  await shot('06-box-opened')
  await page.keyboard.press('Escape')

  step('add a service')
  await page.getByRole('tab', { name: 'قائمة الخدمات' }).click()
  await page.getByLabel('الخدمة / الإجراء').fill('حقن فيلر')
  await page.getByLabel('السعر الافتراضي').fill('1500')
  await page.getByRole('button', { name: 'خدمة جديدة' }).click()
  await page.waitForTimeout(400)

  step('new sale with new patient')
  await page.getByRole('link', { name: 'زيارة / بيع جديد' }).click()
  await page.getByRole('button', { name: 'مريض جديد' }).click()
  await page.getByLabel('الاسم بالكامل').fill('منى محمد')
  await page.getByLabel('الهاتف', { exact: true }).fill('01012345678')
  await page.getByLabel('الحساسية').fill('ليدوكايين')
  await page.getByRole('dialog').getByRole('button', { name: 'حفظ' }).click()
  await page.waitForTimeout(800)
  await page.getByText(/حقن فيلر ·/).click()
  await page.getByText(/^Juvederm Voluma/).click()
  await page.getByLabel('المنطقة المعالجة').fill('الخدود')
  const paid = page.getByLabel('المدفوع الآن')
  await paid.fill('5000')
  await shot('07-new-sale')
  await page.getByRole('button', { name: 'حفظ وإنشاء الإيصال' }).click()
  await page.waitForSelector('text=تم إنشاء إيصال PDF', { timeout: 30000 })
  await page.waitForSelector('iframe[title=receipt]')
  await page.waitForTimeout(800)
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

  step('English + dark mode')
  await page.getByText('EN', { exact: true }).click()
  await page.goto(page.url().replace(/#.*$/, '#/'))
  await page.waitForTimeout(800)
  await shot('11-dashboard-en')
  await page.evaluate(() => localStorage.setItem('cm.color-scheme', 'dark'))
  await page.reload()
  await page.waitForTimeout(1500)
  await shot('12-dashboard-dark')

  const find = (d) =>
    readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? find(join(d, f)) : [join(d, f)]))
  const receiptsRoot = join(DATA, 'documents', 'Clinic Manager', 'Receipts')
  const pdfs = existsSync(receiptsRoot) ? find(receiptsRoot).filter((f) => f.endsWith('.pdf')) : []
  console.log('receipts:', pdfs)
  console.log('data files:', readdirSync(DATA))
  console.log('SMOKE OK')
} catch (e) {
  console.log('SMOKE FAILED:', e.message)
  await shot('zz-failure').catch(() => {})
  process.exitCode = 1
} finally {
  await app.close()
}
