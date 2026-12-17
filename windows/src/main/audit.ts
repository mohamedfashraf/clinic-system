import { parseNo } from '@shared/numbers'
import { BLOCK, ID } from './ids'
import type { DB } from './db'
import type { AuditEntry, AuditFilter, AuditPage, SessionUser } from '@shared/types'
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
    `INSERT INTO audit_log(id, user_id, username, action, entity, entity_id, details, at) VALUES (${ID('audit_log')},?,?,?,?,?,?,?)`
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

/** The patient or product an entry is about. */
const SUBJECT = `CASE a.entity
  WHEN 'patient' THEN (SELECT full_name FROM patients WHERE id = a.entity_id)
  WHEN 'invoice' THEN (SELECT p.full_name FROM invoices i JOIN patients p ON p.id = i.patient_id WHERE i.id = a.entity_id)
  WHEN 'appointment' THEN (SELECT p.full_name FROM appointments x JOIN patients p ON p.id = x.patient_id WHERE x.id = a.entity_id)
  WHEN 'product' THEN (SELECT name FROM products WHERE id = a.entity_id)
  WHEN 'batch' THEN (SELECT pr.name FROM batches b JOIN products pr ON pr.id = b.product_id WHERE b.id = a.entity_id)
  WHEN 'branch' THEN (SELECT name FROM branches WHERE id = a.entity_id)
  WHEN 'service' THEN (SELECT name FROM services WHERE id = a.entity_id)
  WHEN 'user' THEN (SELECT display_name FROM users WHERE id = a.entity_id)
END`

/** One page of the activity log, filtered; plus the users and activities it contains (for the filters). */
export function listAudit(db: DB, f: AuditFilter): AuditPage {
  const where: string[] = []
  const p: Record<string, unknown> = {}
  if (f.actions?.length) {
    where.push(`a.action IN (${f.actions.map((_, i) => `@a${i}`).join(',')})`)
    f.actions.forEach((x, i) => (p[`a${i}`] = String(x)))
  }
  if (f.username) {
    where.push('a.username = @username')
    p.username = f.username
  }
  if (f.from) {
    where.push('substr(a.at, 1, 10) >= @from')
    p.from = f.from
  }
  if (f.to) {
    where.push('substr(a.at, 1, 10) <= @to')
    p.to = f.to
  }
  const q = f.q?.trim()
  if (q) {
    p.q = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`
    const any = [`${SUBJECT} LIKE @q ESCAPE '\\'`, "a.details LIKE @q ESCAPE '\\'", "a.username LIKE @q ESCAPE '\\'"]
    // An invoice number as shown on screen: A-0003, 0003, #3 or 3. Entries made before the letters hold only the number.
    const no = parseNo(q)
    if (no) {
      any.push(`(json_valid(a.details) AND (json_extract(a.details, '$.number') = @noText OR (@noLetter IS NULL AND json_extract(a.details, '$.number') LIKE '%-' || @noT)
        OR ((@noLetter IS NULL OR @noLetter = 'A') AND json_extract(a.details, '$.number') = @noN)))`)
      Object.assign(p, { noText: `${no.letter ?? ''}-${no.n}`, noLetter: no.letter, noN: no.n, noT: String(no.n) })
    }
    // What the activity is called on screen ("Sale saved"), in the user's language.
    if (f.qActions?.length) {
      any.push(`a.action IN (${f.qActions.map((_, i) => `@q${i}`).join(',')})`)
      f.qActions.forEach((x, i) => (p[`q${i}`] = String(x)))
    }
    where.push(`(${any.join(' OR ')})`)
  }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : ''
  // The id of an entry says which laptop made it.
  const state = db.prepare("SELECT v FROM sync_state WHERE k = 'roster'").get() as { v: string } | undefined
  const known = state ? (JSON.parse(state.v) as { no: number; letter: string; name: string }[]) : []
  const laptops: Record<number, { letter: string; name: string }> = known.length > 1 ? Object.fromEntries(known.map((d) => [d.no, d])) : {}
  return {
    rows: db
      .prepare(`SELECT a.*, ${SUBJECT} AS subject FROM audit_log a ${w} ORDER BY a.at DESC, a.id DESC LIMIT @limit OFFSET @offset`)
      .all({ ...p, limit: f.limit ?? 50, offset: f.offset ?? 0 }).map((r) => {
        const l = laptops[Math.floor((r as AuditEntry).id / BLOCK)]
        return { ...(r as AuditEntry), laptop: l?.letter ?? null, laptopName: l?.name ?? null }
      }),
    total: (db.prepare(`SELECT count(*) AS c FROM audit_log a ${w}`).get(p) as { c: number }).c,
    users: (db.prepare('SELECT DISTINCT username AS u FROM audit_log WHERE username IS NOT NULL ORDER BY u').all() as { u: string }[]).map((r) => r.u),
    actions: (db.prepare('SELECT DISTINCT action AS a FROM audit_log').all() as { a: string }[]).map((r) => r.a)
  }
}
