import { describe, expect, it, vi } from 'vitest'
import { copyFileSync } from 'fs'
import { join } from 'path'

const { dir } = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require('fs') as typeof import('fs')
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const os = require('os') as typeof import('os')
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const path = require('path') as typeof import('path')
  return { dir: fs.mkdtempSync(path.join(os.tmpdir(), 'cm-sync-')) }
})
vi.mock('electron', () => ({ app: { getPath: () => dir, getAppPath: () => process.cwd(), getVersion: () => '0.0.0-test' } }))

import { randomKey } from '../src/main/crypto'
import { migrate, openEncrypted, type DB } from '../src/main/db'
import { BLOCK } from '../src/main/ids'
import { differs, fingerprint } from '../src/main/sync/check'
import { attachSync, LOCAL_COLUMNS, LOCAL_TABLES, pending, sent, sharedColumns, SYNC_TABLES, waiting, type Op } from '../src/main/sync/log'
import { applyOps, attention, recalcBatch } from '../src/main/sync/merge'
import { observe, quietly, tick } from '../src/main/sync/clock'
import { createPatient, deletePatient, patientBalance, updatePatient } from '../src/main/services/patients'
import { addToBranch, adjustBatch, createProduct, deleteBranch, deleteService, discardBatch, getProduct, listBatches, listBranches, listProducts, moveBoxes, openBox, receiveStock, saveBranch, saveService, updateProduct } from '../src/main/services/inventory'
import { addPayment, createInvoice, getInvoice, voidInvoice } from '../src/main/services/invoices'
import { deleteAppointment, saveAppointment } from '../src/main/services/misc'
import { getSettings, saveSettings } from '../src/main/services/settings'
import type { SessionUser } from '../src/shared/types'

const user: SessionUser = { id: 1, username: 'doc', displayName: 'D', role: 'admin', access: null }
let n = 0

/** A clinic with some data, then copied to `count` laptops with sync on. */
function laptops(count: number): { db: DB; name: string }[] {
  const key = randomKey()
  const file = join(dir, `s${n++}.db`)
  const db = openEncrypted(file, key)
  migrate(db)
  attachSync(db)
  db.prepare("INSERT INTO users(id, username, display_name, role, created_at) VALUES (1,'doc','D','admin','now')").run()
  createPatient(db, user, { full_name: 'Mona', phone: '01011112222' } as never)
  const p = createProduct(db, user, { name: 'Filler', unit: 'ml', units_per_box: 2, sell_price: 100, cost_price: 50 } as never)
  receiveStock(db, user, { productId: p, boxes: 4 } as never)
  saveService(db, user, { name: 'Visit', price: 300 })
  db.prepare('UPDATE device SET sync = 1').run()
  db.pragma('wal_checkpoint(TRUNCATE)')
  db.close()
  return Array.from({ length: count }, (_, i) => {
    const f = file.replace('.db', `-${i}.db`)
    copyFileSync(file, f)
    const d = openEncrypted(f, key)
    d.prepare('UPDATE device SET no = ?, letter = ?').run(i, 'ABCDEF'[i])
    if (i > 0) d.prepare('UPDATE id_seq SET next = ?').run(i * BLOCK + 1)
    attachSync(d)
    return { db: d, name: 'ABCDEF'[i] }
  })
}

function take(db: DB): Op[] {
  const { ops, upTo } = pending(db, 1_000_000)
  sent(db, upTo)
  return JSON.parse(JSON.stringify(ops)) as Op[]
}

/** Everyone gives everyone what they have. */
function syncAll(ls: { db: DB }[]): void {
  const out = ls.map((l) => take(l.db))
  ls.forEach((l, i) => out.forEach((ops, j) => i !== j && applyOps(l.db, ops)))
}

/** Everything that must be identical on every laptop. */
function shared(db: DB): Record<string, unknown> {
  const o: Record<string, unknown> = {}
  for (const t of SYNC_TABLES) {
    const key = t === 'settings' ? 'key' : 'id'
    const cols = [key, ...sharedColumns(db, t), ...(t === 'batches' ? ['qty_remaining', 'status'] : [])]
    o[t] = db.prepare(`SELECT ${cols.join(', ')} FROM ${t} ORDER BY ${key}`).all()
  }
  return o
}
const same = (ls: { db: DB }[]): void => {
  const a = shared(ls[0].db)
  for (const l of ls.slice(1)) {
    const b = shared(l.db)
    for (const t of SYNC_TABLES) expect({ [t]: b[t] }).toEqual({ [t]: a[t] })
    // The check shown in Settings > Laptops says the same.
    expect(differs(fingerprint(l.db), fingerprint(ls[0].db))).toEqual([])
    expect(fingerprint(l.db).h).toBe(fingerprint(ls[0].db).h)
  }
}
const sale = (db: DB, patientId: number, items: object[], amount = 0): number =>
  createInvoice(db, user, { patientId, items: items as never, discount: 0, payment: { amount, method: 'cash' }, receiptLang: 'en', emailDoctor: false }).invoiceId
const filler = (qty: number): object => ({ kind: 'product', productId: 1, qty, unitPrice: 100 })
const custom = { kind: 'custom', description: 'x', qty: 1, unitPrice: 100 }
const stock = (db: DB): number => listProducts(db)[0].stock

describe('recording', () => {
  it('covers every table, and only existing columns are excluded', () => {
    const [{ db }] = laptops(1)
    const all = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((r) => r.name)
    expect(all.sort()).toEqual([...SYNC_TABLES, ...LOCAL_TABLES].sort())
    for (const t of SYNC_TABLES) {
      const cols = (db.pragma(`table_info(${t})`) as { name: string }[]).map((c) => c.name)
      expect(LOCAL_COLUMNS[t].filter((c) => !cols.includes(c))).toEqual([])
    }
  })

  it('records nothing while sync is off, only what changed while it is on, and nothing that was undone', () => {
    const [{ db }] = laptops(1)
    expect(waiting(db)).toBe(0)
    updatePatient(db, user, 1, { full_name: 'Mona Ali', phone: '01011112222' } as never)
    const ops = take(db)
    const p = ops.find((o) => o.t === 'patients')!
    expect([p.o, Object.keys(p.d).sort()]).toEqual(['u', ['full_name', 'updated_at']])
    expect(() => db.transaction(() => {
      updatePatient(db, user, 1, { full_name: 'No', phone: '01011112222' } as never)
      throw new Error('x')
    })()).toThrow()
    expect(waiting(db)).toBe(0)
    saveSettings(db, { printer: 'HP', backupDir: 'D:/x' })
    expect(waiting(db)).toBe(0) // this laptop's own settings
    saveSettings(db, { clinicName: 'New' })
    expect(take(db).map((o) => [o.t, o.r])).toEqual([['settings', 'clinicName']])
    db.prepare('UPDATE device SET sync = 0').run()
    updatePatient(db, user, 1, { full_name: 'Off', phone: '01011112222' } as never)
    expect(waiting(db)).toBe(0)
  })

  it('the clock never goes back, also after seeing a laptop that is ahead', () => {
    const [{ db }] = laptops(1)
    const a = tick(db, 1000)
    const b = tick(db, 500)
    observe(db, '000009999999999-00003-0002')
    const c = tick(db)
    expect(a < b && b < c && c > '000009999999999-00003-0002').toBe(true)
  })
})

describe('merging', () => {
  it('the check of Settings > Laptops finds data that is not the same, and only that kind', () => {
    const ls = laptops(2)
    const [a, b] = ls
    syncAll(ls)
    same(ls)
    // Changed without being recorded for the others (as a bug would).
    quietly(b.db, () => b.db.prepare("UPDATE patients SET full_name = 'Not sent' WHERE id = (SELECT min(id) FROM patients)").run())
    expect(differs(fingerprint(a.db), fingerprint(b.db))).toEqual(['patients'])
    quietly(a.db, () => a.db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES ('printer', '\"x\"')").run())
    expect(differs(fingerprint(a.db), fingerprint(b.db))).toEqual(['patients'])
  })

  it('branches: made and renamed anywhere, boxes moved on two laptops end in one place, and a removed branch with boxes comes back', () => {
    const ls = laptops(2)
    const [a, b] = ls
    const za = saveBranch(a.db, user, { name: 'Zayed' })
    const zb = saveBranch(b.db, user, { name: 'Tagamoa' })
    expect(za).not.toBe(zb)
    saveBranch(b.db, user, { id: 1, name: 'Maadi' })
    syncAll(ls)
    same(ls)
    expect(listBranches(a.db).map((x) => x.name).sort()).toEqual(['Maadi', 'Tagamoa', 'Zayed'])
    moveBoxes(a.db, user, { ids: [1], to: za })
    moveBoxes(b.db, user, { ids: [1, 2], to: zb })
    syncAll(ls)
    same(ls)
    expect(listProducts(a.db)[0].stock).toBe(8)
    // The same product put in the same branch on both: one thing, and taking it out works for both.
    const p2 = createProduct(a.db, user, { name: 'Botox', unit: 'unit', units_per_box: 100 } as never)
    syncAll(ls)
    for (const l of ls) addToBranch(l.db, user, { branchId: za, productIds: [p2] })
    syncAll(ls)
    same(ls)
    expect(listProducts(b.db, { branchId: za }).filter((x) => x.id === p2).length).toBe(1)
    updateProduct(b.db, user, p2, { ...getProduct(b.db, p2), branchIds: [1] } as never)
    syncAll(ls)
    same(ls)
    expect(listProducts(a.db, { branchId: za }).some((x) => x.id === p2)).toBe(false)
    moveBoxes(a.db, user, { ids: listBatches(a.db, 1).map((x) => x.id), to: 1 })
    syncAll(ls)
    deleteBranch(a.db, user, zb)
    moveBoxes(b.db, user, { ids: [3], to: zb })
    syncAll(ls)
    same(ls)
    expect(listBranches(a.db).find((x) => x.id === zb)?.boxes).toBe(1)
  })

  it('a change from before the branches still arrives: its boxes are in the main one', () => {
    const [a, b] = laptops(2)
    receiveStock(a.db, user, { productId: 1, boxes: 1 } as never)
    const ops = take(a.db)
    for (const o of ops) for (const k of ['branch_id', 'from_branch', 'to_branch']) delete o.d[k]
    applyOps(b.db, ops)
    expect(listProducts(b.db, { branchId: 1 })[0].stock).toBe(10)
  })

  it('a sale on one laptop appears on the other: numbers, stock, money', () => {
    const ls = laptops(2)
    const [a, b] = ls
    const id = sale(b.db, 1, [filler(1), custom], 150)
    expect(getInvoice(b.db, id).number).toBe('B-1')
    syncAll(ls)
    const inv = getInvoice(a.db, id)
    expect([inv.number, inv.total, inv.paid, stock(a.db)]).toEqual(['B-1', 200, 150, 7])
    expect(patientBalance(a.db, 1)).toEqual([{ currency: 'EGP', amount: 50 }])
    expect(getInvoice(a.db, sale(a.db, 1, [custom])).number).toBe('A-1')
    syncAll(ls)
    same(ls)
    expect(waiting(a.db) + waiting(b.db)).toBe(0) // what came from others is not sent again
  })

  it('both edit the same patient offline: different fields are both kept, the same field takes the newest', () => {
    const ls = laptops(2)
    const [a, b] = ls
    updatePatient(a.db, user, 1, { full_name: 'Mona', phone: '01099999999' } as never)
    updatePatient(b.db, user, 1, { full_name: 'Mona', phone: '01011112222', address: 'Cairo', gender: 'female' } as never)
    updatePatient(b.db, user, 1, { full_name: 'Mona B', phone: '01011112222', address: 'Cairo', gender: 'female' } as never)
    syncAll(ls)
    same(ls)
    expect(a.db.prepare('SELECT full_name, phone, address FROM patients WHERE id = 1').get()).toEqual({ full_name: 'Mona B', phone: '01099999999', address: 'Cairo' })
  })

  it('both sell the last box offline: both sales are kept and the minus is shown', () => {
    const ls = laptops(2)
    for (const l of ls) sale(l.db, 1, [filler(8)], 100)
    syncAll(ls)
    same(ls)
    expect(stock(ls[0].db)).toBe(-8)
    expect(attention(ls[1].db).minus).toEqual([{ product_id: 1, product: 'Filler', unit: 'ml', qty: -8 }])
  })

  it('both take the rest of a payment offline: shown as overpaid, nothing is invented', () => {
    const ls = laptops(2)
    const id = sale(ls[0].db, 1, [custom], 60)
    syncAll(ls)
    for (const l of ls) addPayment(l.db, user, id, 40, 'cash')
    syncAll(ls)
    same(ls)
    expect(attention(ls[0].db).overpaid).toMatchObject([{ number: 'A-1', over: 40, patient: 'Mona' }])
  })

  it('both void the same invoice offline: void once, stock back once, first reason kept', () => {
    const ls = laptops(2)
    const id = sale(ls[0].db, 1, [filler(1.5)])
    syncAll(ls)
    voidInvoice(ls[0].db, user, id, 'first')
    voidInvoice(ls[1].db, user, id, 'second')
    syncAll(ls)
    same(ls)
    expect([stock(ls[0].db), getInvoice(ls[1].db, id).status]).toEqual([8, 'void'])
    expect((ls[0].db.prepare('SELECT void_reason AS r FROM invoices WHERE id = ?').get(id) as { r: string }).r).toBe('first')
  })

  it('a payment made offline on an invoice that was voided meanwhile does not bring it back', () => {
    const ls = laptops(2)
    const id = sale(ls[0].db, 1, [custom])
    syncAll(ls)
    voidInvoice(ls[0].db, user, id, 'x')
    addPayment(ls[1].db, user, id, 100, 'cash')
    ls[1].db.prepare("UPDATE invoices SET notes = 'late' WHERE id = ?").run(id)
    syncAll(ls)
    same(ls)
    expect(getInvoice(ls[1].db, id).status).toBe('void')
  })

  it('a patient deleted here but given an invoice there comes back; without one it stays deleted', () => {
    const ls = laptops(2)
    const [a, b] = ls
    const p2 = createPatient(a.db, user, { full_name: 'Second', phone: '01022222222' } as never)
    const p3 = createPatient(a.db, user, { full_name: 'Third', phone: '01033333333' } as never)
    syncAll(ls)
    deletePatient(a.db, user, p2)
    deletePatient(a.db, user, p3)
    sale(b.db, p2, [custom])
    syncAll(ls)
    same(ls)
    const names = (a.db.prepare('SELECT full_name AS n FROM patients ORDER BY id').all() as { n: string }[]).map((r) => r.n)
    expect(names).toEqual(['Mona', 'Second'])
  })

  it('a patient deleted here and edited later there stays', () => {
    const ls = laptops(2)
    const p = createPatient(ls[0].db, user, { full_name: 'Second', phone: '01022222222' } as never)
    syncAll(ls)
    deletePatient(ls[0].db, user, p)
    syncAll([ls[0]]) // nothing to exchange with
    updatePatient(ls[1].db, user, p, { full_name: 'Edited', phone: '01022222222' } as never)
    ls[1].db.prepare("UPDATE patients SET address = 'x' WHERE id = ?").run(p)
    const ops = take(ls[1].db)
    for (const o of ops) if (o.t === 'patients') o.h = '0' + String(Date.now() + 60_000).padStart(14, '0') + o.h.slice(15)
    applyOps(ls[0].db, ops)
    expect((ls[0].db.prepare('SELECT full_name AS n FROM patients WHERE id = ?').get(p) as { n: string } | undefined)?.n).toBe('Edited')
  })

  it('the same username made on two laptops: the later one gets a suffix, on both', () => {
    const ls = laptops(2)
    ls.forEach((l, i) => l.db.prepare("INSERT INTO users(id, username, display_name, role, created_at) VALUES (?, 'nour', ?, 'staff', 'x')").run(i * BLOCK + 50, 'N' + i))
    syncAll(ls)
    const names = (db: DB): string[] => (db.prepare("SELECT username AS u FROM users WHERE display_name LIKE 'N%' ORDER BY id").all() as { u: string }[]).map((r) => r.u)
    expect(names(ls[0].db)).toEqual(['nour', 'nour-2'])
    expect(names(ls[1].db)).toEqual(['nour', 'nour-2'])
  })

  it('refuses anything that is not a change it knows, and then applies none of it', () => {
    const [{ db }] = laptops(1)
    const good: Op = { t: 'patients', r: '1', o: 'u', h: '999999999999999-00000-0002', d: { full_name: 'Hacked' } }
    for (const bad of [
      { ...good, t: 'device' }, { ...good, t: 'sqlite_master' }, { ...good, r: '1; DROP TABLE patients' }, { ...good, d: { 'full_name = 1 --': 'x' } },
      { ...good, d: { nope: 1 } }, { ...good, h: 'x' }, { ...good, o: 'z' }, { ...good, d: { full_name: { a: 1 } } }, { ...good, t: 'batches', d: { qty_remaining: 99 } }, null
    ]) expect(() => applyOps(db, [good, bad as Op])).toThrow()
    expect((db.prepare('SELECT full_name AS n FROM patients WHERE id = 1').get() as { n: string }).n).toBe('Mona')
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
  })

  it("another laptop's own settings are ignored", () => {
    const [{ db }] = laptops(1)
    const dirBefore = getSettings(db).backupDir
    applyOps(db, [{ t: 'settings', r: 'backupDir', o: 'i', h: '999999999999999-00000-0002', d: { value: '"Z:/"' } }])
    expect(getSettings(db).backupDir).toBe(dirBefore)
  })
})

/** Repeatable randomness. */
function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A test that blocks for a minute makes the runner fail even when it passes (GitHub's machines are slow). */
const breathe = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('many random offline actions', () => {
  // FUZZ=100 runs seeds 1..100
  for (const seed of Array.from({ length: Number(process.env.FUZZ ?? 6) }, (_, i) => i + 1)) {
    it(`3 laptops end up identical (seed ${seed})`, async () => {
      const rand = rng(seed)
      const pick = <T>(a: T[]): T => a[Math.floor(rand() * a.length)]
      const ls = laptops(3)
      const inbox: Op[][][] = ls.map(() => [])
      const ids = (db: DB, t: string, w = '1=1'): number[] => (db.prepare(`SELECT id FROM ${t} WHERE ${w}`).all() as { id: number }[]).map((r) => r.id)
      const action = (db: DB): void => {
        const pts = ids(db, 'patients'), inv = ids(db, 'invoices', "status = 'active'"), prods = ids(db, 'products')
        const r = rand()
        if (r < 0.25) sale(db, pick(pts), rand() < 0.6 ? [{ kind: 'product', productId: pick(prods), qty: Math.ceil(rand() * 30) / 10, unitPrice: 100 }, custom] : [custom], Math.floor(rand() * 100))
        else if (r < 0.35) createPatient(db, user, { full_name: 'P' + Math.floor(rand() * 1e6), phone: '0101' + Math.floor(1e6 + rand() * 8e6) } as never)
        else if (r < 0.47) updatePatient(db, user, pick(pts), { full_name: 'E' + Math.floor(rand() * 1e6), phone: '01011112222', address: rand() < 0.5 ? 'A' + Math.floor(rand() * 99) : '', gender: pick(['male', 'female']) } as never)
        else if (r < 0.55) deletePatient(db, user, pick(pts))
        else if (r < 0.65) addPayment(db, user, pick(inv), 1 + Math.floor(rand() * 50), 'cash')
        else if (r < 0.7) voidInvoice(db, user, pick(inv), 'r' + Math.floor(rand() * 99))
        else if (r < 0.76) receiveStock(db, user, { productId: pick(prods), boxes: 1 + Math.floor(rand() * 3) } as never)
        else if (r < 0.8) openBox(db, user, pick(ids(db, 'batches', "status = 'sealed'")))
        else if (r < 0.83) discardBatch(db, user, pick(ids(db, 'batches', "status IN ('sealed','opened')")), 'x')
        else if (r < 0.87) adjustBatch(db, user, pick(ids(db, 'batches')), Math.floor(rand() * 20) / 10, 'c')
        else if (r < 0.9) createProduct(db, user, { name: 'X' + Math.floor(rand() * 999), unit: 'ml', units_per_box: 2, sell_price: 5, cost_price: 1 } as never)
        else if (r < 0.93) { const id = pick(prods); updateProduct(db, user, id, { ...getProduct(db, id), sell_price: Math.floor(rand() * 500), units_per_box: pick([2, 3]), resizeSealed: rand() < 0.4 } as never) }
        else if (r < 0.96) { const ap = ids(db, 'appointments'); rand() < 0.6 || !ap.length ? saveAppointment(db, user, { patient_id: pick(pts), start_at: '2026-12-01 10:00', duration_min: 30, type: 't', status: 'scheduled', notes: '' } as never) : deleteAppointment(db, user, pick(ap)) }
        else if (r < 0.97) moveBoxes(db, user, { ids: [pick(ids(db, 'batches', "status IN ('sealed','opened')"))], to: pick(listBranches(db)).id })
        else if (r < 0.973) addToBranch(db, user, { branchId: pick(listBranches(db)).id, productIds: [pick(prods)] })
        else if (r < 0.978) rand() < 0.7 ? saveBranch(db, user, { id: rand() < 0.3 ? pick(listBranches(db)).id : undefined, name: 'B' + Math.floor(rand() * 99) }) : deleteBranch(db, user, pick(listBranches(db)).id)
        else if (r < 0.985) rand() < 0.6 ? saveService(db, user, { name: 'S' + Math.floor(rand() * 99), price: 10 }) : deleteService(db, user, pick(ids(db, 'services')))
        else saveSettings(db, { receiptFooter: 'f' + Math.floor(rand() * 99) })
      }
      let done = 0
      for (let i = 0; i < 700; i++) {
        if (i % 10 === 0) await breathe()
        const k = Math.floor(rand() * 3)
        try {
          action(ls[k].db)
          done++
        } catch (e) {
          if (!/^(insufficient_stock|payment_exceeds|insufficient_branch|patient_has_invoices|batch_|branch_|invoice_void|patient_not_found|invoice_not_found|product_not_found|service_not_found)/.test((e as Error).message) && !/toString|undefined/.test((e as Error).message)) throw e
        }
        if (rand() < 0.06) {
          const ops = take(ls[k].db)
          if (ops.length) inbox.forEach((b, j) => j !== k && b.push(ops))
        }
        if (rand() < 0.06) {
          // Late, shuffled, and sometimes twice.
          const box = inbox[k].splice(0)
          if (rand() < 0.5) box.sort(() => rand() - 0.5)
          for (const ops of box) {
            applyOps(ls[k].db, ops)
            if (rand() < 0.2) applyOps(ls[k].db, ops)
            await breathe()
          }
        }
      }
      expect(done).toBeGreaterThan(400)
      ls.forEach((l, k) => { const ops = take(l.db); inbox.forEach((b, j) => j !== k && b.push(ops)) })
      for (const [k, l] of ls.entries()) {
        for (const ops of inbox[k].sort(() => rand() - 0.5)) {
          applyOps(l.db, ops)
          await breathe()
        }
      }
      same(ls)
      for (const { db } of ls) {
        await breathe()
        expect(db.pragma('foreign_key_check')).toEqual([])
        expect((db.prepare('SELECT count(*) AS c FROM sync_early').get() as { c: number }).c).toBe(0)
        expect((db.prepare('SELECT count(*) AS c FROM (SELECT letter, number FROM invoices GROUP BY letter, number HAVING count(*) > 1)').get() as { c: number }).c).toBe(0)
        // Recalculating every box from its movements changes nothing.
        const before = shared(db).batches
        for (const b of ids(db, 'batches')) {
          recalcBatch(db, String(b))
          await breathe()
        }
        expect(shared(db).batches).toEqual(before)
        expect(listBatches(db, 1).length).toBeGreaterThan(0)
      }
    }, 600_000)
  }
})
