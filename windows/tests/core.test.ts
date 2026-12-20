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

// Windows Hello, faked: no window, the person says yes or no (device.yes).
const device = vi.hoisted(() => ({ yes: true, lost: false, items: new Map<string, string>() }))
vi.mock('../src/main/hello-device', async () => {
  const { AppError } = await import('../src/main/errors')
  const ask = (): void => {
    if (!device.yes) throw new AppError('hello_cancelled')
  }
  return {
    helloKind: async () => 'hello',
    helloSeal: async (n: string, s: string) => (ask(), device.items.set(n, s), 'sealed'),
    helloOpen: async (n: string) => {
      if (device.lost) throw new AppError('hello_lost')
      ask()
      return device.items.get(n)!
    },
    helloForget: async (n: string) => void device.items.delete(n)
  }
})
import { disableHello, enableHello, forgetHello, helloLogin, helloStatus } from '../src/main/services/hello'
import { generateRecoveryCode, normalizeRecoveryCode, randomKey, unwrapKey, wrapKey, encryptBuffer, decryptBuffer } from '../src/main/crypto'
import { migrate, MIGRATIONS, openEncrypted, type DB } from '../src/main/db'
import { docNo, parseNo } from '../src/shared/numbers'
import { BLOCK, ID_TABLES } from '../src/main/ids'
import { createPatient, deletePatient, getPatientProfile, searchPatients } from '../src/main/services/patients'
import { listNotices, markNoticesRead } from '../src/main/services/notices'
import { addToBranch, adjustBatch, createProduct, deleteBranch, discardBatch, expiringBatches, listBranches, listMovements, getProduct, listBatches, listProducts, moveBoxes, openBox, receiveStock, saveBranch, updateProduct } from '../src/main/services/inventory'
import { addPayment, createInvoice, getInvoiceDetail, listInvoices, listReceipts, voidInvoice } from '../src/main/services/invoices'
import { getDb } from '../src/main/session'
import { hidePaths } from '../src/main/devlog'
import { loadKeystore, saveKeystore } from '../src/main/keystore'
import { copyPhotos, decryptBackupTo, exportBackup, mirror, photoFiles, pruneBackups, reconcileUsers, readBackupHeader, restoreAutoOnFreshInstall, snapshot } from '../src/main/services/backup'
import { receiptHtml } from '../src/main/receipts/template'
import { ampm } from '../src/shared/time'
import { listAudit } from '../src/main/audit'
import { addPhotos, deletePhoto, exportCsv, getPhotoDataUrl } from '../src/main/services/misc'
import { dashboard, profit, report } from '../src/main/services/reports'
import { patientBalance } from '../src/main/services/patients'
import { defaultSettings } from '../src/main/services/settings'
import { can, canCall, canStock, CHANNEL_PAGES, DEV_CHANNELS, PAGES, STOCK_CHANNELS, type Page } from '../src/shared/access'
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

/** A database as an older version of the app left it. */
function oldDb(version: number): DB {
  const db = openEncrypted(join(dir, `t${n++}.db`), randomKey())
  for (let v = 0; v < version; v++) db.exec(MIGRATIONS[v])
  db.pragma(`user_version = ${version}`)
  return db
}

describe('branches', () => {
  const setup = (): { db: DB; p: number; patientId: number; sell: (qty: number, branchId?: number) => number } => {
    const { db } = freshDb()
    const p = createProduct(db, user, { name: 'Filler', unit: 'ml', units_per_box: 2, sell_price: 10, cost_price: 5, min_stock_alert: 3 } as never)
    const made = createPatient(db, user, { full_name: 'Mona', phone: '01011112222' } as never) as unknown as number | { id: number }
    const patientId = typeof made === 'number' ? made : made.id
    const sell = (qty: number, branchId?: number): number =>
      createInvoice(db, user, { patientId, branchId, items: [{ kind: 'product', productId: p, qty, unitPrice: 10 }], discount: 0, payment: { amount: 0, method: 'cash' }, receiptLang: 'en', emailDoctor: false }).invoiceId
    return { db, p, patientId, sell }
  }
  const stock = (db: DB, branchId?: number): number => listProducts(db, { branchId })[0].stock

  it('old stock is in the main branch; a new one gets only the products chosen for it, without stock', () => {
    const { db, p } = setup()
    receiveStock(db, user, { productId: p, boxes: 2 } as never)
    expect(listBranches(db).map((b) => [b.id, b.name, b.boxes])).toEqual([[1, '', 2]])
    const z = saveBranch(db, user, { name: ' Zayed ' })
    createProduct(db, user, { name: 'Only main', unit: 'ml', units_per_box: 1 } as never)
    expect(listProducts(db, { branchId: z })).toEqual([])
    addToBranch(db, user, { branchId: z, productIds: [p] })
    addToBranch(db, user, { branchId: z, productIds: [p] })
    expect((db.prepare('SELECT count(*) AS c FROM product_branches').get() as { c: number }).c).toBe(1)
    expect(listProducts(db, { branchId: z }).map((x) => [x.name, x.stock, x.sealed_boxes, x.next_expiry])).toEqual([['Filler', 0, 0, null]])
    receiveStock(db, user, { productId: p, boxes: 3, branchId: z, expiryDate: '2026-01-01' })
    expect([stock(db), stock(db, 1), stock(db, z)]).toEqual([10, 4, 6])
    expect(listProducts(db)[0].branches).toEqual([{ branch_id: 1, stock: 4, usable: 4 }, { branch_id: z, stock: 6, usable: 0 }])
    expect(expiringBatches(db)[0].branch_name).toBe('Zayed')
    expect(() => receiveStock(db, user, { productId: p, boxes: 1, branchId: 99 })).toThrow('branch_not_found')
  })

  it('a product is kept in the branches chosen for it, and wherever its boxes go', () => {
    const { db, p } = setup()
    const z = saveBranch(db, user, { name: 'Zayed' })
    const names = (b?: number): string[] => listProducts(db, { branchId: b }).map((x) => x.name).sort()
    const only = createProduct(db, user, { name: 'Only Zayed', unit: 'ml', units_per_box: 1, branchIds: [z] } as never)
    expect([names(), names(1), names(z)]).toEqual([['Filler', 'Only Zayed'], ['Filler'], ['Only Zayed']])
    updateProduct(db, user, only, { ...getProduct(db, only), branchIds: [1] } as never)
    expect([names(1), names(z)]).toEqual([['Filler', 'Only Zayed'], []])
    expect(() => updateProduct(db, user, only, { ...getProduct(db, only), branchIds: [] } as never)).toThrow('branch_needed')
    // Editing without saying where changes nothing about it.
    updateProduct(db, user, only, getProduct(db, only) as never)
    expect(names(1)).toContain('Only Zayed')
    const [box] = receiveStock(db, user, { productId: p, boxes: 1 } as never)
    moveBoxes(db, user, { ids: [box], to: z })
    expect(names(z)).toEqual(['Filler'])
    // It stays listed there when the box is gone.
    discardBatch(db, user, box, 'x')
    expect(names(z)).toEqual(['Filler'])
  })

  it('a sale takes only from its branch, and says when another one has it', () => {
    const { db, p, sell } = setup()
    const z = saveBranch(db, user, { name: 'Zayed' })
    receiveStock(db, user, { productId: p, boxes: 2 } as never)
    receiveStock(db, user, { productId: p, boxes: 1, branchId: z })
    const id = sell(1.5, z)
    expect([stock(db, 1), stock(db, z)]).toEqual([4, 0.5])
    let err: { code?: string; params?: object } = {}
    try { sell(1, z) } catch (e) { err = e as never }
    expect([err.code, err.params]).toEqual(['insufficient_branch', { product: 'Filler', available: 0.5, other: 4, unit: 'ml' }])
    expect(() => sell(9, z)).toThrow('insufficient_branch')
    // The alert counts all branches: 4.5 left, alert at 3.
    expect(listNotices(db, user).rows.some((x) => x.type === 'low_stock' || x.type === 'out_of_stock')).toBe(false)
    voidInvoice(db, user, id, 'x')
    expect(stock(db, z)).toBe(2)
    // Without a branch: from anywhere, as before.
    sell(6)
    expect(stock(db)).toBe(0)
  })

  it('boxes move with what is left in them; nothing is gained or lost', () => {
    const { db, p, sell } = setup()
    const z = saveBranch(db, user, { name: 'Zayed' })
    receiveStock(db, user, { productId: p, boxes: 3 } as never)
    sell(0.5)
    const [opened, sealed] = listBatches(db, p)
    moveBoxes(db, user, { ids: [opened.id, sealed.id], to: z })
    expect([stock(db), stock(db, 1), stock(db, z)]).toEqual([5.5, 2, 3.5])
    expect(listBatches(db, p).find((b) => b.id === sealed.id)!.status).toBe('sealed')
    const m = listMovements(db, p).filter((x) => x.type === 'transfer')
    expect(m.map((x) => [x.qty, x.from_branch, x.to_branch])).toEqual([[0, 1, z], [0, 1, z]])
    sell(2, z)
    expect(stock(db, z)).toBe(1.5)
    const done = listBatches(db, p).find((b) => b.status === 'finished')!
    expect(() => moveBoxes(db, user, { ids: [done.id], to: 1 })).toThrow('batch_closed')
    expect(() => moveBoxes(db, user, { ids: [], to: 1 })).toThrow('invalid_quantity')
    expect(listAudit(db, { q: 'Zayed' } as never).rows.map((r) => r.action)).toContain('stock_moved')
  })

  it('names are unique, the main one stays, only an empty one can be removed, and it can come back', () => {
    const { db, p } = setup()
    const z = saveBranch(db, user, { name: 'Zayed' })
    expect(() => saveBranch(db, user, { name: 'zayed' })).toThrow('branch_exists')
    expect(() => saveBranch(db, user, { name: ' ' })).toThrow('name_required')
    saveBranch(db, user, { id: 1, name: 'Maadi' })
    expect(() => deleteBranch(db, user, 1)).toThrow('branch_main')
    const [box] = receiveStock(db, user, { productId: p, boxes: 1, branchId: z })
    expect(() => deleteBranch(db, user, z)).toThrow('branch_not_empty')
    moveBoxes(db, user, { ids: [box], to: 1 })
    deleteBranch(db, user, z)
    expect(listBranches(db).map((b) => b.name)).toEqual(['Maadi'])
    expect(() => moveBoxes(db, user, { ids: [box], to: z })).toThrow('branch_not_found')
    expect(saveBranch(db, user, { name: 'Zayed' })).toBe(z)
  })
})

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
      const before = listNotices(db, user).rows[0]?.key ?? ''
      createInvoice(db, user, { patientId, items: [{ kind: 'product', productId, qty, unitPrice: 10 }], discount: 0, payment: { amount: 0, method: 'cash' }, receiptLang: 'en', emailDoctor: false })
      return listNotices(db, user).rows.filter((n) => n.key > before).reverse().map((n) => n.type + (n.nth ?? ''))
    }
    expect(sell(0.5)).toEqual(['box_opened', 'bottle_opened1'])
    expect(sell(0.5)).toEqual([]) // rest of bottle 1
    expect(sell(0.5)).toEqual(['bottle_opened2'])
    expect(sell(1)).toEqual(['box_finished', 'box_opened', 'bottle_opened1', 'low_stock'])
    expect(() => sell(99)).toThrow('insufficient_stock')
    expect(sell(1.5)).toEqual(['box_finished', 'out_of_stock'])
    const { rows, seen } = listNotices(db, user)
    expect(seen).toBe('')
    markNoticesRead(db, user, rows[0].key)
    expect(listNotices(db, user).seen).toBe(rows[0].key)
    markNoticesRead(db, user, rows[3].key) // an older position never un-reads
    expect(listNotices(db, user).seen).toBe(rows[0].key)
  })

  it('upgrades a 0.2.5 database: products and stock stay, bottles get a starting value', () => {
    const old = oldDb(3)
    old.exec(`INSERT INTO users(id, username, display_name, role, created_at) VALUES (1,'doc','D','admin','now');
      INSERT INTO products(id, name, unit, units_per_box, created_at) VALUES (1,'Botox','unit',100,'now'), (2,'Thread','piece',10,'now');
      INSERT INTO batches(id, product_id, received_at, qty_total, qty_remaining) VALUES (1,1,'2026-01-01',100,100), (2,1,'2026-01-01',100,100)`)
    migrate(old)
    const [botox, thread] = listProducts(old)
    expect(botox).toMatchObject({ name: 'Botox', stock: 200, units_per_box: 100, bottles_per_box: 1, container: 'bottle', usual_qty: null })
    expect(thread).toMatchObject({ name: 'Thread', container: null, bottles_per_box: 1 })
    expect(listNotices(old, user)).toEqual({ rows: [], seen: '' })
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
    // The website is printed the way people read it.
    const site = receiptHtml({ detail, settings: { ...defaultSettings(), clinicPhone: '0100', clinicWebsite: ' https://www.clinic.com/ ' }, lang: 'en', payment: null, issuedBy: 'Dr', fontsCss: '' })
    expect(site).toContain('<bdi>0100</bdi> · <bdi>www.clinic.com</bdi>')
    expect(html).toContain('<div class="sub"></div>') // nothing filled in: no separators
    expect(html).toContain('سارة أحمد')
    // Times on the receipt have AM / PM (ص / م).
    expect(html).toMatch(/<div class="date">[^<]*<bdi>\d{4}-\d\d-\d\d \d{1,2}:\d\d\u00a0[صم]<\/bdi>/)
    expect(site).toMatch(/<div class="date">[^<]*<bdi>\d{4}-\d\d-\d\d \d{1,2}:\d\d\u00a0[AP]M<\/bdi>/)
  })

  it('times are shown with AM / PM', () => {
    const en = (s: string): string => ampm(s, 'en').replace('\u00a0', ' ')
    expect(['00:05', '09:30', '11:59', '12:00', '13:07', '23:59'].map(en)).toEqual(['12:05 AM', '9:30 AM', '11:59 AM', '12:00 PM', '1:07 PM', '11:59 PM'])
    expect(en('2026-12-17 14:05:33')).toBe('2026-12-17 2:05:33 PM')
    expect(en('2026-12-17')).toBe('2026-12-17')
    expect(ampm('14:05', 'ar')).toBe('2:05\u00a0م')
  })
})

describe('custom access', () => {
  const only = (...access: Page[]): SessionUser => ({ id: 2, username: 'x', displayName: 'X', role: 'staff', access })
  const staffChannels = [...readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8').matchAll(/handle(?:<[^()]*?>)?\(\s*'([a-zA-Z]+:[a-zA-Z]+)',\s*'(user|admin)'/g)].map((m) => [m[1], m[2]])

  it('knows every channel staff can call, and refuses everything else', () => {
    const user = staffChannels.filter(([, a]) => a === 'user').map(([c]) => c)
    expect(user.length).toBeGreaterThan(30)
    expect([...user].sort()).toEqual(Object.keys(CHANNEL_PAGES).sort())
    const patients = only('patients')
    expect(user.filter((c) => canCall(patients, c)).sort()).toEqual(
      ['app:whatsapp', 'auth:changePassword', 'auth:helloDisable', 'auth:helloEnable', 'auth:printRecovery', 'email:pending', 'patients:create', 'patients:get', 'patients:nextFileNo',
       'patients:profile', 'patients:search', 'patients:update', 'photos:add', 'photos:get', 'settings:get', 'sync:newer', 'sync:now', 'sync:status'].sort()
    )
    for (const c of ['toString', 'constructor', 'made:up']) expect(canCall(patients, c)).toBe(false)
    expect(user.every((c) => canCall({ role: 'staff', access: null }, c))).toBe(true)
  })

  it('staff add and remove stock only when it was turned on for them', () => {
    const src = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8')
    const marked = [...src.matchAll(/handle(?:<[^()]*?(?:\([^()]*\))?[^()]*?>)?\(\s*'([a-zA-Z]+:[a-zA-Z]+)',\s*'stock'/g)].map((m) => m[1])
    expect(marked.sort()).toEqual(Object.keys(STOCK_CHANNELS).sort())
    const may = (u: Partial<SessionUser>): string => Object.keys(STOCK_CHANNELS).filter((c) => canCall({ role: 'staff', access: null, ...u }, c)).map((c) => c.slice(9)).sort().join()
    const all = (v: boolean): string => (v ? 'adjust,discard,moveBoxes,openBox,receive' : '')
    expect(may({ stock: 1 })).toBe('adjust,openBox,receive')
    expect(may({ stock: 2 })).toBe('adjust,discard,openBox')
    expect(may({})).toEqual(all(false))
    expect(may({ stock: 3 })).toEqual(all(true))
    expect(may({ role: 'admin' })).toEqual(all(true))
    expect(may({ access: ['inventory'] })).toEqual(all(false))
    expect(may({ access: ['inventory'], stock: 3 })).toEqual(all(true))
    expect(may({ access: ['patients'], stock: 3 })).toEqual(all(false)) // no Inventory page, no stock
    expect(may({ access: [], dev: true, stock: 3 })).toEqual(all(false))
    expect(canStock(null, 'any')).toBe(false)
    // A correction goes only the way that was allowed.
    const { db } = freshDb()
    const p = createProduct(db, user, { name: 'F', unit: 'ml', units_per_box: 5, sell_price: 1 } as never)
    const [box] = receiveStock(db, user, { productId: p, boxes: 1 })
    const staff = (stock: number): SessionUser => ({ ...user, role: 'staff', stock })
    expect(() => adjustBatch(db, staff(1), box, 4, '')).toThrow('forbidden')
    expect(() => adjustBatch(db, staff(2), box, 6, '')).toThrow('forbidden')
    adjustBatch(db, staff(1), box, 6, '')
    adjustBatch(db, staff(2), box, 4, '')
    expect(listBatches(db, p)[0].qty_remaining).toBe(4)
  })

  it('the developer reaches only the health screens, and nobody else reaches those', () => {
    const src = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8')
    const devOnes = [...src.matchAll(/handle(?:<[^()]*?>)?\(\s*'([a-zA-Z]+:[a-zA-Z]+)',\s*'dev'/g)].map((m) => m[1])
    expect(devOnes.sort()).toEqual([...DEV_CHANNELS].sort())
    const dev: SessionUser = { id: 9, username: 'dev', displayName: 'Dev', role: 'staff', access: [], dev: true }
    const user = staffChannels.filter(([, a]) => a === 'user').map(([c]) => c)
    expect(user.filter((c) => canCall(dev, c)).sort()).toEqual(['auth:changePassword', 'auth:helloDisable', 'auth:helloEnable', 'auth:printRecovery', 'email:pending', 'settings:get', 'sync:newer', 'sync:now', 'sync:status'])
    for (const c of staffChannels.filter(([, a]) => a === 'admin').map(([x]) => x)) expect(canCall(dev, c)).toBe(false)
    for (const p of PAGES) expect(can(dev, p)).toBe(false)
    for (const c of DEV_CHANNELS) {
      expect(canCall(dev, c)).toBe(true)
      for (const u of [only('patients'), { role: 'staff' as const, access: null }, { role: 'admin' as const, access: null }]) expect(canCall(u, c)).toBe(false)
    }
    // An older app version reads a developer as custom access with no pages: no clinic data there either.
    expect(parseAccess('staff', '["dev"]')).toEqual([])
    // Errors shown to the developer never carry a file name (a receipt's can hold a patient's name).
    expect(hidePaths("ENOENT: open 'C:\\Users\\x\\Receipts\\2026\\A-0003 Sara Ali.pdf'")).toBe("ENOENT: open 'C:\\Users\\x\\Receipts\\2026\\…'")
    expect(hidePaths('read /home/x/photos/a1b2.enc failed')).toBe('read /home/x/photos/… failed')
    expect(hidePaths('at f (C:\\app\\out\\main\\index.js:12:3)')).toBe('at f (C:\\app\\out\\main\\index.js:12:3)')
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

describe('several laptops: numbers, ids and stock', () => {
  const sale = (db: DB, patientId: number, items: object[], amount = 0): { invoiceId: number; number: string } =>
    createInvoice(db, user, { patientId, items: items as never, discount: 0, payment: { amount, method: 'cash' }, receiptLang: 'en', emailDoctor: false })
  const custom = { kind: 'custom', description: 'x', qty: 1, unitPrice: 10 }
  const ids = (db: DB, t: string): number[] => (db.prepare('SELECT id FROM ' + t + ' ORDER BY id').all() as { id: number }[]).map((r) => r.id)

  /** Data as the app 0.5.0 stored it, including the untidy things real data has. */
  function v6(): DB {
    const db = oldDb(6)
    db.exec(`
      INSERT INTO users(id, username, display_name, role, created_at, notice_seen) VALUES (1,'doc','D','admin','now',2);
      INSERT INTO patients(id, file_no, full_name, phone, created_at) VALUES
        (1,'1','Mona','01011112222','2026-01-01 10:00:00'), (2,'12','Rana','01011112233','2026-01-02 10:00:00'),
        (3,'OLD7','Typed','01011112244','2026-01-02 11:00:00'), (4,NULL,'None','01011112255','2026-01-02 12:00:00'), (5,'012','Twin','01011112266','2026-01-02 13:00:00');
      INSERT INTO products(id, name, unit, units_per_box, sell_price, created_at) VALUES (1,'Filler','ml',10,100,'now');
      INSERT INTO batches(id, product_id, received_at, cost, qty_total, qty_remaining, status) VALUES (1,1,'2026-01-01 09:00:00',200,10,7,'opened'), (2,1,'2026-01-01 09:00:00',300,10,10,'sealed'), (3,1,'2026-01-01 09:00:00',300,10,0,'finished');
      INSERT INTO stock_movements(id, batch_id, product_id, type, qty, at) VALUES (1,1,1,'purchase',10,'2026-01-01 09:00:00'), (2,1,1,'use',-3,'2026-01-02 09:00:00'), (3,2,1,'purchase',8,'2026-01-01 09:00:00');
      INSERT INTO services(id, name, price) VALUES (5,'Visit',300);
      INSERT INTO invoices(id, number, patient_id, date, subtotal, total, created_by, created_at, performed_by, currency, rate, status) VALUES
        (1,1,1,'2026-01-02',300,300,1,'2026-01-02 09:00:00','Dr',NULL,1,'active'), (2,3,2,'2026-01-03',100,90,1,'2026-01-03 09:00:00','Dr','USD',48,'active'), (9,11,1,'2026-01-04',50,50,1,'2026-01-04 09:00:00',NULL,NULL,1,'void');
      INSERT INTO invoice_items(id, invoice_id, kind, product_id, batch_id, description, qty, unit_price, line_total) VALUES (1,1,'product',1,1,'Filler',3,100,300), (2,2,'custom',NULL,NULL,'x',1,100,100), (3,9,'custom',NULL,NULL,'x',1,50,50);
      INSERT INTO payments(id, invoice_id, patient_id, amount, method, at, user_id) VALUES (1,1,1,200,'cash','2026-01-02 09:00:00',1), (2,1,1,50,'card','2026-01-05 09:00:00',1), (3,2,2,90,'cash','2026-01-03 09:00:00',1);
      INSERT INTO receipts(id, invoice_id, payment_id, lang, file_path, created_at) VALUES (1,1,1,'ar','C:/r/receipt-1-Mona-ar.pdf','2026-01-02 09:00:01'), (2,1,2,'ar','C:/r/receipt-1-p2-Mona-ar.pdf','2026-01-05 09:00:01');
      INSERT INTO notices(id, at, product_id, type) VALUES (1,'2026-01-01 09:00:00',1,'box_opened'), (2,'2026-01-02 09:00:00',1,'low_stock'), (3,'2026-01-03 09:00:00',1,'low_stock');
      INSERT INTO audit_log(id, user_id, username, action, entity, entity_id, details, at) VALUES (1,1,'doc','invoice_created','invoice',2,'{"number":3,"total":90,"paid":90}','2026-01-03 09:00:00');
      INSERT INTO appointments(id, patient_id, start_at) VALUES (1,1,'2026-02-01 10:00');
      INSERT INTO photos(id, patient_id, taken_at, file, mime, created_at) VALUES (1,1,'2026-01-01','x.bin','image/png','now');`)
    return db
  }

  it('migration from 0.5.0: only the numbers change', () => {
    const db = v6()
    const tables = ['users', 'patients', 'products', 'batches', 'services', 'invoices', 'invoice_items', 'payments', 'receipts', 'appointments', 'photos', 'audit_log', 'notices']
    const dump = (drop: string[]): unknown => tables.map((t) => (db.prepare('SELECT * FROM ' + t + ' ORDER BY id').all() as Record<string, unknown>[]).map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !drop.includes(k)).sort())))
    const drop = ['file_no', 'letter', 'notice_read', 'branch_id', 'in_main', 'stock']
    const before = dump(drop)
    migrate(db)
    expect(dump(drop)).toEqual(before)
    expect(db.pragma('foreign_key_check')).toEqual([])
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
    expect((db.prepare('SELECT letter, number FROM invoices ORDER BY id').all() as object[])).toEqual([{ letter: 'A', number: 1 }, { letter: 'A', number: 3 }, { letter: 'A', number: 11 }])
    expect((db.prepare('SELECT file_no FROM patients ORDER BY id').all() as { file_no: string }[]).map((r) => r.file_no)).toEqual(['A-1', 'A-12', 'OLD7', null, '012'])
    // Wrong old totals are kept by a hidden movement; correct ones get none.
    expect(db.prepare("SELECT batch_id, qty FROM stock_movements WHERE type = 'baseline'").all()).toEqual([{ batch_id: 2, qty: 2 }])
    expect(listMovements(db, 1).some((m) => (m.type as string) === 'baseline')).toBe(false)
    expect(listProducts(db)[0].stock).toBe(17)
    expect(patientBalance(db, 1)).toEqual([{ currency: 'EGP', amount: 50 }])
    const n = listNotices(db, user)
    expect(n.rows.filter((r) => r.key > n.seen).map((r) => r.id)).toEqual([3])
    expect(listReceipts(db, {}).rows.map((r) => r.receipt_no)).toEqual(['A-1-2', 'A-1'])
    expect(listInvoices(db, { q: '3' }).rows.map((r) => r.number)).toEqual(['A-3'])
    expect(listInvoices(db, { q: 'B-3' }).rows).toEqual([])
    expect(listAudit(db, { q: 'A-0003' }).rows.map((r) => r.id)).toEqual([1]) // logged as 3, before the letters
    expect(listAudit(db, { q: '0003' }).total).toBe(1)
    expect(listAudit(db, { q: 'B-3' }).total).toBe(0)
    // New ones continue where the old ones stopped.
    expect(sale(db, 1, [custom]).number).toBe('A-12')
    const p = createPatient(db, user, { full_name: 'New', phone: '01099998888' } as never)
    expect(getPatientProfile(db, p).patient.file_no).toBe('A-13')
    expect(p).toBe(6)
    migrate(db) // running it again changes nothing
    expect(listInvoices(db, {}).total).toBe(4)
  })

  it('a migration that would break a reference is undone', () => {
    const db = v6()
    db.pragma('foreign_keys = OFF')
    db.exec("CREATE TRIGGER sabotage AFTER INSERT ON stock_movements BEGIN DELETE FROM products; END")
    expect(() => migrate(db)).toThrow()
    expect([db.pragma('user_version', { simple: true }), (db.prepare('SELECT count(*) c FROM products').get() as { c: number }).c, db.pragma('foreign_keys', { simple: true })]).toEqual([6, 1, 1])
  })

  it('the app never turns off the safety against power cuts', () => {
    const files = readdirSync('src', { recursive: true, withFileTypes: true }).filter((x) => x.isFile() && /.tsx?$/.test(x.name)).map((x) => join(x.parentPath, x.name))
    expect(files.length).toBeGreaterThan(50)
    for (const f of files) expect([f, /synchronous/i.test(readFileSync(f, 'utf8'))]).toEqual([f, false])
    const { db } = freshDb()
    expect(db.pragma('synchronous', { simple: true })).toBe(0) // only here, by tests/setup.ts
  })

  it('every version of the database can be upgraded', async () => {
    for (let v = 1; v < MIGRATIONS.length; v++) {
      await new Promise((r) => setTimeout(r, 0))
      const db = oldDb(v)
      db.exec("INSERT INTO patients(id, file_no, full_name, created_at) VALUES (1,'" + (v < 7 ? '4' : 'A-4') + "','P','x')")
      migrate(db)
      expect([db.pragma('user_version', { simple: true }), searchPatients(db, 'A-0004').total]).toEqual([MIGRATIONS.length, 1])
    }
  })

  it('each laptop has its own ids and numbers, and never reuses an id', () => {
    const { db } = freshDb()
    const a = createPatient(db, user, { full_name: 'A', phone: '01011112222' } as never)
    deletePatient(db, user, a)
    const b = createPatient(db, user, { full_name: 'B', phone: '01011112223' } as never)
    expect([a, b]).toEqual([1, 2])
    expect(sale(db, b, [custom]).number).toBe('A-1')
    // A row that came from laptop 2 must not move this laptop's counter.
    const far = 2 * BLOCK + 5
    db.prepare("INSERT INTO patients(id, file_no, full_name, phone, created_at) VALUES (?, 'C-9', 'Far', '01011119999', 'x')").run(far)
    db.prepare("INSERT INTO invoices(id, letter, number, patient_id, date, subtotal, total, created_at) VALUES (?, 'C', 1, ?, '2026-01-01', 1, 1, 'x')").run(far, far)
    const c = createPatient(db, user, { full_name: 'C', phone: '01011112224' } as never)
    expect([c, getPatientProfile(db, c).patient.file_no, sale(db, c, [custom]).number]).toEqual([3, 'A-3', 'A-2'])
    expect(searchPatients(db, 'C-0009').rows.map((r) => r.id)).toEqual([far])
    expect(searchPatients(db, '9').rows.map((r) => r.id)).toContain(far)
    expect(listInvoices(db, { q: 'c1' }).rows.map((r) => r.number)).toEqual(['C-1'])
    expect(listInvoices(db, { q: '0001' }).rows.map((r) => r.number).sort()).toEqual(['A-1', 'C-1'])
    // The same database as laptop 2, letter C: its own block and numbers.
    db.prepare("UPDATE device SET no = 2, letter = 'C'").run()
    db.prepare('UPDATE id_seq SET next = ?').run(2 * BLOCK + 100)
    const d = createPatient(db, user, { full_name: 'D', phone: '01011112225' } as never)
    expect([d, getPatientProfile(db, d).patient.file_no, sale(db, d, [custom]).number]).toEqual([2 * BLOCK + 100, 'C-10', 'C-2'])
    for (const t of ['invoices', 'invoice_items', 'audit_log']) expect(ids(db, t).slice(-1)[0]).toBeGreaterThan(2 * BLOCK)
  })

  it('every INSERT in the app takes its id from the counter', () => {
    const files = ['src/main', 'src/main/services', 'src/main/receipts'].flatMap((d) => readdirSync(d).filter((f) => f.endsWith('.ts') && f !== 'db.ts' && f !== 'ids.ts').map((f) => d + '/' + f))
    const missing: string[] = []
    for (const f of files) {
      for (const m of readFileSync(f, 'utf8').matchAll(/INSERT INTO (\w+)\(([\s\S]{0,400}?)VALUES ?\(([\s\S]{0,60})/g)) {
        if ((ID_TABLES as readonly string[]).includes(m[1]) && !(m[2].startsWith('id, ') && m[3].startsWith("${ID('" + m[1] + "')}")) && !m[3].startsWith("?,?,?,'void_return'")) missing.push(f + ' ' + m[1])
      }
    }
    expect(missing).toEqual([])
  })

  it('stock is always the sum of its movements', () => {
    const { db } = freshDb()
    const pid = createPatient(db, user, { full_name: 'A', phone: '01011112222' } as never)
    const prod = createProduct(db, user, { name: 'F', unit: 'ml', units_per_box: 1, sell_price: 1, cost_price: 1 } as never)
    receiveStock(db, user, { productId: prod, boxes: 3 } as never)
    const check = (): void => {
      for (const b of db.prepare('SELECT b.qty_remaining AS q, ROUND((SELECT SUM(qty) FROM stock_movements WHERE batch_id = b.id), 2) AS s FROM batches b').all() as { q: number; s: number }[]) expect(b.q).toBeCloseTo(b.s, 6)
    }
    for (const q of [0.1, 0.2, 0.3, 0.33, 0.07, 0.9]) sale(db, pid, [{ kind: 'product', productId: prod, qty: q, unitPrice: 1 }])
    check()
    const bad = sale(db, pid, [{ kind: 'product', productId: prod, qty: 0.5, unitPrice: 1 }])
    voidInvoice(db, user, bad.invoiceId, 'x')
    check()
    expect(listProducts(db)[0].stock).toBe(1.1)
    const open = listBatches(db, prod).find((b) => b.status === 'opened')!
    adjustBatch(db, user, open.id, 0.05, 'count')
    discardBatch(db, user, listBatches(db, prod).find((b) => b.status === 'sealed')?.id ?? open.id, 'x')
    check()
  })

  it('shows and reads numbers', () => {
    expect([docNo('A-3'), docNo('AB-12345'), docNo('A-3-2'), docNo('OLD7'), docNo(null)]).toEqual(['A-0003', 'AB-12345', 'A-0003-2', 'OLD7', ''])
    expect([parseNo('a-0003'), parseNo('#12'), parseNo(' c7 '), parseNo('Mona'), parseNo('01011112222')]).toEqual([{ letter: 'A', n: 3 }, { letter: null, n: 12 }, { letter: 'C', n: 7 }, null, null])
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
    expect(all.rows.map((x) => [x.receipt_no, x.amount, x.method])).toEqual([[`${r.number}-2`, 600, 'card'], [r.number, 400, 'cash']])
    expect(listReceipts(db, { q: 'Mona' }).total).toBe(2)
    expect(listReceipts(db, { q: 'Nobody' }).total).toBe(0)
    // Shown as 0001: typing it that way finds invoice 1.
    expect(r.number).toBe('A-1')
    for (const q of ['A-0001', 'a1', '0001', '#0001', '1', 'A-0001-2']) {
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
    expect(fileNo(a)).toBe('A-1') // a typed file number is ignored
    expect(fileNo(b)).toBe('A-2')
  })
})

describe('patient search', () => {
  it('finds a patient by the file number as it is shown (#0002)', () => {
    const { db } = freshDb()
    for (const n of ['One', 'Two']) createPatient(db, user, { full_name: n, phone: '01099988877' } as never)
    for (const q of ['2', '#2', '0002', '#0002', 'A-0002', 'a2']) expect(searchPatients(db, q).rows.map((r) => r.full_name)).toEqual(['Two'])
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
    // Adding and removing stock: off until turned on, kept by other edits, gone without the Inventory page or as an admin.
    const stock = (): number => auth.listUsers().find((u) => u.id === nour)!.stock
    expect(stock()).toBe(0)
    auth.updateUser(nour, { stock: 1 })
    auth.updateUser(nour, { displayName: 'Nour B' })
    expect(stock()).toBe(1)
    auth.logout()
    expect((await auth.login('nour2', 'secret456')).stock).toBe(1)
    auth.logout()
    expect((await auth.login('drashraf', 'newpass123')).stock).toBeUndefined()
    auth.updateUser(nour, { access: ['patients'] })
    expect(stock()).toBe(0)
    auth.updateUser(nour, { access: null, stock: 3 })
    auth.updateUser(nour, { role: 'admin' })
    expect(stock()).toBe(0)
    auth.updateUser(nour, { role: 'staff', access: null, stock: 0 })
    // Fingerprint / face / PIN login: one person, this device, never instead of the password's own checks.
    await expect(enableHello('wrong-one')).rejects.toThrow('wrong_password')
    device.yes = false
    await expect(enableHello('newpass123')).rejects.toThrow('hello_cancelled')
    expect((await helloStatus()).users).toEqual([])
    device.yes = true
    await enableHello('newpass123')
    expect(readFileSync(join(dir, 'hello.json'), 'utf8')).not.toContain('newpass123')
    expect(await helloStatus()).toEqual({ kind: 'hello', users: ['drashraf'] })
    auth.logout()
    await expect(helloLogin('nour2')).rejects.toThrow('hello_off')
    device.yes = false
    await expect(helloLogin('drashraf')).rejects.toThrow('hello_cancelled')
    device.yes = true
    expect((await helloLogin('DrAshraf')).username).toBe('drashraf')
    // Switched off users stay out, also with their fingerprint.
    auth.logout()
    await auth.login('nour2', 'secret456')
    await enableHello('secret456')
    auth.logout()
    await helloLogin('drashraf')
    auth.updateUser(nour, { active: false })
    auth.logout()
    await expect(helloLogin('nour2')).rejects.toThrow('account_disabled')
    await helloLogin('drashraf')
    auth.updateUser(nour, { active: true })
    // Password changed elsewhere: the saved one is dropped, and it is no wrong attempt.
    await auth.resetUserPassword(nour, 'secret789')
    auth.logout()
    await expect(helloLogin('nour2')).rejects.toThrow('hello_old')
    expect((await helloStatus()).users).toEqual(['drashraf'])
    expect(loadKeystore()!.failed['nour2']).toBeUndefined()
    // The device's PIN was set up again: the password is needed once more.
    device.lost = true
    await expect(helloLogin('drashraf')).rejects.toThrow('hello_lost')
    device.lost = false
    expect((await helloStatus()).users).toEqual([])
    await auth.login('drashraf', 'newpass123')
    await auth.resetUserPassword(nour, 'secret456')
    await enableHello('newpass123')
    await disableHello()
    expect(await forgetHello(nour)).toBe(false)
    expect(device.items.size).toBe(0)
    // A developer: kept through other edits, sees no pages, and becomes normal staff again when changed.
    const devId = await auth.createUser({ username: 'devy', displayName: 'Dev', role: 'admin', dev: true, password: 'devpass123' })
    auth.updateUser(devId, { displayName: 'Dev One' })
    expect(auth.listUsers().find((u) => u.id === devId)).toMatchObject({ role: 'staff', dev: true, pages: null })
    auth.logout()
    // Wrong passwords are written to the activity log at the next login, without names that are not users.
    await expect(auth.login('devy', 'wrong-one')).rejects.toThrow('invalid_credentials')
    await expect(auth.login('secret-typed-here', 'x')).rejects.toThrow('invalid_credentials')
    const d = await auth.login('devy', 'devpass123')
    expect(d).toMatchObject({ dev: true, access: [] })
    const failed = getDb().prepare("SELECT details FROM audit_log WHERE action = 'login_failed'").all().map((r) => JSON.parse((r as { details: string }).details).user)
    expect(failed.slice(-2)).toEqual(['devy', '?'])
    expect(loadKeystore()!.misses).toBeUndefined() // written to the log, gone from this PC
    auth.logout()
    await auth.login('drashraf', 'newpass123')
    auth.updateUser(devId, { role: 'staff', access: null, dev: false })
    expect(auth.listUsers().find((u) => u.id === devId)!.dev).toBeUndefined()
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
