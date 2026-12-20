import { NO } from '../numbers'
import { ID, RETURN_IDS } from '../ids'
import type {
  Batch,
  Branch,
  Product,
  ProductInput,
  ProductWithStock,
  ReceiveStockInput,
  Service,
  SessionUser,
  StockMovement
} from '@shared/types'
import { canStock } from '@shared/access'
import type { DB } from '../db'
import { AppError, assert } from '../errors'
import { audit } from '../audit'
import { addNotice } from './notices'
import { nowLocal, num, round2, todayLocal, trimOrNull } from '../util'

/** Products with their stock, everywhere or in one branch. */
const stockSql = (branchId?: number | null): string => {
  const here = branchId == null ? '' : ` AND b.branch_id = ${Math.trunc(num(branchId))}`
  return `
  SELECT p.*,
    COALESCE((SELECT SUM(qty_remaining) FROM batches b WHERE b.product_id = p.id${here} AND (b.status IN ('sealed','opened') OR b.qty_remaining < 0)), 0) AS stock,
    -- What a sale can really take (the same boxes consumeStock takes): open or sealed, not expired, something left.
    COALESCE((SELECT SUM(qty_remaining) FROM batches b WHERE b.product_id = p.id${here} AND b.qty_remaining > 0 AND b.status IN ('sealed','opened')
      AND (b.expiry_date IS NULL OR b.expiry_date >= date('now','localtime'))), 0) AS usable,
    (SELECT count(*) FROM batches b WHERE b.product_id = p.id${here} AND b.status = 'sealed') AS sealed_boxes,
    (SELECT count(*) FROM batches b WHERE b.product_id = p.id${here} AND b.status = 'opened') AS opened_boxes,
    (SELECT MIN(expiry_date) FROM batches b WHERE b.product_id = p.id${here} AND b.status IN ('sealed','opened') AND b.expiry_date IS NOT NULL) AS next_expiry
  FROM products p`
}

export function listProducts(db: DB, opts: { includeInactive?: boolean; branchId?: number | null } = {}): ProductWithStock[] {
  const rows = db
    .prepare(`${stockSql(opts.branchId)} ${opts.includeInactive ? '' : 'WHERE p.active = 1'} ORDER BY p.category, p.name`)
    .all() as ProductWithStock[]
  const parts = db
    .prepare(
      `SELECT product_id, branch_id, ROUND(SUM(qty_remaining), 2) AS stock,
       ROUND(SUM(CASE WHEN qty_remaining > 0 AND status IN ('sealed','opened')
         AND (expiry_date IS NULL OR expiry_date >= date('now','localtime')) THEN qty_remaining ELSE 0 END), 2) AS usable
       FROM batches
       WHERE status IN ('sealed','opened') OR qty_remaining < 0 GROUP BY product_id, branch_id ORDER BY branch_id`
    )
    .all() as { product_id: number; branch_id: number; stock: number; usable: number }[]
  const at = new Map<number, ProductWithStock['branches']>()
  // Kept in a branch: chosen for it, or it has boxes there anyway (moved by another laptop).
  const kept = new Map<number, Set<number>>()
  const keep = (product: number, branch: number): void => void (kept.get(product) ?? kept.set(product, new Set()).get(product)!).add(branch)
  for (const x of db.prepare('SELECT id FROM products WHERE in_main = 1').all() as { id: number }[]) keep(x.id, MAIN_BRANCH)
  for (const x of db.prepare('SELECT product_id, branch_id FROM product_branches WHERE active = 1').all() as { product_id: number; branch_id: number }[]) keep(x.product_id, x.branch_id)
  for (const { product_id, ...x } of parts) {
    keep(product_id, x.branch_id)
    if (x.stock !== 0) at.set(product_id, [...(at.get(product_id) ?? []), { ...x, usable: round2(x.usable) }])
  }
  for (const r of rows) {
    r.stock = round2(r.stock)
    r.usable = round2(r.usable)
    r.branches = at.get(r.id) ?? []
    r.branch_ids = [...(kept.get(r.id) ?? [])]
  }
  const here = opts.branchId
  return here == null ? rows : rows.filter((r) => r.branch_ids.includes(Number(here)))
}

export function lowStock(db: DB): ProductWithStock[] {
  return listProducts(db).filter((p) => p.min_stock_alert > 0 && p.stock <= p.min_stock_alert)
}

function cleanProduct(input: ProductInput): Omit<Product, 'id' | 'created_at'> {
  const name = trimOrNull(input.name)
  assert(name, 'name_required')
  const upb = num(input.units_per_box, 1)
  assert(upb > 0, 'invalid_quantity')
  const eod = input.expires_after_opening_days
  return {
    name,
    brand: trimOrNull(input.brand),
    category: trimOrNull(input.category),
    unit: trimOrNull(input.unit) ?? 'unit',
    units_per_box: upb,
    container: trimOrNull(input.container),
    bottles_per_box: trimOrNull(input.container) ? Math.max(1, Math.round(num(input.bottles_per_box, 1))) : 1,
    usual_qty: num(input.usual_qty) > 0 ? round2(num(input.usual_qty)) : null,
    sell_price: Math.max(0, num(input.sell_price)),
    cost_price: Math.max(0, num(input.cost_price)),
    min_stock_alert: Math.max(0, num(input.min_stock_alert)),
    expires_after_opening_days: eod === null || eod === undefined || String(eod) === '' ? null : Math.max(0, Math.round(num(eod))),
    barcode: trimOrNull(input.barcode),
    active: input.active === 0 ? 0 : 1
  }
}

export function createProduct(db: DB, user: SessionUser, input: ProductInput): number {
  const p = cleanProduct(input)
  return db.transaction(() => {
  const id = Number(
    db
      .prepare(
        `INSERT INTO products(id, name, brand, category, unit, units_per_box, bottles_per_box, container, usual_qty, sell_price, cost_price, min_stock_alert,
          expires_after_opening_days, barcode, active, created_at)
         VALUES (${ID('products')}, @name,@brand,@category,@unit,@units_per_box,@bottles_per_box,@container,@usual_qty,@sell_price,@cost_price,@min_stock_alert,
          @expires_after_opening_days,@barcode,@active,@created_at)`
      )
      .run({ ...p, created_at: nowLocal() }).lastInsertRowid
  )
  if (input.branchIds) setProductBranches(db, id, input.branchIds)
  audit(db, user, 'product_created', 'product', id, { name: p.name })
  return id
  })()
}

export function updateProduct(db: DB, user: SessionUser, id: number, input: ProductInput): void {
  const p = cleanProduct(input)
  db.transaction(() => {
  const r = db
    .prepare(
      `UPDATE products SET name=@name, brand=@brand, category=@category, unit=@unit, units_per_box=@units_per_box,
        bottles_per_box=@bottles_per_box, container=@container, usual_qty=@usual_qty,
        sell_price=@sell_price, cost_price=@cost_price, min_stock_alert=@min_stock_alert,
        expires_after_opening_days=@expires_after_opening_days, barcode=@barcode, active=@active WHERE id=@id`
    )
    .run({ ...p, id })
  assert(r.changes === 1, 'product_not_found')
  if (input.branchIds) setProductBranches(db, id, input.branchIds)
  // Boxes received with the wrong size: only full, sealed ones are changed, each with a stock movement.
  if (input.resizeSealed) {
    const boxes = db
      .prepare("SELECT * FROM batches WHERE product_id = ? AND status = 'sealed' AND qty_remaining = qty_total AND qty_total <> ?")
      .all(id, p.units_per_box) as Batch[]
    for (const b of boxes) {
      db.prepare('UPDATE batches SET qty_total = ?, qty_remaining = ? WHERE id = ?').run(p.units_per_box, p.units_per_box, b.id)
      move(db, { batchId: b.id, productId: id, type: 'adjust', qty: p.units_per_box - b.qty_remaining, userId: user.id })
    }
    audit(db, user, 'stock_adjusted', 'product', id, { boxes: boxes.length, to: p.units_per_box })
  }
  audit(db, user, 'product_updated', 'product', id)
  })()
}

export function getProduct(db: DB, id: number): Product {
  const p = db.prepare('SELECT * FROM products WHERE id = ?').get(id) as Product | undefined
  assert(p, 'product_not_found')
  return p
}

export function findByBarcode(db: DB, code: string): ProductWithStock | null {
  return (db.prepare(`${stockSql()} WHERE p.barcode = ? AND p.active = 1`).get(code.trim()) as ProductWithStock) ?? null
}

export function listBatches(db: DB, productId: number): Batch[] {
  return db
    .prepare(
      `SELECT b.*, u.display_name AS opened_by_name FROM batches b LEFT JOIN users u ON u.id = b.opened_by
       WHERE b.product_id = ?
       ORDER BY CASE b.status WHEN 'opened' THEN 0 WHEN 'sealed' THEN 1 ELSE 2 END,
                COALESCE(b.expiry_date, '9999-12-31'), b.id`
    )
    .all(productId) as Batch[]
}

function move(
  db: DB,
  m: { batchId: number | null; productId: number; type: string; qty: number; invoiceId?: number | null; patientId?: number | null; userId: number | null; note?: string | null; from?: number; to?: number }
): void {
  db.prepare(
    `INSERT INTO stock_movements(id, batch_id, product_id, type, qty, invoice_id, patient_id, user_id, note, from_branch, to_branch, at)
     VALUES (${ID('stock_movements')}, ?,?,?,?,?,?,?,?,?,?,?)`
  ).run(m.batchId, m.productId, m.type, round2(m.qty), m.invoiceId ?? null, m.patientId ?? null, m.userId, m.note ?? null, m.from ?? null, m.to ?? null, nowLocal())
}

/** Receive N sealed boxes of a product (one batch row per box, so each box can be opened separately). */
export function receiveStock(db: DB, user: SessionUser, input: ReceiveStockInput): number[] {
  const product = getProduct(db, input.productId)
  const boxes = Math.round(num(input.boxes))
  assert(boxes >= 1 && boxes <= 500, 'invalid_quantity')
  const units = num(input.unitsPerBox, product.units_per_box) || product.units_per_box
  assert(units > 0, 'invalid_quantity')
  const cost = Math.max(0, num(input.costPerBox, product.cost_price))
  const branch = activeBranch(db, input.branchId ?? MAIN_BRANCH)
  const ids: number[] = []
  db.transaction(() => {
    const stmt = db.prepare(
      `INSERT INTO batches(id, product_id, lot_number, expiry_date, supplier, received_at, cost, qty_total, qty_remaining, status, note, branch_id)
       VALUES (${ID('batches')}, ?,?,?,?,?,?,?,?,'sealed',?,?)`
    )
    for (let i = 0; i < boxes; i++) {
      const id = Number(
        stmt.run(
          product.id,
          trimOrNull(input.lotNumber),
          trimOrNull(input.expiryDate),
          trimOrNull(input.supplier),
          nowLocal(),
          cost,
          units,
          units,
          trimOrNull(input.note),
          branch.id
        ).lastInsertRowid
      )
      ids.push(id)
      if (i === 0) keepIn(db, product.id, branch.id, true)
      move(db, { batchId: id, productId: product.id, type: 'purchase', qty: units, userId: user.id, note: input.note })
    }
  })()
  audit(db, user, 'stock_received', 'product', product.id, { boxes, lot: input.lotNumber ?? null, ...(branch.name && { branch: branch.name }) })
  return ids
}

/** "Open a new box": a sealed box becomes the opened one stock is used from. */
export function openBox(db: DB, user: SessionUser, batchId: number): void {
  const b = db.prepare('SELECT * FROM batches WHERE id = ?').get(batchId) as Batch | undefined
  assert(b, 'batch_not_found')
  assert(b.status === 'sealed', 'batch_not_sealed')
  db.transaction(() => {
    db.prepare("UPDATE batches SET status = 'opened', opened_at = ?, opened_by = ? WHERE id = ?").run(nowLocal(), user.id, batchId)
    move(db, { batchId, productId: b.product_id, type: 'open_box', qty: 0, userId: user.id })
    addNotice(db, user, b.product_id, 'box_opened', { remaining: b.qty_remaining })
  })()
  audit(db, user, 'box_opened', 'batch', batchId, { lot: b.lot_number })
}

/** Throw away what is left in a box (expired, damaged...). */
export function discardBatch(db: DB, user: SessionUser, batchId: number, note: string): void {
  const b = db.prepare('SELECT * FROM batches WHERE id = ?').get(batchId) as Batch | undefined
  assert(b, 'batch_not_found')
  assert(b.status === 'sealed' || b.status === 'opened', 'batch_closed')
  db.transaction(() => {
    db.prepare("UPDATE batches SET status = 'discarded', qty_remaining = 0, closed_at = ?, note = COALESCE(?, note) WHERE id = ?").run(
      nowLocal(),
      trimOrNull(note),
      batchId
    )
    move(db, { batchId, productId: b.product_id, type: 'waste', qty: -b.qty_remaining, userId: user.id, note })
  })()
  audit(db, user, 'box_discarded', 'batch', batchId, { qty: b.qty_remaining, note })
}

/** Bring boxes to another branch. A box moves with what is left in it: the total stock doesn't change. */
export function moveBoxes(db: DB, user: SessionUser, input: { ids: number[]; to: number }): void {
  const to = activeBranch(db, input.to)
  const ids = [...new Set(input.ids ?? [])]
  assert(ids.length > 0 && ids.length <= 500, 'invalid_quantity')
  db.transaction(() => {
    const groups = new Map<string, { product: number; from: number; boxes: number }>()
    for (const id of ids) {
      const b = db.prepare('SELECT * FROM batches WHERE id = ?').get(id) as Batch | undefined
      assert(b, 'batch_not_found')
      assert(b.status === 'sealed' || b.status === 'opened', 'batch_closed')
      if (b.branch_id === to.id) continue
      db.prepare('UPDATE batches SET branch_id = ? WHERE id = ?').run(to.id, id)
      move(db, { batchId: id, productId: b.product_id, type: 'transfer', qty: 0, userId: user.id, from: b.branch_id, to: to.id })
      const k = `${b.product_id} ${b.branch_id}`
      groups.set(k, { product: b.product_id, from: b.branch_id, boxes: (groups.get(k)?.boxes ?? 0) + 1 })
    }
    const name = (id: number): string => (db.prepare('SELECT name FROM branches WHERE id = ?').get(id) as { name: string } | undefined)?.name ?? ''
    for (const g of groups.values()) keepIn(db, g.product, to.id, true)
    for (const g of groups.values()) audit(db, user, 'stock_moved', 'product', g.product, { boxes: g.boxes, ...(name(g.from) && { from: name(g.from) }), ...(to.name && { to: to.name }) })
  })()
}

/** Correct the remaining quantity of a box after a physical count. */
export function adjustBatch(db: DB, user: SessionUser, batchId: number, newQty: number, note: string): void {
  const b = db.prepare('SELECT * FROM batches WHERE id = ?').get(batchId) as Batch | undefined
  assert(b, 'batch_not_found')
  const q = round2(num(newQty, -1))
  assert(q >= 0, 'invalid_quantity')
  const diff = round2(q - b.qty_remaining)
  if (diff === 0) return
  assert(canStock(user, diff > 0 ? 'add' : 'remove'), 'forbidden')
  let status = b.status
  if (q === 0 && status === 'opened') status = 'finished'
  else if (q > 0 && status === 'finished') status = 'opened'
  db.transaction(() => {
    db.prepare('UPDATE batches SET qty_remaining = ?, qty_total = MAX(qty_total, ?), status = ?, closed_at = ? WHERE id = ?').run(
      q,
      q,
      status,
      status === 'finished' ? nowLocal() : null,
      batchId
    )
    move(db, { batchId, productId: b.product_id, type: 'adjust', qty: diff, userId: user.id, note })
  })()
  audit(db, user, 'stock_adjusted', 'batch', batchId, { from: b.qty_remaining, to: q, note })
}

export function listMovements(db: DB, productId: number, limit = 300): StockMovement[] {
  return db
    .prepare(
      `SELECT m.*, b.lot_number, u.display_name AS user_name, p.full_name AS patient_name, ${NO} AS invoice_number
       FROM stock_movements m
       LEFT JOIN batches b ON b.id = m.batch_id
       LEFT JOIN users u ON u.id = m.user_id
       LEFT JOIN patients p ON p.id = m.patient_id
       LEFT JOIN invoices i ON i.id = m.invoice_id
       WHERE m.product_id = ? AND m.type <> 'baseline' ORDER BY m.at DESC, m.id DESC LIMIT ?`
    )
    .all(productId, limit) as StockMovement[]
}

export interface Allocation {
  batchId: number
  lotNumber: string | null
  qty: number
}

/**
 * Take `qty` units of a product: first from the opened box(es), then automatically open the
 * sealed box with the nearest expiry. Expired boxes are skipped. With a branch, only its boxes are used.
 * Must run inside a transaction.
 */
export function consumeStock(
  db: DB,
  user: SessionUser,
  productId: number,
  qty: number,
  ctx: { invoiceId: number; patientId: number; branchId?: number | null }
): Allocation[] {
  const product = getProduct(db, productId)
  const today = todayLocal()
  const everywhere = db
    .prepare(
      `SELECT * FROM batches WHERE product_id = ? AND status IN ('opened','sealed') AND qty_remaining > 0
         AND (expiry_date IS NULL OR expiry_date >= ?)
       ORDER BY CASE status WHEN 'opened' THEN 0 ELSE 1 END, opened_at, COALESCE(expiry_date, '9999-12-31'), id`
    )
    .all(productId, today) as Batch[]
  const batches = ctx.branchId == null ? everywhere : everywhere.filter((b) => b.branch_id === ctx.branchId)
  const sum = (list: Batch[]): number => round2(list.reduce((s, b) => s + b.qty_remaining, 0))
  const available = sum(batches)
  // The low-stock alerts count every branch.
  const all = sum(everywhere)
  if (available + 1e-9 < qty) {
    if (all > available) throw new AppError('insufficient_branch', { product: product.name, available, other: round2(all - available), unit: product.unit })
    throw new AppError('insufficient_stock', { product: product.name, available, unit: product.unit })
  }
  let left = round2(qty)
  const out: Allocation[] = []
  for (const b of batches) {
    if (left <= 0) break
    const take = round2(Math.min(left, b.qty_remaining))
    const remaining = round2(b.qty_remaining - take)
    if (b.status === 'sealed') {
      db.prepare("UPDATE batches SET status = 'opened', opened_at = ?, opened_by = ? WHERE id = ?").run(nowLocal(), user.id, b.id)
      move(db, { batchId: b.id, productId, type: 'open_box', qty: 0, userId: user.id, note: 'auto' })
      addNotice(db, user, productId, 'box_opened', { remaining: b.qty_remaining, invoiceId: ctx.invoiceId })
    }
    db.prepare('UPDATE batches SET qty_remaining = ?, status = ?, closed_at = ? WHERE id = ?').run(
      remaining,
      remaining === 0 ? 'finished' : 'opened',
      remaining === 0 ? nowLocal() : null,
      b.id
    )
    move(db, { batchId: b.id, productId, type: 'use', qty: -take, invoiceId: ctx.invoiceId, patientId: ctx.patientId, userId: user.id })
    // A box with several bottles: tell when this sale starts another bottle.
    const n = product.bottles_per_box
    if (n > 1 && remaining > 0) {
      const started = (rest: number): number => Math.ceil(((b.qty_total - rest) * n) / b.qty_total - 1e-9)
      if (started(remaining) > started(b.qty_remaining)) {
        addNotice(db, user, productId, 'bottle_opened', { nth: started(remaining), of: n, remaining, invoiceId: ctx.invoiceId })
      }
    }
    if (remaining === 0) addNotice(db, user, productId, 'box_finished', { remaining: 0, invoiceId: ctx.invoiceId })
    out.push({ batchId: b.id, lotNumber: b.lot_number, qty: take })
    left = round2(left - take)
  }
  const after = round2(all - qty)
  const min = product.min_stock_alert
  if (after <= 0) addNotice(db, user, productId, 'out_of_stock', { remaining: 0, invoiceId: ctx.invoiceId })
  else if (min > 0 && after <= min && all > min) addNotice(db, user, productId, 'low_stock', { remaining: after, invoiceId: ctx.invoiceId })
  return out
}

/** Put stock back into its box (used when an invoice is voided). */
export function returnStock(db: DB, user: SessionUser, batchId: number, qty: number, invoiceId: number, itemId: number): void {
  const b = db.prepare('SELECT * FROM batches WHERE id = ?').get(batchId) as Batch | undefined
  if (!b) return
  const status = b.status === 'finished' ? 'opened' : b.status
  db.prepare('UPDATE batches SET qty_remaining = qty_remaining + ?, status = ?, closed_at = NULL WHERE id = ?').run(
    qty,
    status === 'discarded' ? 'discarded' : status,
    batchId
  )
  // Its id comes from the invoice line: voiding the same invoice on two laptops returns the stock once.
  db.prepare(
    `INSERT INTO stock_movements(id, batch_id, product_id, type, qty, invoice_id, patient_id, user_id, note, at) VALUES (?,?,?,'void_return',?,?,NULL,?,NULL,?)`
  ).run(RETURN_IDS + itemId, batchId, b.product_id, round2(qty), invoiceId, user.id, nowLocal())
}

/** SQL: where a box is, when the clinic has more than one branch ('' = the main one, not named yet). */
const BRANCH_NAME = '(SELECT br.name FROM branches br WHERE br.id = b.branch_id AND (SELECT count(*) FROM branches WHERE active = 1) > 1)'

export function expiringBatches(db: DB, days = 60): (Batch & { product_name: string; unit: string; branch_name: string | null })[] {
  const limit = new Date()
  limit.setDate(limit.getDate() + days)
  return db
    .prepare(
      `SELECT b.*, p.name AS product_name, p.unit, ${BRANCH_NAME} AS branch_name FROM batches b JOIN products p ON p.id = b.product_id
       WHERE b.status IN ('sealed','opened') AND b.qty_remaining > 0 AND b.expiry_date IS NOT NULL AND b.expiry_date <= ?
       ORDER BY b.expiry_date`
    )
    .all(todayLocal(limit)) as (Batch & { product_name: string; unit: string; branch_name: string | null })[]
}

/** Opened boxes that must be used within N days of opening (e.g. reconstituted Botox). */
export function openedExpiring(db: DB, withinDays = 7): (Batch & { product_name: string; unit: string; open_expiry: string; branch_name: string | null })[] {
  const limit = new Date()
  limit.setDate(limit.getDate() + withinDays)
  return db
    .prepare(
      `SELECT * FROM (
         SELECT b.*, p.name AS product_name, p.unit, ${BRANCH_NAME} AS branch_name,
           date(b.opened_at, '+' || p.expires_after_opening_days || ' days') AS open_expiry
         FROM batches b JOIN products p ON p.id = b.product_id
         WHERE b.status = 'opened' AND b.qty_remaining > 0 AND p.expires_after_opening_days IS NOT NULL
       ) WHERE open_expiry <= ? ORDER BY open_expiry`
    )
    .all(todayLocal(limit)) as (Batch & { product_name: string; unit: string; open_expiry: string; branch_name: string | null })[]
}

// ---------- Branches (places where stock is kept) ----------

/** The branch every clinic starts with: the same row on every laptop. It can be renamed, not removed. */
export const MAIN_BRANCH = 1

/** The branches in use, the main one first. A removed one comes back while it holds boxes (another laptop moved them there). */
export function listBranches(db: DB): Branch[] {
  return db
    .prepare(
      `SELECT * FROM (SELECT br.*, (SELECT count(*) FROM batches b WHERE b.branch_id = br.id AND b.status IN ('sealed','opened')) AS boxes FROM branches br)
       WHERE active = 1 OR boxes > 0 ORDER BY id <> ${MAIN_BRANCH}, created_at, id`
    )
    .all() as Branch[]
}

export function activeBranch(db: DB, id: number): Branch {
  const b = listBranches(db).find((x) => x.id === Number(id))
  assert(b, 'branch_not_found')
  return b
}

export function saveBranch(db: DB, user: SessionUser, input: { id?: number; name: string }): number {
  const name = trimOrNull(input.name)?.slice(0, 40)
  assert(name, 'name_required')
  const twin = (db.prepare('SELECT id, name, active FROM branches WHERE id IS NOT ?').all(input.id ?? null) as Branch[]).filter((b) => b.name.toLowerCase() === name.toLowerCase())
  assert(!twin.some((b) => b.active), 'branch_exists')
  if (input.id) {
    const r = db.prepare('UPDATE branches SET name = ?, active = 1 WHERE id = ?').run(name, input.id)
    assert(r.changes === 1, 'branch_not_found')
    audit(db, user, 'branch_updated', 'branch', input.id, { name })
    return input.id
  }
  // The name of a removed branch: it is the same place, so it comes back.
  if (twin[0]) db.prepare('UPDATE branches SET active = 1 WHERE id = ?').run(twin[0].id)
  const id = twin[0]?.id ?? Number(db.prepare(`INSERT INTO branches(id, name, created_at) VALUES (${ID('branches')},?,?)`).run(name, nowLocal()).lastInsertRowid)
  audit(db, user, 'branch_created', 'branch', id, { name })
  return id
}

/** Is this product kept in this branch? Nothing is written when it already is as asked. */
function keepIn(db: DB, productId: number, branchId: number, yes: boolean): void {
  if (branchId === MAIN_BRANCH) {
    db.prepare('UPDATE products SET in_main = ? WHERE id = ? AND in_main <> ?').run(yes ? 1 : 0, productId, yes ? 1 : 0)
    return
  }
  const rows = db.prepare('SELECT id, active FROM product_branches WHERE product_id = ? AND branch_id = ? ORDER BY id').all(productId, branchId) as { id: number; active: number }[]
  if (!yes) db.prepare('UPDATE product_branches SET active = 0 WHERE product_id = ? AND branch_id = ? AND active = 1').run(productId, branchId)
  else if (rows.some((r) => r.active)) return
  else if (rows[0]) db.prepare('UPDATE product_branches SET active = 1 WHERE id = ?').run(rows[0].id)
  else db.prepare(`INSERT INTO product_branches(id, product_id, branch_id) VALUES (${ID('product_branches')},?,?)`).run(productId, branchId)
}

function setProductBranches(db: DB, productId: number, ids: number[]): void {
  const list = listBranches(db)
  assert(list.some((b) => ids.includes(b.id)), 'branch_needed')
  for (const b of list) keepIn(db, productId, b.id, ids.includes(b.id))
}

/** Products the clinic already has are now kept in this branch too (without stock: that comes with the boxes). */
export function addToBranch(db: DB, user: SessionUser, input: { branchId: number; productIds: number[] }): void {
  const b = activeBranch(db, input.branchId)
  const ids = [...new Set(input.productIds ?? [])]
  assert(ids.length > 0, 'no_items')
  db.transaction(() => {
    for (const id of ids) keepIn(db, getProduct(db, id).id, b.id, true)
    audit(db, user, 'branch_products_added', 'branch', b.id, { count: ids.length })
  })()
}

/** Remove an empty branch. Its row stays, so old movements keep its name. */
export function deleteBranch(db: DB, user: SessionUser, id: number): void {
  const b = activeBranch(db, id)
  assert(b.id !== MAIN_BRANCH, 'branch_main')
  assert(b.boxes === 0, 'branch_not_empty')
  db.prepare('UPDATE branches SET active = 0 WHERE id = ?').run(b.id)
  audit(db, user, 'branch_deleted', 'branch', b.id, { name: b.name })
}

// ---------- Services (procedures catalog) ----------

/** Delete a service from the catalog. Past invoices keep their own copy of the name and price. */
export function deleteService(db: DB, user: SessionUser, id: number): void {
  const s = db.prepare('SELECT name FROM services WHERE id = ?').get(id) as { name: string } | undefined
  assert(s, 'service_not_found')
  db.transaction(() => {
    db.prepare('UPDATE invoice_items SET service_id = NULL WHERE service_id = ?').run(id)
    db.prepare('DELETE FROM services WHERE id = ?').run(id)
  })()
  audit(db, user, 'service_deleted', 'service', id, { name: s.name })
}

export function listServices(db: DB, includeInactive = false): Service[] {
  return db.prepare(`SELECT * FROM services ${includeInactive ? '' : 'WHERE active = 1'} ORDER BY name`).all() as Service[]
}

export function saveService(db: DB, user: SessionUser, s: Partial<Service> & { name: string; price: number }): number {
  const name = trimOrNull(s.name)
  assert(name, 'name_required')
  const price = Math.max(0, num(s.price))
  const active = s.active === 0 ? 0 : 1
  if (s.id) {
    db.prepare('UPDATE services SET name = ?, price = ?, active = ? WHERE id = ?').run(name, price, active, s.id)
    audit(db, user, 'service_updated', 'service', s.id)
    return s.id
  }
  const id = Number(db.prepare(`INSERT INTO services(id, name, price, active) VALUES (${ID('services')},?,?,?)`).run(name, price, active).lastInsertRowid)
  audit(db, user, 'service_created', 'service', id)
  return id
}
