import { NO } from '../numbers'
import { ID } from '../ids'
import { randomUUID } from 'crypto'
import { existsSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'fs'
import { extname, join } from 'path'
import type { Appointment, AppointmentInput, Photo, SessionUser } from '@shared/types'
import type { DB } from '../db'
import { assert } from '../errors'
import { audit } from '../audit'
import { baseCurrency, CUR } from './money'
import { decryptBuffer, encryptBuffer } from '../crypto'
import { nowLocal, num, todayLocal, trimOrNull, round2 } from '../util'
import { getPatient } from './patients'

// ---------- Appointments ----------

const APPT_STATUS = ['scheduled', 'arrived', 'done', 'cancelled', 'no_show']

export function listAppointments(db: DB, from: string, to: string): Appointment[] {
  return db
    .prepare(
      `SELECT a.*, p.full_name AS patient_name, p.phone AS patient_phone FROM appointments a JOIN patients p ON p.id = a.patient_id
       WHERE substr(a.start_at,1,10) BETWEEN ? AND ? ORDER BY a.start_at`
    )
    .all(from, to) as Appointment[]
}

export function saveAppointment(db: DB, user: SessionUser, a: AppointmentInput & { id?: number }): number {
  getPatient(db, a.patient_id)
  const start = trimOrNull(a.start_at)
  assert(start && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(start), 'invalid_date')
  const status = APPT_STATUS.includes(a.status) ? a.status : 'scheduled'
  const values = [a.patient_id, start.replace('T', ' ').slice(0, 16), Math.max(5, Math.round(num(a.duration_min, 30))), trimOrNull(a.type), status, trimOrNull(a.notes)]
  if (a.id) {
    db.prepare('UPDATE appointments SET patient_id=?, start_at=?, duration_min=?, type=?, status=?, notes=? WHERE id=?').run(...values, a.id)
    audit(db, user, 'appointment_updated', 'appointment', a.id)
    return a.id
  }
  const id = Number(
    db.prepare(`INSERT INTO appointments(id, patient_id, start_at, duration_min, type, status, notes) VALUES (${ID('appointments')},?,?,?,?,?,?)`).run(...values)
      .lastInsertRowid
  )
  audit(db, user, 'appointment_created', 'appointment', id)
  return id
}

export function deleteAppointment(db: DB, user: SessionUser, id: number): void {
  db.prepare('DELETE FROM appointments WHERE id = ?').run(id)
  audit(db, user, 'appointment_deleted', 'appointment', id)
}

// ---------- Before / after photos (stored encrypted with the master key) ----------

const MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }
const MAX_PHOTO = 20 * 1024 * 1024

export function addPhotos(
  db: DB,
  user: SessionUser,
  mk: Buffer,
  dir: string,
  patientId: number,
  files: string[],
  kind: Photo['kind'],
  caption: string | null,
  takenAt: string | null
): number[] {
  getPatient(db, patientId)
  const ids: number[] = []
  for (const f of files) {
    const mime = MIME[extname(f).toLowerCase()]
    assert(mime, 'unsupported_image')
    assert(statSync(f).size <= MAX_PHOTO, 'image_too_large')
    const name = `${randomUUID()}.bin`
    writeFileSync(join(dir, name), encryptBuffer(mk, readFileSync(f)))
    ids.push(
      Number(
        db
          .prepare(`INSERT INTO photos(id, patient_id, kind, taken_at, caption, file, mime, created_at) VALUES (${ID('photos')},?,?,?,?,?,?,?)`)
          .run(patientId, ['before', 'after', 'other'].includes(kind) ? kind : 'other', takenAt || todayLocal(), trimOrNull(caption), name, mime, nowLocal())
          .lastInsertRowid
      )
    )
  }
  audit(db, user, 'photos_added', 'patient', patientId, { count: ids.length })
  return ids
}

export function getPhotoDataUrl(db: DB, mk: Buffer, dir: string, id: number): string {
  const p = db.prepare('SELECT * FROM photos WHERE id = ?').get(id) as (Photo & { file: string }) | undefined
  assert(p, 'photo_not_found')
  const path = join(dir, p.file)
  assert(existsSync(path), 'photo_not_found')
  return `data:${p.mime};base64,${decryptBuffer(mk, readFileSync(path)).toString('base64')}`
}

export function deletePhoto(db: DB, user: SessionUser, dir: string, id: number): void {
  const p = db.prepare('SELECT * FROM photos WHERE id = ?').get(id) as (Photo & { file: string }) | undefined
  assert(p, 'photo_not_found')
  db.prepare('DELETE FROM photos WHERE id = ?').run(id)
  try {
    unlinkSync(join(dir, p.file))
  } catch {
    /* ignore */
  }
  audit(db, user, 'photo_deleted', 'patient', p.patient_id)
}

// ---------- CSV export (opens in Excel, Arabic-safe thanks to the UTF-8 BOM) ----------

function toCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return '﻿'
  const cols = Object.keys(rows[0])
  const cell = (v: unknown): string => {
    const s = v === null || v === undefined ? '' : String(v)
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return '﻿' + [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n')
}

export function exportCsv(db: DB, kind: 'patients' | 'inventory' | 'invoices', file: string): number {
  let rows: Record<string, unknown>[]
  if (kind === 'patients') {
    rows = db
      .prepare(
        `SELECT p.file_no, p.full_name, p.phone, p.alt_phone, p.gender, p.birth_date, p.national_id, p.address, p.how_heard,
           p.allergies, p.medical_notes, p.created_at,
           p.id
         FROM patients p ORDER BY p.created_at, p.id`
      )
      .all() as Record<string, unknown>[]
    // Two columns per currency that has sales: amounts in different currencies are never added together.
    const base = baseCurrency(db)
    const money = db
      .prepare(
        `SELECT i.patient_id AS id, ${CUR} AS c, SUM(i.total) AS invoiced,
           SUM(COALESCE((SELECT SUM(amount) FROM payments WHERE invoice_id = i.id), 0)) AS paid
         FROM invoices i WHERE i.status = 'active' GROUP BY i.patient_id, c`
      )
      .all({ base }) as { id: number; c: string; invoiced: number; paid: number }[]
    const cols = [...new Set([base, ...money.map((m) => m.c)])]
    const at = new Map(money.map((m) => [`${m.id} ${m.c}`, m]))
    rows = rows.map(({ id, ...r }) => {
      for (const c of cols) {
        const m = at.get(`${id} ${c}`)
        r[`total_invoiced_${c}`] = round2(m?.invoiced ?? 0)
        r[`total_paid_${c}`] = round2(m?.paid ?? 0)
      }
      return r
    })
  } else if (kind === 'inventory') {
    rows = db
      .prepare(
        `SELECT pr.name AS product, pr.brand, pr.category, pr.unit, b.lot_number, b.expiry_date, b.supplier, b.received_at,
           b.status, b.qty_total, b.qty_remaining, b.cost, b.opened_at,
           COALESCE(NULLIF(br.name, ''), 'Main') AS branch
         FROM batches b JOIN products pr ON pr.id = b.product_id LEFT JOIN branches br ON br.id = b.branch_id ORDER BY pr.name, b.id`
      )
      .all() as Record<string, unknown>[]
  } else {
    rows = db
      .prepare(
        `SELECT ${NO} AS number, i.date, p.full_name AS patient, p.file_no, i.subtotal, i.discount, i.total,
           COALESCE((SELECT SUM(amount) FROM payments WHERE invoice_id = i.id),0) AS paid, ${CUR} AS currency, CASE WHEN i.currency IS NULL OR i.rate = 0 THEN '' ELSE i.rate END AS old_rate,
           i.status, i.area_treated, i.notes
         FROM invoices i JOIN patients p ON p.id = i.patient_id ORDER BY i.created_at, i.id`
      )
      .all({ base: baseCurrency(db) }) as Record<string, unknown>[]
  }
  writeFileSync(file, toCsv(rows), 'utf8')
  return rows.length
}
