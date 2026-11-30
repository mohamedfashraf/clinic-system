import { NO } from '../numbers'
import { ID } from '../ids'
import type { SessionUser, StockNotice } from '@shared/types'
import type { DB } from '../db'
import { nowLocal } from '../util'

/** Save a stock notification (shown as a pop-up and under the bell). Runs inside the caller's transaction. */
export function addNotice(
  db: DB,
  user: SessionUser,
  productId: number,
  type: StockNotice['type'],
  d: { remaining: number; nth?: number; of?: number; invoiceId?: number | null }
): void {
  const { sealed } = db
    .prepare("SELECT count(*) AS sealed FROM batches WHERE product_id = ? AND status = 'sealed'")
    .get(productId) as { sealed: number }
  db.prepare(
    `INSERT INTO notices(id, at, product_id, type, nth, of_total, sealed, remaining, invoice_id, user_id) VALUES (${ID('notices')}, ?,?,?,?,?,?,?,?,?)`
  ).run(nowLocal(), productId, type, d.nth ?? null, d.of ?? null, sealed, d.remaining, d.invoiceId ?? null, user.id)
}

export function listNotices(db: DB, user: SessionUser): { rows: StockNotice[]; seen: string } {
  const rows = db
    .prepare(
      `SELECT n.id, n.at || '|' || printf('%015d', n.id) AS key, n.at, n.product_id, n.type, n.nth, n.of_total AS "of", n.sealed, n.remaining,
         p.name AS product_name, p.unit, p.container, u.display_name AS user_name,
         ${NO} AS invoice_number, pt.full_name AS patient_name
       FROM notices n JOIN products p ON p.id = n.product_id
       LEFT JOIN users u ON u.id = n.user_id
       LEFT JOIN invoices i ON i.id = n.invoice_id
       LEFT JOIN patients pt ON pt.id = i.patient_id
       ORDER BY n.at DESC, n.id DESC LIMIT 50`
    )
    .all() as StockNotice[]
  const u = db.prepare('SELECT notice_read FROM users WHERE id = ?').get(user.id) as { notice_read: string } | undefined
  return { rows, seen: u?.notice_read ?? '' }
}

/** Each user has their own "read" position: the key (time, then id) of the newest one they saw. */
export function markNoticesRead(db: DB, user: SessionUser, key: string): void {
  db.prepare('UPDATE users SET notice_read = MAX(notice_read, ?) WHERE id = ?').run(String(key ?? '').slice(0, 60), user.id)
}
