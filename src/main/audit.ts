import type { DB } from './db'
import type { AuditEntry, SessionUser } from '@shared/types'
import { nowLocal } from './util'

export function audit(
  db: DB,
  user: SessionUser | null,
  action: string,
  entity?: string | null,
  entityId?: number | null,
  details?: unknown
): void {
  db.prepare(
    'INSERT INTO audit_log(user_id, username, action, entity, entity_id, details, at) VALUES (?,?,?,?,?,?,?)'
  ).run(
    user?.id ?? null,
    user?.username ?? null,
    action,
    entity ?? null,
    entityId ?? null,
    details === undefined ? null : typeof details === 'string' ? details : JSON.stringify(details),
    nowLocal()
  )
}

export function listAudit(db: DB, limit = 200, offset = 0): AuditEntry[] {
  return db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ? OFFSET ?').all(limit, offset) as AuditEntry[]
}
