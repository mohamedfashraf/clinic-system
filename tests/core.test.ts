import { describe, expect, it, vi, beforeEach } from 'vitest'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'fs'
import nodeCrypto from 'crypto'
import * as auth from '../src/main/services/auth'
import { setDevPublicKey } from '../src/main/devkey'
import { basename, join } from 'path'

const { dir } = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require('fs') as typeof import('fs')
  const os = require('os') as typeof import('os')
  const path = require('path') as typeof import('path')
  return { dir: fs.mkdtempSync(path.join(os.tmpdir(), 'cm-test-')) }
})
vi.mock('electron', () => ({
  app: { getPath: () => dir, getAppPath: () => process.cwd(), getVersion: () => '0.0.0-test' }
}))

import { generateRecoveryCode, normalizeRecoveryCode, randomKey, unwrapKey, wrapKey, encryptBuffer, decryptBuffer } from '../src/main/crypto'
import { migrate, openEncrypted, type DB } from '../src/main/db'
import { createPatient, getPatientProfile, searchPatients } from '../src/main/services/patients'
import { listNotices, markNoticesRead } from '../src/main/services/notices'
import { createProduct, discardBatch, getProduct, listBatches, listProducts, openBox, receiveStock, updateProduct } from '../src/main/services/inventory'
import { addPayment, createInvoice, getInvoiceDetail, listInvoices, listReceipts, voidInvoice } from '../src/main/services/invoices'
import { loadKeystore, saveKeystore } from '../src/main/keystore'
import { copyPhotos, decryptBackupTo, exportBackup, mirror, photoFiles, pruneBackups, reconcileUsers, readBackupHeader, restoreAutoOnFreshInstall, snapshot } from '../src/main/services/backup'
import { receiptHtml } from '../src/main/receipts/template'
import { listAudit } from '../src/main/audit'
import { addPhotos, deletePhoto, exportCsv, getPhotoDataUrl } from '../src/main/services/misc'
import { dashboard, profit, report } from '../src/main/services/reports'
import { patientBalance } from '../src/main/services/patients'
import { defaultSettings } from '../src/main/services/settings'
import { canCall, CHANNEL_PAGES, type Page } from '../src/shared/access'
import { accessToStore, cutDashboard, cutPatientRow, cutProfile, parseAccess } from '../src/main/access'
import type { SessionUser } from '../src/shared/types'

const user: SessionUser = { id: 1, username: 'doc', displayName: 'Dr. Test', role: 'admin', access: null }
let n = 0
function freshDb(): { db: DB; key: Buffer; file: string } {
  const key = randomKey()
  const file = join(dir, `t${n++}.db`)
  const db = openEncrypted(file, key)
  migrate(db)
  db.prepare("INSERT INTO users(id, username, display_name, role, created_at) VALUES (1,'doc','Dr. Test','admin','now')").run()
  return { db, key, file }
}

describe('crypto', () => {
  it('wraps and unwraps the master key; wrong secret fails', async () => {
    const mk = randomKey()
    const w = await wrapKey(mk, 'correct horse')
    expect((await unwrapKey(w, 'correct horse'))!.equals(mk)).toBe(true)
    expect(await unwrapKey(w, 'wrong')).toBeNull()
  })

  it('recovery code normalizes from sloppy input', async () => {
    const code = generateRecoveryCode()
    expect(code).toMatch(/^([A-Z2-9]{4}-){5}[A-Z2-9]{4}$/)
    const mk = randomKey()
    const w = await wrapKey(mk, code)
    const typed = code.toLowerCase().replace(/-/g, ' ')
    expect((await unwrapKey(w, normalizeRecoveryCode(typed)))!.equals(mk)).toBe(true)
  })

  it('encrypts photo buffers', () => {
    const k = randomKey()
    const b = Buffer.from('image-bytes')
    expect(decryptBuffer(k, encryptBuffer(k, b)).toString()).toBe('image-bytes')
  })

  it('database file is unreadable without the key', () => {
    const { db, file } = freshDb()
    db.close()
    expect(() => openEncrypted(file, randomKey())).toThrow()
    expect(readFileSync(file).subarray(0, 15).toString()).not.toBe('SQLite format 3')
  })
})

describe('inventory & invoices', () => {
  let db: DB
  let patientId: number
  let productId: number
  beforeEach(() => {
    db = freshDb().db
    patientId = createPatient(db, user, { full_name: 'سارة أحمد', phone: '01000000000' } as never)
    productId = createProduct(db, user, { name: 'Botox', unit: 'unit', units_per_box: 100, sell_price: 10 } as never)
  })

  it('uses opened box first, then auto-opens the nearest expiry', () => {
    receiveStock(db, user, { productId, boxes: 1, lotNumber: 'LATE', expiryDate: '2099-12-31' })
    receiveStock(db, user, { productId, boxes: 1, lotNumber: 'SOON', expiryDate: '2098-01-01' })
    const late = listBatches(db, productId).find((b) => b.lot_number === 'LATE')!
    openBox(db, user, late.id)

    const r = createInvoice(db, user, {
      patientId,
      items: [{ kind: 'product', productId, qty: 150, unitPrice: 10 }],
      discount: 0,
      payment: { amount: 500, method: 'cash' },
      receiptLang: 'ar',
      emailDoctor: false
    })
    const d = getInvoiceDetail(db, r.invoiceId)
    // 100 from the opened LATE box, 50 from SOON (auto-opened)
    expect(d.items.map((i) => [i.lot_number, i.qty])).toEqual([
      ['LATE', 100],
      ['SOON', 50]
    ])
    expect(d.invoice.total).toBe(1500)
    expect(d.invoice.paid).toBe(500)
    expect(d.invoice.remaining).toBe(1000)
    const batches = listBatches(db, productId)
    expect(batches.find((b) => b.lot_number === 'LATE')!.status).toBe('finished')
    expect(batches.find((b) => b.lot_number === 'SOON')!.status).toBe('opened')
    expect(listProducts(db)[0].stock).toBe(50)
  })

  it('refuses to sell more than in stock and leaves nothing behind', () => {
    receiveStock(db, user, { productId, boxes: 1 })
    expect(() =>
      createInvoice(db, user, {
        patientId,
        items: [{ kind: 'product', productId, qty: 101, unitPrice: 10 }],
        discount: 0,
        payment: { amount: 0, method: 'cash' },
        receiptLang: 'en',
        emailDoctor: false
      })
    ).toThrow('insufficient_stock')
    expect((db.prepare('SELECT count(*) c FROM invoices').get() as { c: number }).c).toBe(0)
    expect(listProducts(db)[0].stock).toBe(100)
  })

  it('keeps bottles and per-patient amount; resizes only full sealed boxes', () => {
    receiveStock(db, user, { productId, boxes: 3 })
    openBox(db, user, listBatches(db, productId)[0].id)
    const base = listProducts(db)[0]
    expect([base.bottles_per_box, base.usual_qty]).toEqual([1, null])
    updateProduct(db, user, productId, { ...base, units_per_box: 200, bottles_per_box: 2, usual_qty: 20, container: 'bottle' })
    expect(listProducts(db)[0]).toMatchObject({ bottles_per_box: 2, usual_qty: 20, stock: 300, usable: 300 })
    updateProduct(db, user, productId, { ...base, units_per_box: 200, resizeSealed: true })
    expect(listProducts(db)[0].stock).toBe(500)
    expect(listBatches(db, productId).map((b) => b.qty_total)).toEqual([100, 200, 200])
  })

  it('notifies when a sale opens a box, the next bottle, finishes a box or empties the stock', () => {
    updateProduct(db, user, productId, { ...getProduct(db, productId), units_per_box: 2, bottles_per_box: 2, container: 'bottle', min_stock_alert: 2 })
    receiveStock(db, user, { productId, boxes: 2 })
    const sell = (qty: number): string[] => {
      const before = listNotices(db, user).rows[0]?.id ?? 0
      createInvoice(db, user, { patientId, items: [{ kind: 'product', productId, qty, unitPrice: 10 }], discount: 0, payment: { amount: 0, method: 'cash' }, receiptLang: 'en', emailDoctor: false })
      return listNotices(db, user).rows.filter((n) => n.id > before).reverse().map((n) => n.type + (n.nth ?? ''))
    }
    expect(sell(0.5)).toEqual(['box_opened', 'bottle_opened1'])
    expect(sell(0.5)).toEqual([]) // rest of bottle 1
    expect(sell(0.5)).toEqual(['bottle_opened2'])
    expect(sell(1)).toEqual(['box_finished', 'box_opened', 'bottle_opened1', 'low_stock'])
    expect(() => sell(99)).toThrow('insufficient_stock')
    expect(sell(1.5)).toEqual(['box_finished', 'out_of_stock'])
    const { rows, seen } = listNotices(db, user)
    expect(seen).toBe(0)
    markNoticesRead(db, user, rows[0].id)
    expect(listNotices(db, user).seen).toBe(rows[0].id)
  })

  it('upgrades a 0.2.5 database: products and stock stay, bottles get a starting value', () => {
    receiveStock(db, user, { productId, boxes: 2 })
    db.exec(`DROP TABLE notices; ALTER TABLE users DROP COLUMN notice_seen; ALTER TABLE products DROP COLUMN container;
      ALTER TABLE products DROP COLUMN usual_qty; ALTER TABLE products DROP COLUMN bottles_per_box; ALTER TABLE users DROP COLUMN access; PRAGMA user_version = 3;
      INSERT INTO products(name, unit, units_per_box, created_at) VALUES ('Thread', 'piece', 10, 'now')`)
    migrate(db)
    const [botox, thread] = listProducts(db)
    expect(botox).toMatchObject({ name: 'Botox', stock: 200, units_per_box: 100, bottles_per_box: 1, container: 'bottle', usual_qty: null })
    expect(thread).toMatchObject({ name: 'Thread', container: null, bottles_per_box: 1 })
    expect(listNotices(db, user)).toEqual({ rows: [], seen: 0 })
  })

  it('skips expired boxes', () => {
    receiveStock(db, user, { productId, boxes: 1, lotNumber: 'OLD', expiryDate: '2000-01-01' })
    expect(() =>
      createInvoice(db, user, {
        patientId,
        items: [{ kind: 'product', productId, qty: 1, unitPrice: 10 }],
        discount: 0,
        payment: { amount: 0, method: 'cash' },
        receiptLang: 'en',
        emailDoctor: false
      })
    ).toThrow('insufficient_stock')
  })

  it('payments, overpayment guard, and void returns stock', () => {
    receiveStock(db, user, { productId, boxes: 1 })
    const r = createInvoice(db, user, {
      patientId,
      items: [
        { kind: 'service', description: 'Consultation', qty: 1, unitPrice: 300 },
        { kind: 'product', productId, qty: 20, unitPrice: 10 }
      ],
      discount: 50,
      payment: { amount: 200, method: 'cash' },
      receiptLang: 'en',
      emailDoctor: false
    })
    expect(() => addPayment(db, user, r.invoiceId, 1000, 'card')).toThrow('payment_exceeds')
    addPayment(db, user, r.invoiceId, 250, 'card')
    expect(getInvoiceDetail(db, r.invoiceId).invoice.remaining).toBe(0)
    expect(listProducts(db)[0].stock).toBe(80)
    voidInvoice(db, user, r.invoiceId, 'mistake')
    expect(listProducts(db)[0].stock).toBe(100)
    expect(getInvoiceDetail(db, r.invoiceId).patientBalance).toEqual([])
  })

  it('renders an Arabic receipt with products, lot, and payment summary', () => {
    receiveStock(db, user, { productId, boxes: 1, lotNumber: 'LOT-77' })
    const r = createInvoice(db, user, {
      patientId,
      items: [{ kind: 'product', productId, qty: 30, unitPrice: 10 }],
      discount: 0,
      payment: { amount: 100, method: 'cash' },
      receiptLang: 'ar',
      emailDoctor: false
    })
    const detail = getInvoiceDetail(db, r.invoiceId)
    const html = receiptHtml({ detail, settings: defaultSettings(), lang: 'ar', payment: detail.payments[0], issuedBy: 'Dr', fontsCss: '' })
    expect(html).toContain('dir="rtl"')
    expect(html).toContain('المنتجات المستخدمة')
    expect(html).toContain('LOT-77')
    expect(html).toContain('المدفوع الآن')
    expect(html).toContain('200.00') // remaining
    expect(html).toContain('سارة أحمد')
  })
})

describe('custom access', () => {
  const only = (...access: Page[]): SessionUser => ({ id: 2, username: 'x', displayName: 'X', role: 'staff', access })
  const staffChannels = [...readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8').matchAll(/handle(?:<[\s\S]*?>)?\(\s*'([a-zA-Z]+:[a-zA-Z]+)',\s*'(user|admin)'/g)].map((m) => [m[1], m[2]])

  it('knows every channel staff can call, and refuses everything else', () => {
    const user = staffChannels.filter(([, a]) => a === 'user').map(([c]) => c)
    expect(user.length).toBeGreaterThan(30)
    expect([...user].sort()).toEqual(Object.keys(CHANNEL_PAGES).sort())
    const patients = only('patients')
    expect(user.filter((c) => canCall(patients, c)).sort()).toEqual(
      ['app:whatsapp', 'auth:changePassword', 'auth:printRecovery', 'email:pending', 'patients:create', 'patients:get', 'patients:nextFileNo',
       'patients:profile', 'patients:search', 'patients:update', 'photos:add', 'photos:get', 'settings:get'].sort()
    )
    for (const c of ['toString', 'constructor', 'made:up']) expect(canCall(patients, c)).toBe(false)
    expect(user.every((c) => canCall({ role: 'staff', access: null }, c))).toBe(true)
  })

  it('cuts the data to the pages', () => {
    const { db } = freshDb()
    const pid = createPatient(db, user, { full_name: 'Mona', phone: '01011112233', medical_notes: 'secret', allergies: 'penicillin' } as never)
    createInvoice(db, user, {
      patientId: pid, items: [{ kind: 'custom', description: 'x', qty: 1, unitPrice: 100 }], discount: 0,
      payment: { amount: 40, method: 'cash' }, receiptLang: 'en', emailDoctor: false
    })
    const p = getPatientProfile(db, pid)
    const a = cutProfile(only('patients'), p)
    expect([a.patient.medical_notes, a.balance, a.totalSpent, a.invoices]).toEqual(['secret', [], [], []])
    const b = cutProfile(only('sale'), p)
    expect([b.patient.medical_notes, b.patient.allergies, b.balance.length, b.invoices]).toEqual([null, 'penicillin', 1, []])
    expect(cutProfile(user, p)).toEqual(p)
    const row = searchPatients(db, '').rows[0]
    expect(cutPatientRow(only('patients'), row).balance).toEqual([])
    const picked = cutPatientRow(only('appointments'), row)
    expect([picked.full_name, picked.phone, picked.medical_notes, picked.allergies, picked.balance]).toEqual(['Mona', '01011112233', null, null, []])
    const dash = cutDashboard(only('dashboard'), dashboard(db))
    expect([dash.recentSales, dash.patientsCount, dash.todayInvoices]).toEqual([[], 0, 0])
  })

  it('damaged stored access gives nothing, not everything', () => {
    expect(parseAccess('staff', null)).toBe(null)
    expect(parseAccess('staff', '["patients","hack"]')).toEqual(['patients'])
    for (const bad of ['', 'x', '{}', 'null']) expect(parseAccess('staff', bad)).toEqual([])
    expect(() => accessToStore('staff', [])).toThrow('no_pages')
    expect(accessToStore('admin', ['patients'])).toBe(null)
  })
})

describe('currencies', () => {
  it('keeps every currency separate: no exchange rate, nothing added together', () => {
    const { db } = freshDb()
    const pid = createPatient(db, user, { full_name: 'Visitor', phone: '01011112233' } as never)
    const other = createPatient(db, user, { full_name: 'Local', phone: '01011112244' } as never)
    const sale = (patientId: number, unitPrice: number, amount: number, currency?: string, kind: 'custom' | 'service' = 'custom') =>
      createInvoice(db, user, {
        patientId, items: [{ kind, description: 'Filler', qty: 1, unitPrice }], discount: 0,
        payment: { amount, method: 'cash' }, currency, receiptLang: 'en', emailDoctor: false
      })
    const usd = sale(pid, 100, 60, 'USD')
    sale(pid, 1000, 1000)
    sale(other, 500, 200, 'EGP') // the main currency, written out
    const E = (amount: number) => ({ currency: 'EGP', amount })
    const U = (amount: number) => ({ currency: 'USD', amount })
    const inv = getInvoiceDetail(db, usd.invoiceId).invoice
    expect([inv.currency, inv.total, inv.remaining]).toEqual(['USD', 100, 40])
    expect(patientBalance(db, pid)).toEqual([U(40)])
    expect(patientBalance(db, other)).toEqual([E(300)])
    const d = dashboard(db)
    expect(d.todayRevenue).toEqual([E(1200), U(60)])
    expect(d.outstanding).toEqual([E(300), U(40)])
    expect(d.todayInvoices).toBe(3)
    expect([d.shownCurrency, d.daily[d.daily.length - 1].revenue]).toEqual(['EGP', 1200])
    expect(dashboard(db, 'USD').daily.slice(-1)[0].revenue).toBe(60)
    const day = new Date().toLocaleDateString('sv')
    const r = report(db, day, day)
    expect(r.totals.revenue).toEqual([E(1200), U(60)])
    expect(r.totals.invoiced).toEqual([E(1500), U(100)])
    expect(r.topServices).toEqual([{ name: 'Filler', count: 3, total: [E(1500), U(100)] }])
    expect(r.byMethod).toEqual([{ method: 'cash', total: [E(1200), U(60)] }])
    expect(r.revenueByDay).toEqual([{ day, revenue: 1200 }])
    const owing = searchPatients(db, '', { owingOnly: true })
    expect(owing.rows.map((x) => [x.full_name, x.balance])).toEqual([['Local', [E(300)]], ['Visitor', [U(40)]]])
    expect(owing.totalOwed).toEqual([E(300), U(40)])
    expect(searchPatients(db, 'Visitor').rows[0].balance).toEqual([U(40)])
    expect(getPatientProfile(db, pid).totalSpent).toEqual([E(1000), U(60)])
    // Paying the rest in USD clears the balance, and an older sale with a stored rate is not converted either.
    addPayment(db, user, usd.invoiceId, 40, 'cash')
    expect(patientBalance(db, pid)).toEqual([])
    db.prepare("UPDATE invoices SET rate = 48 WHERE currency = 'USD'").run()
    expect(dashboard(db).todayRevenue).toEqual([E(1200), U(100)])
    db.prepare("UPDATE invoices SET rate = 0 WHERE currency = 'USD'").run()
    const html = receiptHtml({ detail: getInvoiceDetail(db, usd.invoiceId), settings: defaultSettings(), lang: 'en', payment: null, issuedBy: 'Dr', fontsCss: '' })
    expect(html).toContain('100.00 USD')
    expect(html).not.toContain('Exchange rate')
    expect(html).not.toContain('EGP')
    const csv = join(dir, 'p.csv')
    exportCsv(db, 'patients', csv)
    const [head, first] = readFileSync(csv, 'utf8').split(/\r?\n/)
    expect(head).toContain('total_invoiced_EGP,total_paid_EGP,total_invoiced_USD,total_paid_USD')
    expect(first.endsWith(',1000,1000,100,100')).toBe(true)
    exportCsv(db, 'invoices', csv)
    expect(readFileSync(csv, 'utf8')).toContain('USD')
  })

  it('filters the activity log', () => {
    const { db } = freshDb()
    const rana = createPatient(db, user, { full_name: 'Rana', phone: '01011112233' } as never)
    createPatient(db, user, { full_name: '50%_Off', phone: '01011112244' } as never)
    createInvoice(db, user, {
      patientId: rana, items: [{ kind: 'custom', description: 'x', qty: 1, unitPrice: 10 }], discount: 0,
      payment: { amount: 10, method: 'cash' }, receiptLang: 'en', emailDoctor: false
    })
    const acts = (f: object): string[] => listAudit(db, f).rows.map((r) => r.action)
    expect(acts({ actions: ['invoice_created', 'payment_added'] })).toEqual(['invoice_created'])
    expect(acts({ q: 'rana' })).toEqual(['invoice_created', 'patient_created'])
    expect(listAudit(db, { q: 'rana' }).rows[0].subject).toBe('Rana')
    expect(acts({ q: '0001' })).toEqual(['invoice_created'])
    expect(acts({ q: '%_' })).toEqual(['patient_created'])
    expect(acts({ q: 'sale', qActions: ['invoice_created'] })).toEqual(['invoice_created'])
    expect(acts({ username: 'nobody' })).toEqual([])
    expect(acts({ to: '2000-01-01' })).toEqual([])
    const page = listAudit(db, { limit: 1, offset: 1 })
    expect([page.rows.length, page.total, page.users]).toEqual([1, 3, [user.username]])
    expect(page.actions.sort()).toEqual(['invoice_created', 'patient_created'])
  })
})

describe('receipts list', () => {
  it('lists receipts with numbers, amounts and search', () => {
    const { db } = freshDb()
    const pid = createPatient(db, user, { full_name: 'Mona Ali', phone: '01055556666' } as never)
    const r = createInvoice(db, user, {
      patientId: pid, items: [{ kind: 'custom', description: 'Consult', qty: 1, unitPrice: 1000 }], discount: 0,
      payment: { amount: 400, method: 'cash' }, receiptLang: 'ar', emailDoctor: false
    })
    const p2 = addPayment(db, user, r.invoiceId, 600, 'card')
    const ins = db.prepare("INSERT INTO receipts(invoice_id, payment_id, lang, file_path, created_at) VALUES (?,?,'ar','x.pdf','2026-11-27 10:00')")
    ins.run(r.invoiceId, r.paymentId)
    ins.run(r.invoiceId, p2)
    const all = listReceipts(db, {})
    expect(all.total).toBe(2)
    expect(all.rows.map((x) => [x.receipt_no, x.amount, x.method])).toEqual([[`${r.number}-2`, 600, 'card'], [String(r.number), 400, 'cash']])
    expect(listReceipts(db, { q: 'Mona' }).total).toBe(2)
    expect(listReceipts(db, { q: 'Nobody' }).total).toBe(0)
    // Shown as 0001: typing it that way finds invoice 1.
    const no = String(all.rows[0].invoice_number).padStart(4, '0')
    for (const q of [no, '#' + no]) {
      expect(listReceipts(db, { q }).total).toBeGreaterThan(0)
      expect(listInvoices(db, { q }).rows.map((r) => r.number)).toEqual([all.rows[0].invoice_number])
    }
  })
})

describe('patient rules', () => {
  it('file number is automatic and phone is required', () => {
    const { db } = freshDb()
    expect(() => createPatient(db, user, { full_name: 'No Phone' } as never)).toThrow('phone_required')
    expect(() => createPatient(db, user, { full_name: 'Short', phone: '123' } as never)).toThrow('invalid_phone')
    const a = createPatient(db, user, { full_name: 'A', phone: '01000000001', file_no: '999' } as never)
    const b = createPatient(db, user, { full_name: 'B', phone: '01000000002' } as never)
    const fileNo = (id: number): string => (db.prepare('SELECT file_no FROM patients WHERE id = ?').get(id) as { file_no: string }).file_no
    expect(fileNo(a)).toBe('1') // a typed file number is ignored
    expect(fileNo(b)).toBe('2')
  })
})

describe('patient search', () => {
  it('finds a patient by the file number as it is shown (#0002)', () => {
    const { db } = freshDb()
    for (const n of ['One', 'Two']) createPatient(db, user, { full_name: n, phone: '01099988877' } as never)
    for (const q of ['2', '#2', '0002', '#0002']) expect(searchPatients(db, q).rows.map((r) => r.full_name)).toEqual(['Two'])
  })

  it('finds by phone typed in any format', () => {
    const { db } = freshDb()
    createPatient(db, user, { full_name: 'Mona', phone: '01012345678' } as never)
    createPatient(db, user, { full_name: 'Sara', phone: '010 9999 1111' } as never)
    const names = (q: string): string[] => searchPatients(db, q).rows.map((r) => r.full_name)
    expect(names('01012345678')).toEqual(['Mona'])
    expect(names('+20 10 1234 5678')).toEqual(['Mona'])
    expect(names('010-1234-5678')).toEqual(['Mona'])
    expect(names('01099991111')).toEqual(['Sara'])
    expect(names('Mo')).toEqual(['Mona'])
  })
})

describe('backup export / import', () => {
  it('round-trips with the export password and rejects a wrong one', async () => {
    const { db, key } = freshDb()
    createPatient(db, user, { full_name: 'Patient One', phone: '01011112222' } as never)
    const out = join(dir, 'b.clinicbak')
    const header = await exportBackup(db, key, out, 'export-pass-123', { appVersion: '1', clinicName: 'Test Clinic' }, dir)
    expect(header.counts.patients).toBe(1)
    expect(readBackupHeader(out).clinicName).toBe('Test Clinic')
    expect(readFileSync(out).includes(Buffer.from('Patient One'))).toBe(false)

    await expect(decryptBackupTo(out, 'wrong-password', randomKey(), join(dir, 'p0'))).rejects.toThrow('wrong_export_password')

    const newKey = randomKey()
    const tmp = await decryptBackupTo(out, 'export-pass-123', newKey, join(dir, 'p0'))
    const restored = openEncrypted(tmp, newKey)
    expect((restored.prepare('SELECT full_name FROM patients').get() as { full_name: string }).full_name).toBe('Patient One')
    restored.close()
  })
})

describe('photos in backups', () => {
  const pic = (n: number): Buffer => nodeCrypto.createHash('sha512').update('picture' + n).digest()
  async function clinic(name: string) {
    const { db, key, file } = freshDb()
    const at = (p: string): string => join(dir, name, p)
    for (const d of ['photos', 'backups', 'src']) mkdirSync(at(d), { recursive: true })
    const pid = createPatient(db, user, { full_name: 'Mona', phone: '01011112222' } as never)
    const add = (n: number): number => {
      const f = at('src/' + n + '.jpg')
      writeFileSync(f, pic(n))
      return addPhotos(db, user, key, at('photos'), pid, [f], 'before', null, null)[0]
    }
    const ks = at('keystore.json')
    db.prepare("INSERT OR IGNORE INTO users(id, username, display_name, role, active, created_at) VALUES (77,'mona77','M','admin',1,'x')").run()
    saveKeystore({ version: 1, createdAt: 'x', users: [{ id: 77, username: 'mona77', wrapped: await wrapKey(key, 'secret123') }], recovery: await wrapKey(key, 'ABCD-EFGH'), failed: {} }, ks)
    return { db, key, file, at, pid, add, ks }
  }
  const url = (n: number): string => 'data:image/jpeg;base64,' + pic(n).toString('base64')

  it('exported file: photos open again on a new PC with a new key', async () => {
    const c = await clinic('exp')
    const ids = [c.add(1), c.add(2), c.add(3)]
    // One file is lost on the PC: the export says so and keeps the rest.
    unlinkSync(join(c.at('photos'), photoFiles(c.db)[2]))
    const file = c.at('out.clinicbak')
    const h = await exportBackup(c.db, c.key, file, 'export-pass-123', { appVersion: '1', clinicName: 'C' }, c.at('photos'))
    expect([h.missingPhotos, h.counts.photos]).toEqual([1, 2])
    expect(readFileSync(file).includes(pic(1))).toBe(false)
    const newKey = randomKey()
    const tmp = await decryptBackupTo(file, 'export-pass-123', newKey, c.at('pc2'))
    const db2 = openEncrypted(tmp, newKey)
    expect(getPhotoDataUrl(db2, newKey, c.at('pc2'), ids[0])).toBe(url(1))
    expect(getPhotoDataUrl(db2, newKey, c.at('pc2'), ids[1])).toBe(url(2))
    expect(() => getPhotoDataUrl(db2, newKey, c.at('pc2'), ids[2])).toThrow('photo_not_found')
    db2.close()

    // Damaged or incomplete files are refused and leave nothing behind.
    const bytes = readFileSync(file)
    const bad = c.at('bad.clinicbak')
    writeFileSync(bad, bytes.subarray(0, bytes.length - 5))
    await expect(decryptBackupTo(bad, 'export-pass-123', newKey, c.at('pc3'))).rejects.toThrow('backup_corrupted')
    const flip = Buffer.from(bytes)
    flip[flip.length - 1] ^= 1
    writeFileSync(bad, flip)
    await expect(decryptBackupTo(bad, 'export-pass-123', newKey, c.at('pc3'))).rejects.toThrow('backup_corrupted')
    // A crafted name must not write outside the photos folder.
    const len = bytes.readUInt32BE(10)
    const head = JSON.parse(bytes.subarray(14, 14 + len).toString())
    head.photos[0].file = '../../evil.bin'
    const h2 = Buffer.from(JSON.stringify(head))
    const l2 = Buffer.alloc(4)
    l2.writeUInt32BE(h2.length)
    writeFileSync(bad, Buffer.concat([bytes.subarray(0, 10), l2, h2, bytes.subarray(14 + len)]))
    await expect(decryptBackupTo(bad, 'export-pass-123', newKey, c.at('pc3'))).rejects.toThrow('backup_corrupted')
    expect(existsSync(c.at('pc3')) ? readdirSync(c.at('pc3')) : []).toEqual([])
  })

  it('still restores files made by older versions (no photos)', async () => {
    const c = await clinic('v1')
    const file = c.at('new.clinicbak')
    await exportBackup(c.db, c.key, file, 'export-pass-123', { appVersion: '1', clinicName: 'C' }, c.at('photos'))
    const b = readFileSync(file)
    const len = b.readUInt32BE(10)
    const { dbSize, photos, ...head } = JSON.parse(b.subarray(14, 14 + len).toString())
    expect([photos.length, dbSize > 0]).toEqual([0, true])
    const h = Buffer.from(JSON.stringify({ ...head, version: 1 }))
    const l = Buffer.alloc(4)
    l.writeUInt32BE(h.length)
    writeFileSync(file, Buffer.concat([Buffer.from('CLINICBAK1'), l, h, b.subarray(14 + len)]))
    const k = randomKey()
    const db = openEncrypted(await decryptBackupTo(file, 'export-pass-123', k, c.at('pc2')), k)
    expect(searchPatients(db, 'Mona').total).toBe(1)
    db.close()
  })

  it('daily backup + second copy: the PC dies, everything comes back on a new one', async () => {
    const c = await clinic('day')
    const ids = [c.add(1), c.add(2)]
    const bdir = c.at('backups')
    const file = snapshot(c.db, c.key, bdir, 'daily', c.ks)
    expect(await copyPhotos(photoFiles(c.db), c.at('photos'), bdir)).toBe(0)
    await mirror(file, c.at('usb'))
    // A photo file lost on the PC is put back from the backup.
    const f0 = photoFiles(c.db)[0]
    unlinkSync(join(c.at('photos'), f0))
    expect(await copyPhotos(photoFiles(c.db), c.at('photos'), bdir)).toBe(0)
    expect(existsSync(join(c.at('photos'), f0))).toBe(true)

    c.db.close()
    for (const d of ['photos', 'backups']) rmSync(c.at(d), { recursive: true })
    rmSync(c.ks)
    const usb = join(c.at('usb'), basename(file))
    const to = { file: usb, dbFile: c.at('pc2.db'), keystoreFile: c.at('pc2-ks.json'), photosFolder: c.at('pc2-photos') }
    await expect(restoreAutoOnFreshInstall({ ...to, username: 'mona77', password: 'wrong' })).rejects.toThrow('invalid_credentials')
    expect([existsSync(to.dbFile), existsSync(to.keystoreFile)]).toEqual([false, false])
    expect(await restoreAutoOnFreshInstall({ ...to, username: 'mona77', password: 'secret123' })).toEqual({ byCode: false, missingPhotos: 0 })
    const mk = (await unwrapKey(loadKeystore(to.keystoreFile)!.users[0].wrapped, 'secret123'))!
    const db = openEncrypted(to.dbFile, mk)
    expect(ids.map((i) => getPhotoDataUrl(db, mk, to.photosFolder, i))).toEqual([url(1), url(2)])
    db.close()
    // Password forgotten: the recovery code opens it too.
    expect((await restoreAutoOnFreshInstall({ ...to, username: '', password: 'abcd efgh' })).byCode).toBe(true)
    // Without its key file it is not a backup.
    rmSync(usb.replace(/\.db$/, '.keystore.json'))
    await expect(restoreAutoOnFreshInstall({ ...to, username: 'mona77', password: 'secret123' })).rejects.toThrow('not_a_backup')
  })

  it('cleaning old backups only removes photos no kept backup needs', async () => {
    const c = await clinic('prune')
    const id = c.add(1)
    c.add(2)
    const bdir = c.at('backups')
    const first = snapshot(c.db, c.key, bdir, 'daily', c.ks)
    await copyPhotos(photoFiles(c.db), c.at('photos'), bdir)
    deletePhoto(c.db, user, c.at('photos'), id)
    const second = first.replace(/\d\.db$/, 'x.db')
    c.db.prepare('VACUUM INTO ?').run(second)
    copyFileSync(c.ks, second.replace(/\.db$/, '.keystore.json'))
    const count = (): number => readdirSync(join(bdir, 'photos')).length
    pruneBackups(bdir, c.key, 2)
    expect(count()).toBe(2) // the first backup still needs the deleted photo
    utimesSync(first, 1, 1)
    pruneBackups(bdir, randomKey(), 1) // a wrong key can't read the backups: nothing is removed
    expect([count(), existsSync(first)]).toEqual([2, false])
    pruneBackups(bdir, c.key, 1)
    expect(count()).toBe(1)
  })

  it('a snapshot that cannot be read is refused and leaves nothing', async () => {
    const c = await clinic('bad')
    expect(() => snapshot(c.db, randomKey(), c.at('backups'), 'daily', c.ks)).toThrow()
    expect(readdirSync(c.at('backups')).filter((f) => f.endsWith('.db') || f.endsWith('.part'))).toEqual([])
  })
})

describe('profit', () => {
  it('uses what each box really cost, after discounts, and never mixes currencies', () => {
    const { db } = freshDb()
    const pid = createPatient(db, user, { full_name: 'P', phone: '01011112222' } as never)
    const mk = (name: string): number => createProduct(db, user, { name, unit: 'ml', units_per_box: 10, sell_price: 100, cost_price: 0 } as never)
    const filler = mk('Filler')
    const free = mk('Gift')
    // Two boxes of 10 ml: one cost 200 (20/ml), the next 400 (40/ml).
    receiveStock(db, user, { productId: filler, boxes: 1, costPerBox: 200, expiryDate: '2090-01-01' } as never)
    receiveStock(db, user, { productId: filler, boxes: 1, costPerBox: 400, expiryDate: '2091-01-01' } as never)
    receiveStock(db, user, { productId: free, boxes: 1, costPerBox: 0 } as never)
    const sale = (items: object[], discount = 0, currency?: string): { invoiceId: number } =>
      createInvoice(db, user, { patientId: pid, items: items as never, discount, payment: { amount: 0, method: 'cash' }, currency, receiptLang: 'en', emailDoctor: false })
    const line = (productId: number, qty: number, unitPrice: number): object => ({ kind: 'product', productId, qty, unitPrice })
    // 12 ml = 10 from the first box (200) + 2 from the second (80). 1200 + 300 service, 10% off.
    sale([line(filler, 12, 100), { kind: 'service', description: 'Visit', qty: 1, unitPrice: 300 }], 150)
    sale([line(filler, 1, 50)], 0, 'USD') // 40 EGP of stock
    sale([line(free, 1, 100)])
    const gone = sale([line(filler, 1, 100)])
    voidInvoice(db, user, gone.invoiceId, 'x')
    const opened = listBatches(db, filler).find((b) => b.status === 'opened')!
    expect(opened.qty_remaining).toBe(7)
    discardBatch(db, user, opened.id, 'expired') // 7 ml x 40
    const day = new Date().toLocaleDateString('sv')
    const p = profit(db, day, day)
    expect(p.products.find((x) => x.id === filler)).toMatchObject({ qty: 12, sales: 1080, cost: 280, waste: 280, profit: 520, unknownQty: 0 })
    expect(p.products.find((x) => x.id === free)).toMatchObject({ sales: 100, cost: 0, profit: 100, unknownQty: 1 })
    expect([p.productSales, p.serviceSales, p.cost, p.waste, p.profit]).toEqual([1180, 270, 280, 280, 890])
    expect([p.other, p.otherCost]).toEqual([[{ currency: 'USD', amount: 50 }], 40])
    expect(profit(db, '2000-01-01', '2000-01-02').profit).toBe(0)
  })
})

describe('developer recovery', () => {
  it('unlocks with the developer key when both password and recovery code are lost', async () => {
    const { publicKey, privateKey } = nodeCrypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    })
    setDevPublicKey(publicKey)
    const decrypt = (req: string): string =>
      nodeCrypto
        .privateDecrypt(
          { key: privateKey, padding: nodeCrypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
          Buffer.from(req.replace('CMR1-', ''), 'base64url')
        )
        .toString()

    const { recoveryCode } = await auth.setup({ clinicName: 'C', username: 'doctor', displayName: 'Dr', password: 'secret123', language: 'en' })
    auth.logout()

    const req = auth.developerRequestCode()!
    expect(req.startsWith('CMR1-')).toBe(true)
    const devCode = decrypt(req)
    expect(devCode).not.toBe(recoveryCode)

    await auth.recover(devCode, 'doctor', 'newpass123')
    auth.logout()
    await auth.login('doctor', 'newpass123')
    // Edit a user: the username can change, the password stays; you can't take your own access away.
    const me = auth.listUsers()[0].id
    const nour = await auth.createUser({ username: 'nour', displayName: 'Nour', role: 'staff', password: 'secret456' })
    expect(() => auth.updateUser(nour, { username: 'DOCTOR' })).toThrow('username_taken')
    expect(() => auth.updateUser(nour, { username: 'a b' })).toThrow('invalid_username')
    expect(() => auth.updateUser(me, { role: 'staff' })).toThrow('own_access')
    expect(() => auth.updateUser(me, { active: false })).toThrow('own_access')
    auth.updateUser(nour, { username: 'nour2', displayName: 'Nour Ali' })
    auth.updateUser(me, { username: 'drashraf', displayName: 'Dr Ashraf' })
    auth.logout()
    expect(loadKeystore()!.users.map((k) => k.old)).toEqual([['doctor'], ['nour']])
    await expect(auth.login('nour', 'secret456')).rejects.toThrow('invalid_credentials')
    expect((await auth.login('nour2', 'secret456')).displayName).toBe('Nour Ali')
    auth.logout()
    expect((await auth.login('drashraf', 'newpass123')).displayName).toBe('Dr Ashraf')
    // An old name can't go to someone else: an older backup would give them the wrong account.
    expect(() => auth.updateUser(nour, { username: 'doctor' })).toThrow('username_taken')
    await expect(auth.createUser({ username: 'Nour', displayName: 'x', role: 'staff', password: 'secret456' })).rejects.toThrow('username_taken')
    // Restoring a backup from before the rename: everyone keeps their own account.
    {
      const { db } = freshDb()
      const add = (u: string, role: string): void => void db.prepare("INSERT INTO users(username, display_name, role, active, created_at) VALUES (?,?,?,1,'x')").run(u, u, role)
      db.prepare('DELETE FROM users').run()
      add('nour', 'staff')
      add('doctor', 'admin')
      const ks = loadKeystore()!
      const id = reconcileUsers(db, ks, { username: 'drashraf', displayName: 'Dr Ashraf' })
      const rows = db.prepare('SELECT id, username, role FROM users ORDER BY id').all() as { id: number; username: string; role: string }[]
      expect(rows.map((r) => [r.username, r.role])).toEqual([['nour', 'staff'], ['doctor', 'admin']])
      expect(id).toBe(rows[1].id)
      expect(ks.users.map((k) => [k.id, k.username])).toEqual([[rows[1].id, 'doctor'], [rows[0].id, 'nour']])
      // A backup that doesn't know the admin at all: they can still log in afterwards.
      const other = freshDb().db
      other.prepare('DELETE FROM users').run()
      const ks2 = loadKeystore()!
      const id2 = reconcileUsers(other, ks2, { username: 'drashraf', displayName: 'Dr Ashraf' })
      expect(ks2.users.map((k) => [k.id, k.username])).toEqual([[id2, 'drashraf']])
    }
    // Custom access is stored, given at login, kept by other edits, and removed for an admin.
    auth.updateUser(nour, { access: ['patients'] })
    auth.updateUser(nour, { displayName: 'Nour A' })
    expect(() => auth.updateUser(nour, { access: [] })).toThrow('no_pages')
    expect(auth.listUsers().find((u) => u.id === nour)!.pages).toEqual(['patients'])
    auth.logout()
    expect((await auth.login('nour2', 'secret456')).access).toEqual(['patients'])
    auth.logout()
    expect((await auth.login('drashraf', 'newpass123')).access).toBe(null)
    auth.updateUser(nour, { role: 'admin' })
    expect(auth.listUsers().find((u) => u.id === nour)!.pages).toBe(null)
    auth.updateUser(nour, { role: 'staff', access: null })
    auth.updateUser(nour, { active: false })
    auth.logout()
    await expect(auth.login('nour2', 'secret456')).rejects.toThrow('account_disabled')
    await auth.login('drashraf', 'newpass123')
    auth.updateUser(me, { username: 'doctor' })
    auth.logout()

    // works once: the used code fails and a new request code exists
    await expect(auth.recover(devCode, 'doctor', 'another123')).rejects.toThrow('invalid_recovery_code')
    const req2 = auth.developerRequestCode()!
    expect(req2).not.toBe(req)
    expect(decrypt(req2)).not.toBe(devCode)

    // the clinic's own recovery code still works
    await auth.recover(recoveryCode, 'doctor', 'another123')
    auth.logout()
  })
})
