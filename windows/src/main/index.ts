import { app, BrowserWindow, clipboard, dialog, Menu, screen, shell } from 'electron'
import { findInvite } from './sync/join'
import * as dev from './dev'
import { devLog, devLogEntries, startDevLog } from './devlog'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { extname, join, resolve } from 'path'
import type { DevHealth, AppStatus, AuditFilter, CreateInvoiceInput, CreateInvoiceResult, Lang, PaymentMethod, SessionUser, Settings } from '@shared/types'
import { handle, setAllowedOrigin } from './ipc'
import { listNotices, markNoticesRead } from './services/notices'
import { AppError, assert, failed } from './errors'
import { reasonOf } from '@shared/exceptions'
import { clearSession, currentUser, getDb, getMasterKey, hasOpenDb, onSessionClosing } from './session'
import * as sync from './sync/service'
import { dbPath, keystorePath, photosDir } from './paths'
import { loadKeystore, saveKeystore } from './keystore'
import { openEncrypted } from './db'
import { listAudit } from './audit'
import { can, type Page } from '@shared/access'
import { cutDashboard, cutInvoice, cutNames, cutPatientRow, cutProfile } from './access'
import * as auth from './services/auth'
import * as hello from './services/hello'
import * as patients from './services/patients'
import * as inv from './services/inventory'
import * as invoices from './services/invoices'
import * as reports from './services/reports'
import * as misc from './services/misc'
import * as backup from './services/backup'
import { backupIfDue, backupStatus, runBackup } from './backup-jobs'
import { getPublicSettings, getSettings, saveSettings, SYSTEM_KEYS } from './services/settings'
import { fontsCssForPrint, generateReceipt, printHtml, renumberOldReceipts, clearReceiptCopies, ensureReceiptFile, receiptCopy } from './receipts/pdf'
import { pendingEmailCount, processEmailQueue, queueReceiptEmail, sendReceiptEmail } from './receipts/mailer'
import { receiptHtml, receiptSummary } from './receipts/template'
import { checkForUpdates, downloadUpdate, getUpdaterStatus, initUpdater, installUpdate } from './updater'
import { nowLocal } from './util'

const isDev = !app.isPackaged && !!process.env['ELECTRON_RENDERER_URL']
let mainWindow: BrowserWindow | null = null

// For automated tests / trying things out: keep all data in a separate folder.
if (process.env['CLINIC_DATA_DIR']) {
  app.setPath('userData', process.env['CLINIC_DATA_DIR'])
  app.setPath('documents', join(process.env['CLINIC_DATA_DIR'], 'documents'))
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  }
})

// ---------- window size: fits the screen, remembers where the user left it ----------

interface WinState {
  x?: number
  y?: number
  width: number
  height: number
  maximized: boolean
}
const winStateFile = (): string => join(app.getPath('userData'), 'window-state.json')

function loadWinState(): WinState {
  const area = screen.getPrimaryDisplay().workAreaSize
  const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))
  // Default: proportional to this PC's screen (about 72% x 82%), never huge on big monitors
  // and never off-screen on small laptops.
  const def: WinState = {
    width: clamp(Math.round(area.width * 0.72), Math.min(900, area.width), 1280),
    height: clamp(Math.round(area.height * 0.82), Math.min(600, area.height), 820),
    maximized: false
  }
  try {
    const s = JSON.parse(readFileSync(winStateFile(), 'utf8')) as WinState
    // A saved size that (almost) fills this screen, e.g. from a bigger monitor, falls back to the default.
    if (!s.maximized && (s.width > area.width * 0.95 || s.height > area.height * 0.95)) return def
    // Only reuse a saved position if it is still on a connected screen.
    const visible =
      s.x !== undefined &&
      s.y !== undefined &&
      screen.getAllDisplays().some((d) => {
        const b = d.workArea
        return s.x! >= b.x - 50 && s.y! >= b.y - 50 && s.x! < b.x + b.width - 100 && s.y! < b.y + b.height - 100
      })
    return {
      width: Math.max(800, Math.min(s.width, area.width)),
      height: Math.max(560, Math.min(s.height, area.height)),
      x: visible ? s.x : undefined,
      y: visible ? s.y : undefined,
      maximized: !!s.maximized
    }
  } catch {
    return def
  }
}

function saveWinState(win: BrowserWindow): void {
  try {
    const b = win.getNormalBounds()
    writeFileSync(winStateFile(), JSON.stringify({ ...b, maximized: win.isMaximized() }))
  } catch {
    /* ignore */
  }
}

function createWindow(): void {
  const st = loadWinState()
  mainWindow = new BrowserWindow({
    width: st.width,
    height: st.height,
    x: st.x,
    y: st.y,
    center: st.x === undefined,
    minWidth: Math.min(800, screen.getPrimaryDisplay().workAreaSize.width),
    minHeight: Math.min(560, screen.getPrimaryDisplay().workAreaSize.height),
    show: false,
    title: 'Clinic Manager',
    autoHideMenuBar: true,
    backgroundColor: '#f8f9fa',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  })
  mainWindow.once('ready-to-show', () => {
    if (st.maximized) mainWindow?.maximize()
    mainWindow?.show()
  })
  mainWindow.on('close', () => mainWindow && saveWinState(mainWindow))
  // No pop-ups or navigation away from the app.
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!isAllowedUrl(url)) e.preventDefault()
  })
  // Errors on the screens (a page that broke, an error nobody caught) go to the developer log too.
  mainWindow.webContents.on('console-message', (e) => {
    const m = e as unknown as { level?: string; message?: string }
    if (m.level === 'error') devLog('error', 'Screen:', m.message ?? '')
  })
  mainWindow.on('closed', () => (mainWindow = null))

  if (isDev) mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL']!)
  else mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
}

function isAllowedUrl(url: string): boolean {
  if (isDev) return url.startsWith(process.env['ELECTRON_RENDERER_URL']!)
  return url.startsWith('file://')
}

// ---------- helpers ----------

function parentWin(): BrowserWindow | undefined {
  return mainWindow ?? undefined
}

function withoutCosts<T extends { cost_price?: number; cost?: number }>(rows: T[]): T[] {
  if (currentUser()?.role === 'admin') return rows
  return rows.map((r) => ({ ...r, cost_price: 0, cost: 0 }))
}

function whatsappNumber(raw: string): string {
  let d = (raw ?? '').replace(/\D/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  else if (d.startsWith('0')) d = (getSettings(getDb()).countryCode || '20') + d.slice(1)
  return d
}

async function openWhatsapp(phone: string, text: string): Promise<void> {
  const n = whatsappNumber(phone)
  assert(n.length >= 8, 'invalid_phone')
  try {
    await shell.openExternal(`whatsapp://send?phone=${n}&text=${encodeURIComponent(text)}`)
  } catch {
    await shell.openExternal(`https://wa.me/${n}?text=${encodeURIComponent(text)}`)
  }
}

function backupDir(): string {
  return getSettings(getDb()).backupDir
}

async function receiptAfterSave(
  invoiceId: number,
  lang: Lang,
  paymentId: number | null | undefined,
  emailDoctor: boolean
): Promise<{ receipt: CreateInvoiceResult['receipt']; receiptError?: string }> {
  const db = getDb()
  try {
    const receipt = await generateReceipt(db, currentUser()!, invoiceId, lang, paymentId)
    if (emailDoctor && getSettings(db).email.enabled) {
      queueReceiptEmail(db, receipt.id)
      void processEmailQueue(db)
    }
    return { receipt }
  } catch (e) {
    console.error('receipt failed', e)
    return { receipt: null, receiptError: e instanceof AppError ? e.code : reasonOf(e) }
  }
}

function receiptRow(id: number): { file_path: string; invoice_id: number; lang: Lang; payment_id: number | null } {
  const r = getDb().prepare('SELECT * FROM receipts WHERE id = ?').get(id) as
    | { file_path: string; invoice_id: number; lang: Lang; payment_id: number | null }
    | undefined
  assert(r, 'receipt_not_found')
  // Only the sale page: the receipts of their own sales.
  const u = currentUser()
  if (u && !can(u, 'receipts') && !can(u, 'invoices')) {
    const inv = getDb().prepare('SELECT created_by FROM invoices WHERE id = ?').get(r.invoice_id) as { created_by: number | null }
    if (inv.created_by !== u.id) throw new AppError('forbidden')
  }
  return r
}

// ---------- IPC ----------

function registerIpc(): void {
  onSessionClosing(sync.stopSync)
  clearReceiptCopies()
  app.on('will-quit', clearReceiptCopies)
  // App / session
  handle('app:status', 'public', (): AppStatus => ({ isSetup: auth.isSetup(), user: currentUser(), version: app.getVersion() }))

  handle<auth.SetupInput>('auth:setup', 'public', async (p) => {
    const r = await auth.setup(p)
    void backupIfDue()
    sync.startSync()
    return r
  })
  const afterLogin = (): void => {
    void backupIfDue()
    void processEmailQueue(getDb())
    const db = getDb()
    void renumberOldReceipts(db, () => hasOpenDb() && getDb() === db)
    sync.startSync()
  }
  handle<{ username: string; password: string }>('auth:login', 'public', async (p) => {
    const u = await auth.login(p.username, p.password)
    afterLogin()
    return u
  })
  // Fingerprint, face or PIN of this device (services/hello.ts)
  handle('auth:helloStatus', 'public', () => hello.helloStatus())
  handle<{ username: string; reason?: string }>('auth:helloLogin', 'public', async (p) => {
    const u = await hello.helloLogin(p.username, p.reason)
    afterLogin()
    return u
  })
  handle<{ password: string; reason?: string }>('auth:helloEnable', 'user', (p) => hello.enableHello(p.password, p.reason))
  handle('auth:helloDisable', 'user', () => hello.disableHello())
  handle('auth:logout', 'public', () => auth.logout())
  handle('auth:developerRequest', 'public', () => auth.developerRequestCode())
  handle<{ code: string; username: string; password: string }>('auth:recover', 'public', async (p) => {
    const u = await auth.recover(p.code, p.username, p.password)
    await hello.forgetHello(u.id)
    sync.startSync()
    return u
  })
  handle<{ oldPassword: string; newPassword: string }>('auth:changePassword', 'user', async (p, u) => {
    await auth.changeOwnPassword(p.oldPassword, p.newPassword)
    await hello.forgetHello(u!.id)
  })
  handle<{ password: string }>('auth:regenerateRecovery', 'admin', (p) => {
    assert(!sync.limited(), 'sync_limited')
    return auth.regenerateRecoveryCode(p.password)
  })
  handle<{ code: string; clinic: string; title: string; note: string }>('auth:printRecovery', 'user', (p) =>
    printHtml(`<!doctype html><html><head><meta charset="utf-8"><style>${fontsCssForPrint()}
      body{font-family:Cairo,sans-serif;text-align:center;padding:40px}
      .code{font-family:Consolas,monospace;font-size:26px;letter-spacing:2px;border:2px dashed #333;padding:18px;margin:24px auto;display:inline-block}
      </style></head><body><h2>${p.clinic.replace(/</g, '')}</h2><h3>${p.title.replace(/</g, '')}</h3>
      <div class="code">${p.code.replace(/[^A-Z0-9-]/g, '')}</div><p>${p.note.replace(/</g, '')}</p>
      <p>${new Date().toLocaleString()}</p></body></html>`)
  )

  // Users (admin)
  handle('users:list', 'admin', () => auth.listUsers())
  // Names only, for the "Done by" picker on the sale screen (any logged-in user).
  handle('users:names', 'user', () => auth.listUsers().filter((x) => x.active).map((x) => x.display_name))
  // The areas treated most often, for the quick picks of "Area treated" on the sale screen.
  handle('invoices:areas', 'user', () =>
    (getDb()
      .prepare(
        `SELECT TRIM(area_treated) AS a FROM invoices WHERE TRIM(COALESCE(area_treated, '')) <> ''
         GROUP BY TRIM(area_treated) ORDER BY count(*) DESC, max(date) DESC LIMIT 5`
      )
      .all() as { a: string }[]).map((r) => r.a)
  )
  handle<auth.UserInput>('users:create', 'admin', (p) => auth.createUser(p))
  handle<{ id: number; username?: string; displayName?: string; role?: 'admin' | 'staff'; access?: Page[] | null; active?: boolean; dev?: boolean; stock?: number }>('users:update', 'admin', (p) =>
    auth.updateUser(p.id, p)
  )
  handle<{ id: number; password: string }>('users:resetPassword', 'admin', async (p) => {
    await auth.resetUserPassword(p.id, p.password)
    await hello.forgetHello(p.id)
    sync.cancelInvites(p.id)
  })

  // Settings
  handle('settings:get', 'user', () => getPublicSettings(getDb()))
  handle<Partial<Settings>>('settings:save', 'admin', (p) => {
    for (const k of SYSTEM_KEYS) delete p[k]
    if (p.backupCopyDir) assert(resolve(p.backupCopyDir) !== resolve(p.backupDir ?? backupDir()), 'same_folder')
    // A new second folder has no copy in it yet.
    const moved = p.backupCopyDir !== undefined && p.backupCopyDir !== getSettings(getDb()).backupCopyDir
    saveSettings(getDb(), { ...p, ...(moved && { lastBackupCopy: null, backupCopyError: null }) })
    return getPublicSettings(getDb())
  })
  handle<{ title?: string }>('settings:chooseDir', 'admin', async (p) => {
    const r = await dialog.showOpenDialog(parentWin()!, { title: p?.title, properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : r.filePaths[0]
  })
  handle('settings:chooseLogo', 'admin', async () => {
    const r = await dialog.showOpenDialog(parentWin()!, { filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'svg'] }], properties: ['openFile'] })
    if (r.canceled) return null
    const f = r.filePaths[0]
    assert(statSync(f).size <= 1024 * 1024, 'image_too_large')
    const ext = extname(f).toLowerCase().slice(1)
    const mime = ext === 'svg' ? 'image/svg+xml' : ext === 'jpg' ? 'image/jpeg' : `image/${ext}`
    return `data:${mime};base64,${readFileSync(f).toString('base64')}`
  })

  // Patients
  handle<{ q: string; limit?: number; offset?: number; owingOnly?: boolean }>('patients:search', 'user', (p, u) => {
    const money = can(u, 'invoices')
    const r = patients.searchPatients(getDb(), p.q, { ...p, owingOnly: !!p.owingOnly && money })
    return { ...r, rows: r.rows.map((x) => cutPatientRow(u, x)), totalOwed: money ? r.totalOwed : [] }
  })
  handle('patients:nextFileNo', 'user', () => patients.nextFileNo(getDb()))
  handle<number>('patients:profile', 'user', (id, u) => cutProfile(u, patients.getPatientProfile(getDb(), id)))
  handle<number>('patients:get', 'user', (id, u) => cutPatientRow(u, patients.getPatient(getDb(), id)))
  handle<Parameters<typeof patients.createPatient>[2]>('patients:create', 'user', (p, u) => patients.createPatient(getDb(), u, p))
  handle<{ id: number; data: Parameters<typeof patients.updatePatient>[3] }>('patients:update', 'user', (p, u) =>
    patients.updatePatient(getDb(), u, p.id, p.data)
  )
  handle<number>('patients:delete', 'admin', (id, u) => patients.deletePatient(getDb(), u, id))

  // Products & stock
  // Staff only view the inventory. Their only way to change stock is a sale (invoices:create).
  handle<{ includeInactive?: boolean; branchId?: number | null }>('products:list', 'user', (p) => withoutCosts(inv.listProducts(getDb(), p ?? {})))
  handle<Parameters<typeof inv.createProduct>[2]>('products:create', 'admin', (p, u) => inv.createProduct(getDb(), u, p))
  handle<{ id: number; data: Parameters<typeof inv.updateProduct>[3] }>('products:update', 'admin', (p, u) =>
    inv.updateProduct(getDb(), u, p.id, p.data)
  )
  handle<string>('products:byBarcode', 'user', (code) => {
    const p = inv.findByBarcode(getDb(), code)
    return p ? withoutCosts([p])[0] : p
  })
  handle<number>('products:batches', 'user', (id) => withoutCosts(inv.listBatches(getDb(), id)))
  handle<number>('products:movements', 'user', (id, u) => cutNames(u, inv.listMovements(getDb(), id)))
  handle<Parameters<typeof inv.receiveStock>[2]>('products:receive', 'stock', (p, u) =>
    // Staff never see costs: theirs is the product's own.
    inv.receiveStock(getDb(), u, u.role === 'admin' ? p : { ...p, costPerBox: undefined })
  )
  handle<{ ids: number[]; to: number }>('products:moveBoxes', 'stock', (p, u) => inv.moveBoxes(getDb(), u, p))
  handle<number>('products:openBox', 'stock', (id, u) => inv.openBox(getDb(), u, id))
  handle<{ id: number; note: string }>('products:discard', 'stock', (p, u) => inv.discardBatch(getDb(), u, p.id, p.note))
  handle<{ id: number; qty: number; note: string }>('products:adjust', 'stock', (p, u) => inv.adjustBatch(getDb(), u, p.id, p.qty, p.note))

  // Stock notifications
  handle('notices:list', 'user', (_p, u) => {
    const r = listNotices(getDb(), u)
    return { ...r, rows: cutNames(u, r.rows) }
  })
  handle<string>('notices:markRead', 'user', (key, u) => markNoticesRead(getDb(), u, key))

  // Services catalog
  handle('branches:list', 'user', () => inv.listBranches(getDb()))
  handle<{ id?: number; name: string }>('branches:save', 'admin', (p, u) => inv.saveBranch(getDb(), u, p))
  handle<{ branchId: number; productIds: number[] }>('branches:addProducts', 'admin', (p, u) => inv.addToBranch(getDb(), u, p))
  handle<number>('branches:delete', 'admin', (id, u) => inv.deleteBranch(getDb(), u, id))
  handle<{ includeInactive?: boolean }>('services:list', 'user', (p) => inv.listServices(getDb(), !!p?.includeInactive))
  handle<Parameters<typeof inv.saveService>[2]>('services:save', 'admin', (p, u) => inv.saveService(getDb(), u, p))
  handle<number>('services:delete', 'admin', (id, u) => inv.deleteService(getDb(), u, id))

  // Invoices (visits / purchases) + receipts
  handle<CreateInvoiceInput>('invoices:create', 'user', async (p, u): Promise<CreateInvoiceResult> => {
    const r = invoices.createInvoice(getDb(), u, p)
    const rec = await receiptAfterSave(r.invoiceId, p.receiptLang, r.paymentId, p.emailDoctor)
    return { invoiceId: r.invoiceId, number: r.number, ...rec }
  })
  handle<number>('invoices:get', 'user', (id, u) => cutInvoice(u, invoices.getInvoiceDetail(getDb(), id)))
  handle<Parameters<typeof invoices.listInvoices>[1]>('invoices:list', 'user', (p) => invoices.listInvoices(getDb(), p ?? {}))
  handle<{ invoiceId: number; amount: number; method: PaymentMethod; note?: string; lang: Lang; emailDoctor: boolean }>(
    'invoices:addPayment',
    'user',
    async (p, u) => {
      const paymentId = invoices.addPayment(getDb(), u, p.invoiceId, p.amount, p.method, p.note)
      return { paymentId, ...(await receiptAfterSave(p.invoiceId, p.lang, paymentId, p.emailDoctor)) }
    }
  )
  handle<{ id: number; reason: string }>('invoices:void', 'admin', (p, u) => invoices.voidInvoice(getDb(), u, p.id, p.reason))

  handle<{ invoiceId: number; lang: Lang; paymentId?: number | null }>('receipts:generate', 'user', (p, u) =>
    generateReceipt(getDb(), u, p.invoiceId, p.lang, p.paymentId)
  )
  // Staff never reach the real PDFs (they could delete them): they get a temporary copy.
  const receiptFileFor = (id: number, u: SessionUser): Promise<string> => (u.role === 'admin' ? ensureReceiptFile(getDb(), id) : receiptCopy(getDb(), id))
  handle<number>('receipts:open', 'user', async (id, u) => {
    receiptRow(id) // may they see this one?
    const err = await shell.openPath(await receiptFileFor(id, u))
    if (err) throw failed('open_failed', err)
  })
  handle<number>('receipts:show', 'admin', async (id) => shell.showItemInFolder(await ensureReceiptFile(getDb(), id)))
  // Admin only: the Windows save window can also delete files.
  handle<number>('receipts:saveAs', 'admin', async (id) => {
    const file = await ensureReceiptFile(getDb(), id)
    const res = await dialog.showSaveDialog(parentWin()!, { defaultPath: file.split(/[\\/]/).pop(), filters: [{ name: 'PDF', extensions: ['pdf'] }] })
    if (res.canceled || !res.filePath) return false
    if (res.filePath !== file) copyFileSync(file, res.filePath)
    return true
  })
  // In-app preview: the same HTML the PDF is printed from.
  handle<number>('receipts:html', 'user', (id, u) => {
    const db = getDb()
    const r = receiptRow(id)
    const detail = invoices.getInvoiceDetail(db, r.invoice_id)
    const payment = detail.payments.find((x) => x.id === r.payment_id) ?? null
    return receiptHtml({
      detail,
      settings: getSettings(db),
      lang: r.lang,
      payment,
      issuedBy: detail.invoice.performed_by ?? detail.invoice.created_by_name ?? u.displayName,
      fontsCss: fontsCssForPrint()
    })
  })
  handle<number>('receipts:email', 'user', (id) => {
    receiptRow(id)
    return sendReceiptEmail(getDb(), id)
  })
  // Print a receipt: Windows print dialog, or straight to the chosen printer when "print without asking" is on.
  handle<number>('receipts:print', 'user', async (id, u) => {
    const db = getDb()
    const r = receiptRow(id)
    const s = getSettings(db)
    const detail = invoices.getInvoiceDetail(db, r.invoice_id)
    const payment = detail.payments.find((x) => x.id === r.payment_id) ?? null
    const html = receiptHtml({
      detail,
      settings: s,
      lang: r.lang,
      payment,
      issuedBy: detail.invoice.performed_by ?? detail.invoice.created_by_name ?? u.displayName,
      fontsCss: fontsCssForPrint()
    })
    try {
      await printHtml(html, { silent: s.printSilent, deviceName: s.printer, pageSize: s.receiptPaper })
    } catch (e) {
      throw failed('print_failed', e)
    }
  })
  handle('printers:list', 'admin', async () => {
    const list = await mainWindow!.webContents.getPrintersAsync()
    return list.map((p) => ({ name: p.name, displayName: p.displayName || p.name, isDefault: !!(p as { isDefault?: boolean }).isDefault }))
  })
  handle<Parameters<typeof invoices.listReceipts>[1]>('receipts:list', 'user', (p) => invoices.listReceipts(getDb(), p ?? {}))
  handle('receipts:openFolder', 'admin', async () => {
    const dir = getSettings(getDb()).receiptsDir
    mkdirSync(dir, { recursive: true })
    const err = await shell.openPath(dir)
    if (err) throw failed('open_failed', err)
  })
  handle<number>('receipts:whatsapp', 'user', async (id, u) => {
    const db = getDb()
    const r = receiptRow(id)
    const s = getSettings(db)
    assert(s.doctorWhatsapp, 'doctor_whatsapp_missing')
    const detail = invoices.getInvoiceDetail(db, r.invoice_id)
    const payment = detail.payments.find((x) => x.id === r.payment_id) ?? null
    await openWhatsapp(s.doctorWhatsapp, receiptSummary({ detail, settings: s, lang: r.lang, payment, issuedBy: '' }))
    shell.showItemInFolder(await receiptFileFor(id, u))
  })
  handle<{ phone: string; text: string }>('app:whatsapp', 'user', (p) => openWhatsapp(p.phone, p.text))
  handle('email:pending', 'user', () => pendingEmailCount(getDb()))
  handle('email:test', 'admin', async () => {
    const { testEmail } = await import('./receipts/mailer')
    return testEmail(getDb())
  })

  // Appointments
  handle<{ from: string; to: string }>('appointments:list', 'user', (p) => misc.listAppointments(getDb(), p.from, p.to))
  handle<Parameters<typeof misc.saveAppointment>[2]>('appointments:save', 'user', (p, u) => misc.saveAppointment(getDb(), u, p))
  handle<number>('appointments:delete', 'user', (id, u) => misc.deleteAppointment(getDb(), u, id))

  // Photos
  handle<{ patientId: number; kind: 'before' | 'after' | 'other'; caption?: string; takenAt?: string }>(
    'photos:add',
    'user',
    async (p, u) => {
      const r = await dialog.showOpenDialog(parentWin()!, {
        filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
        properties: ['openFile', 'multiSelections']
      })
      if (r.canceled) return []
      return misc.addPhotos(getDb(), u, getMasterKey(), photosDir(), p.patientId, r.filePaths, p.kind, p.caption ?? null, p.takenAt ?? null)
    }
  )
  handle<number>('photos:get', 'user', (id) => misc.getPhotoDataUrl(getDb(), getMasterKey(), photosDir(), id))
  handle<number>('photos:delete', 'admin', (id, u) => misc.deletePhoto(getDb(), u, photosDir(), id))

  // Reports
  handle<{ currency?: string } | undefined>('reports:dashboard', 'user', (p, u) => {
    const d = reports.dashboard(getDb(), u.role === 'admin' ? p?.currency : null)
    if (u.role !== 'admin') {
      d.todayRevenue = []
      d.monthRevenue = []
      d.outstanding = []
      d.monthly = []
      d.daily = []
      d.lastMonthSamePeriod = 0
    }
    return cutDashboard(u, d)
  })
  handle<{ from: string; to: string; currency?: string }>('reports:get', 'admin', (p) => reports.report(getDb(), p.from, p.to, p.currency))
  handle<AuditFilter | undefined>('audit:list', 'admin', (p) => listAudit(getDb(), p ?? {}))

  // CSV export (admin, password re-check)
  handle<{ kind: 'patients' | 'inventory' | 'invoices'; password: string }>('export:csv', 'admin', async (p, u) => {
    await auth.verifyPassword(p.password)
    const res = await dialog.showSaveDialog(parentWin()!, {
      defaultPath: `${p.kind}-${new Date().toISOString().slice(0, 10)}.csv`,
      filters: [{ name: 'CSV (Excel)', extensions: ['csv'] }]
    })
    if (res.canceled || !res.filePath) return null
    const n = misc.exportCsv(getDb(), p.kind, res.filePath)
    backup.auditBackup(getDb(), u, 'csv_exported', { kind: p.kind, rows: n })
    return n
  })

  // Backup: export / import with a separate password
  handle<{ password: string; exportPassword: string }>('backup:export', 'admin', async (p, u) => {
    await auth.verifyPassword(p.password)
    const db = getDb()
    const s = getSettings(db)
    const res = await dialog.showSaveDialog(parentWin()!, {
      defaultPath: `clinic-backup-${new Date().toISOString().slice(0, 10)}.clinicbak`,
      filters: [{ name: 'Clinic backup', extensions: ['clinicbak'] }]
    })
    if (res.canceled || !res.filePath) return null
    const header = await backup.exportBackup(db, getMasterKey(), res.filePath, p.exportPassword, {
      appVersion: app.getVersion(),
      clinicName: s.clinicName
    }, photosDir())
    backup.auditBackup(db, u, 'backup_exported', { file: res.filePath, counts: header.counts })
    return { file: res.filePath, header, missingPhotos: header.missingPhotos }
  })
  // On the first screen (new PC) the daily backups (.db) can be chosen too.
  handle('backup:pickFile', 'public', async () => {
    const fresh = !auth.isSetup()
    const r = await dialog.showOpenDialog(parentWin()!, { filters: [{ name: 'Clinic backup', extensions: fresh ? ['clinicbak', 'db'] : ['clinicbak'] }], properties: ['openFile'] })
    if (r.canceled) return null
    if (fresh && r.filePaths[0].endsWith('.db')) {
      assert(backup.isAutoBackup(r.filePaths[0]), 'backup_no_keys')
      return { file: r.filePaths[0], daily: true, date: statSync(r.filePaths[0]).mtime.toISOString() }
    }
    return { file: r.filePaths[0], header: backup.readBackupHeader(r.filePaths[0]) }
  })
  handle<{ file: string; password: string; exportPassword: string }>('backup:import', 'admin', async (p, u) => {
    await auth.verifyPassword(p.password)
    const db = getDb()
    const mk = Buffer.from(getMasterKey())
    const tmp = await backup.decryptBackupTo(p.file, p.exportPassword, mk, photosDir()) // fails here if the export password is wrong
    const files = backup.photoFiles(db)
    const safety = backup.snapshot(db, mk, backupDir(), 'preimport', keystorePath())
    await backup.copyPhotos(files, photosDir(), backupDir())
    backup.auditBackup(db, u, 'backup_import_started', { file: p.file, safety })
    const shared = sync.beforeRestore()
    clearSession()
    backup.clearSidecars(dbPath())
    copyFileSync(tmp, dbPath())
    rmSync(tmp, { force: true })
    const fresh = openEncrypted(dbPath(), mk)
    const ks = loadKeystore()!
    backup.reconcileUsers(fresh, ks, { username: u.username, displayName: u.displayName })
    backup.auditBackup(fresh, u, 'backup_imported', { file: p.file })
    backup.fixFolders(fresh)
    fresh.close()
    saveKeystore(ks)
    sync.afterRestore(dbPath(), mk, shared)
    mk.fill(0)
    return { safety }
  })
  handle<{ file: string; exportPassword: string; username: string; password: string }>('backup:restoreFresh', 'public', async (p) => {
    assert(!auth.isSetup(), 'already_setup')
    const r = await backup.restoreOnFreshInstall({ ...p, dbFile: dbPath(), photosFolder: photosDir() })
    r.mk.fill(0)
    return { recoveryCode: r.recoveryCode }
  })
  handle<{ file: string; username: string; password: string }>('backup:restoreDailyFresh', 'public', async (p) => {
    assert(!auth.isSetup(), 'already_setup')
    return backup.restoreAutoOnFreshInstall({ ...p, dbFile: dbPath(), keystoreFile: keystorePath(), photosFolder: photosDir() })
  })
  handle('backup:status', 'admin', () => backupStatus())
  handle('backup:listAuto', 'admin', () => backup.listAutoBackups(backupDir()))
  handle('backup:runNow', 'admin', async () => {
    try {
      await runBackup('daily')
    } catch (e) {
      throw failed('backup_failed', e)
    }
    return backupStatus()
  })
  handle<{ path: string; password: string }>('backup:restoreAuto', 'admin', async (p, u) => {
    await auth.verifyPassword(p.password)
    const list = backup.listAutoBackups(backupDir())
    const b = list.find((x) => x.path === p.path)
    assert(b, 'file_not_found')
    const db = getDb()
    const dir = backupDir()
    const mk = Buffer.from(getMasterKey())
    const files = backup.photoFiles(db)
    backup.snapshot(db, mk, dir, 'prerestore', keystorePath())
    await backup.copyPhotos(files, photosDir(), dir)
    // Photos deleted since then come back with the backup.
    try {
      const old = openEncrypted(b.path, mk)
      const wanted = backup.photoFiles(old)
      old.close()
      await backup.restorePhotos(wanted, dir, photosDir())
    } catch (e) {
      console.error('photos of the backup', e)
    }
    backup.auditBackup(getDb(), u, 'auto_backup_restored', { file: b.name })
    const shared = sync.beforeRestore()
    clearSession()
    backup.clearSidecars(dbPath())
    copyFileSync(b.path, dbPath())
    copyFileSync(b.path.replace(/\.db$/, '.keystore.json'), keystorePath())
    sync.afterRestore(dbPath(), mk, shared)
    mk.fill(0)
    setTimeout(() => {
      app.relaunch()
      app.exit(0)
    }, 300)
  })

  // Developer screens: the app's health only (src/main/dev.ts).
  handle('dev:health', 'dev', async (): Promise<DevHealth> => {
    const db = getDb()
    const list = backup.listAutoBackups(backupDir())
    const st = sync.syncStatus()
    return {
      ...dev.health(db, STARTED),
      sync: st,
      laptops: st.on ? await sync.devices().catch(() => null) : null,
      backup: backupStatus(),
      backups: { count: list.length, bytes: list.reduce((n, b) => n + b.size, 0), newest: list[0]?.createdAt ?? null },
      updater: getUpdaterStatus(),
      emailWaiting: pendingEmailCount(db)
    }
  })
  handle<AuditFilter>('dev:logins', 'dev', (f) => dev.logins(getDb(), f ?? {}))
  handle('dev:errors', 'dev', () => devLogEntries())

  // Several laptops (docs/SYNC_PLAN.md)
  handle('sync:status', 'user', () => sync.syncStatus())
  handle('sync:now', 'user', () => sync.nudge())
  handle<{ code?: string; name: string; password: string }>('sync:enable', 'admin', async (p, u) => {
    await auth.verifyPassword(p.password)
    await sync.enable(p)
    backup.auditBackup(getDb(), u, 'sync_enabled', { name: p.name })
  })
  handle('sync:devices', 'admin', () => sync.devices())
  handle('sync:newer', 'user', () => sync.newer())
  handle<{ user: number; shared: boolean; password: string }>('sync:invite', 'admin', async (p, u) => {
    await auth.verifyPassword(p.password)
    const r = await sync.invite(Number(p.user), !!p.shared)
    backup.auditBackup(getDb(), u, 'sync_invited', { name: (getDb().prepare('SELECT username FROM users WHERE id = ?').get(p.user) as { username: string }).username })
    return r
  })
  handle<{ id: string; users: number[] | null; password: string }>('sync:users', 'admin', async (p, u) => {
    await auth.verifyPassword(p.password)
    await sync.setUsers(p.id, p.users)
    backup.auditBackup(getDb(), u, 'sync_users_changed', {})
  })
  handle<{ id: string; name: string }>('sync:rename', 'admin', (p) => sync.rename(p.id, p.name))
  handle<{ id: string; password: string }>('sync:block', 'admin', async (p, u) => {
    await auth.verifyPassword(p.password)
    await sync.block(p.id)
    backup.auditBackup(getDb(), u, 'sync_laptop_blocked', {})
    sync.kick(0)
  })
  handle<{ password: string }>('sync:leave', 'admin', async (p, u) => {
    await auth.verifyPassword(p.password)
    sync.leave()
    backup.auditBackup(getDb(), u, 'sync_left', {})
    sync.startSync()
  })
  // A new PC: an invitation copied from the message opens the joining step at once. Only before setup, and only the invitation.
  handle('sync:clipInvite', 'public', () => (auth.isSetup() ? null : findInvite(clipboard.readText().slice(0, 20000))))
  handle<{ invite: string; password: string }>('sync:join', 'public', async (p) => {
    assert(!auth.isSetup(), 'already_setup')
    const r = await sync.joinHere({ invite: String(p.invite ?? ''), password: String(p.password ?? '') })
    // The clinic opens at once. If that fails, the login screen is there.
    await auth.login(r.username, p.password)
    sync.startSync()
    return { clinicName: r.clinicName }
  })

  // Updates
  handle('updater:status', 'public', () => getUpdaterStatus())
  // Updates are available on the first screen too (before setup/login); they never touch patient data.
  handle('updater:check', 'public', () => checkForUpdates())
  handle('updater:download', 'public', () => downloadUpdate())
  handle('updater:install', 'public', () => installUpdate())
  // Fixed link only (the renderer cannot open arbitrary URLs).
  handle('app:openAuthor', 'public', () => shell.openExternal('https://github.com/mohamedfashraf'))
  handle('app:openReleases', 'public', () => shell.openExternal('https://github.com/mohamedfashraf/clinic-system/releases'))
}

const STARTED = Date.now()
startDevLog()

app.whenReady().then(() => {
  if (!isDev) Menu.setApplicationMenu(null)
  setAllowedOrigin(isAllowedUrl)
  registerIpc()
  createWindow()
  initUpdater(() => runBackup('preupdate'))

  // Background jobs: retry queued emails and take the daily backup.
  setInterval(() => {
    if (hasOpenDb()) void processEmailQueue(getDb())
  }, 5 * 60 * 1000)
  setInterval(() => void backupIfDue(), 60 * 60 * 1000)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => clearSession())
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
