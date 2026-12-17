import { ID } from '../ids'
import type {
  CreateInvoiceInput,
  Invoice,
  InvoiceDetail,
  InvoiceItem,
  Payment,
  PaymentMethod,
  Receipt,
  ReceiptListRow,
  SessionUser
} from '@shared/types'
import type { DB } from '../db'
import { AppError, assert } from '../errors'
import { audit } from '../audit'
import { nowLocal, num, round2, todayLocal, trimOrNull } from '../util'
import { baseCurrency } from './money'
import { activeBranch, consumeStock, getProduct, returnStock } from './inventory'
import { FILE_IS, NO, NO_IS, noParams } from '../numbers'
import { deviceLetter } from '../db'
import { getPatient, INVOICE_SELECT, patientBalance, withRemaining } from './patients'

const METHODS: PaymentMethod[] = ['cash', 'card', 'transfer', 'wallet', 'other']

function nextInvoiceNumber(db: DB, letter: string): number {
  const r = db.prepare('SELECT MAX(number) AS m FROM invoices WHERE letter = ?').get(letter) as { m: number | null }
  return (r.m ?? 0) + 1
}

/**
 * Save a visit / purchase in one transaction: invoice, line items, stock taken from the opened
 * box (auto-opening the next box when needed), and the first payment.
 * Returns the new invoice id and the first payment id (for the receipt).
 */
export function createInvoice(
  db: DB,
  user: SessionUser,
  input: CreateInvoiceInput
): { invoiceId: number; number: string; paymentId: number | null } {
  getPatient(db, input.patientId)
  assert(Array.isArray(input.items) && input.items.length > 0, 'no_items')
  const method = input.payment?.method ?? 'cash'
  assert(METHODS.includes(method), 'invalid_method')
  const branchId = input.branchId ? activeBranch(db, input.branchId).id : null

  // Sale currency: null = the clinic's main currency. Other currencies are kept as they are, never converted:
  // rate is 0 (older sales stored the exchange rate of the day).
  const currency = input.currency && /^[A-Z]{3}$/.test(input.currency) && input.currency !== baseCurrency(db) ? input.currency : null
  const rate = currency ? 0 : 1

  return db.transaction(() => {
    const letter = deviceLetter(db)
    const n = nextInvoiceNumber(db, letter)
    const number = `${letter}-${n}`
    const date = trimOrNull(input.date) ?? todayLocal()
    const invoiceId = Number(
      db
        .prepare(
          `INSERT INTO invoices(id, letter, number, patient_id, date, subtotal, discount, total, area_treated, doctor_notes,
            next_followup, notes, performed_by, currency, rate, status, created_by, created_at)
           VALUES (${ID('invoices')},?,?,?,?,0,0,0,?,?,?,?,?,?,?,'active',?,?)`
        )
        .run(
          letter,
          n,
          input.patientId,
          date,
          trimOrNull(input.areaTreated),
          trimOrNull(input.doctorNotes),
          trimOrNull(input.nextFollowup),
          trimOrNull(input.notes),
          trimOrNull(input.performedBy) ?? user.displayName,
          currency,
          rate,
          user.id,
          nowLocal()
        ).lastInsertRowid
    )

    const insertItem = db.prepare(
      `INSERT INTO invoice_items(id, invoice_id, kind, service_id, product_id, batch_id, description, qty, unit, unit_price, line_total, lot_number)
       VALUES (${ID('invoice_items')}, ?,?,?,?,?,?,?,?,?,?,?)`
    )
    let subtotal = 0
    for (const item of input.items) {
      const qty = round2(num(item.qty))
      const price = round2(Math.max(0, num(item.unitPrice)))
      assert(qty > 0, 'invalid_quantity')
      if (item.kind === 'product') {
        assert(item.productId, 'product_not_found')
        const p = getProduct(db, item.productId)
        const desc = trimOrNull(item.description) ?? [p.name, p.brand].filter(Boolean).join(' - ')
        // A product line may come from more than one box: one row per box keeps lot traceability.
        for (const a of consumeStock(db, user, p.id, qty, { invoiceId, patientId: input.patientId, branchId })) {
          const line = round2(a.qty * price)
          subtotal += line
          insertItem.run(invoiceId, 'product', null, p.id, a.batchId, desc, a.qty, p.unit, price, line, a.lotNumber)
        }
      } else {
        const desc = trimOrNull(item.description)
        assert(desc, 'description_required')
        const line = round2(qty * price)
        subtotal += line
        insertItem.run(invoiceId, item.kind === 'service' ? 'service' : 'custom', item.serviceId ?? null, null, null, desc, qty, null, price, line, null)
      }
    }
    subtotal = round2(subtotal)
    const discount = round2(Math.min(Math.max(0, num(input.discount)), subtotal))
    const total = round2(subtotal - discount)
    db.prepare('UPDATE invoices SET subtotal = ?, discount = ?, total = ? WHERE id = ?').run(subtotal, discount, total, invoiceId)

    let paymentId: number | null = null
    const amount = round2(num(input.payment?.amount))
    if (amount < 0) throw new AppError('invalid_amount')
    if (amount > total + 0.001) throw new AppError('payment_exceeds', { remaining: total })
    if (amount > 0) {
      paymentId = Number(
        db
          .prepare(`INSERT INTO payments(id, invoice_id, patient_id, amount, method, at, user_id) VALUES (${ID('payments')},?,?,?,?,?,?)`)
          .run(invoiceId, input.patientId, amount, method, nowLocal(), user.id).lastInsertRowid
      )
    }
    audit(db, user, 'invoice_created', 'invoice', invoiceId, { number, total, paid: amount, currency })
    return { invoiceId, number, paymentId }
  })()
}

export function addPayment(
  db: DB,
  user: SessionUser,
  invoiceId: number,
  amountIn: number,
  method: PaymentMethod,
  note?: string
): number {
  const inv = getInvoice(db, invoiceId)
  assert(inv.status === 'active', 'invoice_void')
  assert(METHODS.includes(method), 'invalid_method')
  const amount = round2(num(amountIn))
  assert(amount > 0, 'invalid_amount')
  if (amount > inv.remaining + 0.001) throw new AppError('payment_exceeds', { remaining: inv.remaining })
  const id = Number(
    db
      .prepare(`INSERT INTO payments(id, invoice_id, patient_id, amount, method, at, user_id, note) VALUES (${ID('payments')},?,?,?,?,?,?,?)`)
      .run(invoiceId, inv.patient_id, amount, method, nowLocal(), user.id, trimOrNull(note)).lastInsertRowid
  )
  audit(db, user, 'payment_added', 'invoice', invoiceId, { number: inv.number, amount, method, currency: inv.currency })
  return id
}

/** Cancel an invoice: products go back into their boxes; the invoice no longer counts in balances. */
export function voidInvoice(db: DB, user: SessionUser, invoiceId: number, reason: string): void {
  const inv = getInvoice(db, invoiceId)
  assert(inv.status === 'active', 'invoice_void')
  assert(trimOrNull(reason), 'reason_required')
  db.transaction(() => {
    const items = db
      .prepare("SELECT * FROM invoice_items WHERE invoice_id = ? AND kind = 'product' AND batch_id IS NOT NULL")
      .all(invoiceId) as InvoiceItem[]
    for (const it of items) returnStock(db, user, it.batch_id!, it.qty, invoiceId, it.id)
    db.prepare("UPDATE invoices SET status = 'void', voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?").run(
      nowLocal(),
      user.id,
      reason.trim(),
      invoiceId
    )
  })()
  audit(db, user, 'invoice_voided', 'invoice', invoiceId, { number: inv.number, reason })
}

export function getInvoice(db: DB, id: number): Invoice {
  const inv = db.prepare(`${INVOICE_SELECT} WHERE i.id = ?`).get(id) as Invoice | undefined
  assert(inv, 'invoice_not_found')
  return withRemaining(inv)
}

export function getInvoiceDetail(db: DB, id: number): InvoiceDetail {
  const invoice = getInvoice(db, id)
  return {
    invoice,
    patient: getPatient(db, invoice.patient_id),
    items: db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id').all(id) as InvoiceItem[],
    payments: db
      .prepare('SELECT pm.*, u.display_name AS user_name FROM payments pm LEFT JOIN users u ON u.id = pm.user_id WHERE invoice_id = ? ORDER BY pm.at, pm.id')
      .all(id) as Payment[],
    receipts: db.prepare('SELECT * FROM receipts WHERE invoice_id = ? ORDER BY created_at DESC, id DESC').all(id) as Receipt[],
    patientBalance: patientBalance(db, invoice.patient_id)
  }
}

/** All receipts, newest first, with patient and amount paid (for the Receipts page). */
export function listReceipts(
  db: DB,
  f: { q?: string; from?: string; to?: string; limit?: number; offset?: number }
): { rows: ReceiptListRow[]; total: number } {
  const where: string[] = []
  const params: Record<string, unknown> = {}
  if (f.from) {
    where.push('substr(r.created_at, 1, 10) >= @from')
    params.from = f.from
  }
  if (f.to) {
    where.push('substr(r.created_at, 1, 10) <= @to')
    params.to = f.to
  }
  if (f.q?.trim()) {
    where.push(`(p.full_name LIKE @q OR p.phone LIKE @q OR ${FILE_IS} OR ${NO_IS})`)
    Object.assign(params, { q: `%${f.q.trim()}%`, ...noParams(f.q) })
  }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : ''
  const from = `FROM receipts r JOIN invoices i ON i.id = r.invoice_id JOIN patients p ON p.id = i.patient_id
    LEFT JOIN payments pm ON pm.id = r.payment_id`
  const total = (db.prepare(`SELECT count(*) AS c ${from} ${w}`).get(params) as { c: number }).c
  const rows = db
    .prepare(
      `SELECT r.*, ${NO} AS invoice_number, i.status AS invoice_status, p.id AS patient_id,
         p.full_name AS patient_name, p.phone AS patient_phone, pm.amount, pm.method, i.currency,
         CASE WHEN r.payment_id IS NULL THEN 1
              ELSE (SELECT count(*) FROM payments p2 WHERE p2.invoice_id = i.id AND (p2.at, p2.id) <= (pm.at, pm.id)) END AS pay_index
       ${from} ${w} ORDER BY r.created_at DESC, r.id DESC LIMIT @limit OFFSET @offset`
    )
    .all({ ...params, limit: f.limit ?? 50, offset: f.offset ?? 0 }) as (ReceiptListRow & { pay_index: number })[]
  for (const r of rows) r.receipt_no = r.pay_index > 1 ? `${r.invoice_number}-${r.pay_index}` : r.invoice_number
  return { rows, total }
}

export function listInvoices(
  db: DB,
  f: { from?: string; to?: string; q?: string; unpaidOnly?: boolean; limit?: number; offset?: number }
): { rows: Invoice[]; total: number } {
  const where: string[] = []
  const params: Record<string, unknown> = {}
  if (f.from) {
    where.push('i.date >= @from')
    params.from = f.from
  }
  if (f.to) {
    where.push('i.date <= @to')
    params.to = f.to
  }
  if (f.q?.trim()) {
    where.push(`(p.full_name LIKE @q OR p.phone LIKE @q OR ${NO_IS})`)
    Object.assign(params, { q: `%${f.q.trim()}%`, ...noParams(f.q) })
  }
  if (f.unpaidOnly) where.push("i.status = 'active' AND i.total > COALESCE((SELECT SUM(amount) FROM payments WHERE invoice_id = i.id), 0) + 0.001")
  const w = where.length ? 'WHERE ' + where.join(' AND ') : ''
  const total = (db.prepare(`SELECT count(*) AS c FROM invoices i JOIN patients p ON p.id = i.patient_id ${w}`).get(params) as { c: number }).c
  const rows = (
    db.prepare(`${INVOICE_SELECT} ${w} ORDER BY i.date DESC, i.created_at DESC, i.id DESC LIMIT @limit OFFSET @offset`).all({
      ...params,
      limit: f.limit ?? 50,
      offset: f.offset ?? 0
    }) as Invoice[]
  ).map(withRemaining)
  return { rows, total }
}
