import { NO } from '../numbers'
import { ID, RETURN_IDS } from '../ids'
import type {
  Batch,
  Product,
  ProductInput,
  ProductWithStock,
  ReceiveStockInput,
  Service,
  SessionUser,
  StockMovement
} from '@shared/types'
import type { DB } from '../db'
import { AppError, assert } from '../errors'
import { audit } from '../audit'
import { addNotice } from './notices'
import { nowLocal, num, round2, todayLocal, trimOrNull } from '../util'

const STOCK_SQL = `
  SELECT p.*,
    COALESCE((SELECT SUM(qty_remaining) FROM batches b WHERE b.product_id = p.id AND (b.status IN ('sealed','opened') OR b.qty_remaining < 0)), 0) AS stock,
    COALESCE((SELECT SUM(qty_remaining) FROM batches b WHERE b.product_id = p.id AND (b.qty_remaining < 0 OR (b.status IN ('sealed','opened')
      AND (b.expiry_date IS NULL OR b.expiry_date >= date('now','localtime'))))), 0) AS usable,
    (SELECT count(*) FROM batches b WHERE b.product_id = p.id AND b.status = 'sealed') AS sealed_boxes,
    (SELECT count(*) FROM batches b WHERE b.product_id = p.id AND b.status = 'opened') AS opened_boxes,
    (SELECT MIN(expiry_date) FROM batches b WHERE b.product_id = p.id AND b.status IN ('sealed','opened') AND b.expiry_date IS NOT NULL) AS next_expiry
  FROM products p`

export function listProducts(db: DB, opts: { includeInactive?: boolean } = {}): ProductWithStock[] {
  const rows = db
    .prepare(`${STOCK_SQL} ${opts.includeInactive ? '' : 'WHERE p.active = 1'} ORDER BY p.category, p.name`)
    .all() as ProductWithStock[]
  for (const r of rows) {
    r.stock = round2(r.stock)
    r.usable = round2(r.usable)
  }
  return rows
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
  audit(db, user, 'product_created', 'product', id, { name: p.name })
  return id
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
  return (db.prepare(`${STOCK_SQL} WHERE p.barcode = ? AND p.active = 1`).get(code.trim()) as ProductWithStock) ?? null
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
  m: { batchId: number | null; productId: number; type: string; qty: number; invoiceId?: number | null; patientId?: number | null; userId: number | null; note?: string | null }
): void {
  db.prepare(
    `INSERT INTO stock_movements(id, batch_id, product_id, type, qty, invoice_id, patient_id, user_id, note, at)
     VALUES (${ID('stock_movements')}, ?,?,?,?,?,?,?,?,?)`
  ).run(m.batchId, m.productId, m.type, round2(m.qty), m.invoiceId ?? null, m.patientId ?? null, m.userId, m.note ?? null, nowLocal())
}

/** Receive N sealed boxes of a product (one batch row per box, so each box can be opened separately). */
export function receiveStock(db: DB, user: SessionUser, input: ReceiveStockInput): number[] {
  const product = getProduct(db, input.productId)
  const boxes = Math.round(num(input.boxes))
  assert(boxes >= 1 && boxes <= 500, 'invalid_quantity')
  const units = num(input.unitsPerBox, product.units_per_box) || product.units_per_box
  assert(units > 0, 'invalid_quantity')
  const cost = Math.max(0, num(input.costPerBox, product.cost_price))
  const ids: number[] = []
  db.transaction(() => {
    const stmt = db.prepare(
      `INSERT INTO batches(id, product_id, lot_number, expiry_date, supplier, received_at, cost, qty_total, qty_remaining, status, note)
       VALUES (${ID('batches')}, ?,?,?,?,?,?,?,?,'sealed',?)`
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
          trimOrNull(input.note)
        ).lastInsertRowid
      )
      ids.push(id)
      move(db, { batchId: id, productId: product.id, type: 'purchase', qty: units, userId: user.id, note: input.note })
    }
  })()
  audit(db, user, 'stock_received', 'product', product.id, { boxes, lot: input.lotNumber ?? null })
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

/** Correct the remaining quantity of a box after a physical count. */
export function adjustBatch(db: DB, user: SessionUser, batchId: number, newQty: number, note: string): void {
  const b = db.prepare('SELECT * FROM batches WHERE id = ?').get(batchId) as Batch | undefined
  assert(b, 'batch_not_found')
  const q = round2(num(newQty, -1))
  assert(q >= 0, 'invalid_quantity')
  const diff = round2(q - b.qty_remaining)
  if (diff === 0) return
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
 * sealed box with the nearest expiry. Expired boxes are skipped. Must run inside a transaction.
 */
export function consumeStock(
  db: DB,
  user: SessionUser,
  productId: number,
  qty: number,
  ctx: { invoiceId: number; patientId: number }
): Allocation[] {
  const product = getProduct(db, productId)
  const today = todayLocal()
  const batches = db
    .prepare(
      `SELECT * FROM batches WHERE product_id = ? AND status IN ('opened','sealed') AND qty_remaining > 0
         AND (expiry_date IS NULL OR expiry_date >= ?)
       ORDER BY CASE status WHEN 'opened' THEN 0 ELSE 1 END, opened_at, COALESCE(expiry_date, '9999-12-31'), id`
    )
    .all(productId, today) as Batch[]
  const available = round2(batches.reduce((s, b) => s + b.qty_remaining, 0))
  if (available + 1e-9 < qty) {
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
  const after = round2(available - qty)
  const min = product.min_stock_alert
  if (after <= 0) addNotice(db, user, productId, 'out_of_stock', { remaining: 0, invoiceId: ctx.invoiceId })
  else if (min > 0 && after <= min && available > min) addNotice(db, user, productId, 'low_stock', { remaining: after, invoiceId: ctx.invoiceId })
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

export function expiringBatches(db: DB, days = 60): (Batch & { product_name: string; unit: string })[] {
  const limit = new Date()
  limit.setDate(limit.getDate() + days)
  return db
    .prepare(
      `SELECT b.*, p.name AS product_name, p.unit FROM batches b JOIN products p ON p.id = b.product_id
       WHERE b.status IN ('sealed','opened') AND b.qty_remaining > 0 AND b.expiry_date IS NOT NULL AND b.expiry_date <= ?
       ORDER BY b.expiry_date`
    )
    .all(todayLocal(limit)) as (Batch & { product_name: string; unit: string })[]
}

/** Opened boxes that must be used within N days of opening (e.g. reconstituted Botox). */
export function openedExpiring(db: DB, withinDays = 7): (Batch & { product_name: string; unit: string; open_expiry: string })[] {
  const limit = new Date()
  limit.setDate(limit.getDate() + withinDays)
  return db
    .prepare(
      `SELECT * FROM (
         SELECT b.*, p.name AS product_name, p.unit,
           date(b.opened_at, '+' || p.expires_after_opening_days || ' days') AS open_expiry
         FROM batches b JOIN products p ON p.id = b.product_id
         WHERE b.status = 'opened' AND b.qty_remaining > 0 AND p.expires_after_opening_days IS NOT NULL
       ) WHERE open_expiry <= ? ORDER BY open_expiry`
    )
    .all(todayLocal(limit)) as (Batch & { product_name: string; unit: string; open_expiry: string })[]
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
