import { ID } from '../ids'
import type {
  Amounts,
  Appointment,
  Invoice,
  InvoiceItem,
  Patient,
  PatientInput,
  PatientListRow,
  PatientProfile,
  Photo,
  SessionUser
} from '@shared/types'
import type { DB } from '../db'
import { assert } from '../errors'
import { FILE_IS, NO, noParams } from '../numbers'
import { deviceLetter } from '../db'
import { audit } from '../audit'
import { nowLocal, round2, trimOrNull } from '../util'
import { baseCurrency, CUR, toAmounts } from './money'

const FIELDS = [
  'file_no',
  'full_name',
  'phone',
  'alt_phone',
  'gender',
  'birth_date',
  'national_id',
  'address',
  'how_heard',
  'allergies',
  'medical_notes'
] as const

/** What is still owed on each active invoice (alias i). */
const OWED = `(i.total - COALESCE((SELECT SUM(amount) FROM payments WHERE invoice_id = i.id), 0))`
/** Does patient p owe money in any currency? */
const OWES = `EXISTS (SELECT 1 FROM invoices i WHERE i.patient_id = p.id AND i.status = 'active' AND ${OWED} > 0.001)`

/** Balance = invoice totals minus payments, for non-void invoices, per currency. */
export function patientBalance(db: DB, patientId: number): Amounts {
  const base = baseCurrency(db)
  const rows = db
    .prepare(`SELECT ${CUR} AS c, SUM${OWED} AS s FROM invoices i WHERE i.patient_id = @id AND i.status = 'active' GROUP BY c`)
    .all({ id: patientId, base }) as { c: string; s: number }[]
  return toAmounts(rows, base)
}

export function searchPatients(
  db: DB,
  q: string,
  opts: { limit?: number; offset?: number; withBalance?: boolean; owingOnly?: boolean } = {}
): { rows: PatientListRow[]; total: number; totalOwed: Amounts } {
  const raw = (q ?? '').trim()
  const term = `%${raw}%`
  // Phone search ignores spaces, dashes, "+" and the country code: "010 1234-5678", "+20 10…" all match.
  let digits = raw.replace(/\D/g, '')
  if (digits.startsWith('00')) digits = digits.slice(2)
  if (digits.startsWith('20') && digits.length > 10) digits = digits.slice(2)
  digits = digits.replace(/^0+/, '')
  const cleanPhone = (col: string): string => `replace(replace(replace(replace(${col}, ' ', ''), '-', ''), '+', ''), '(', '')`
  const phoneMatch = digits.length >= 3 ? ` OR ${cleanPhone('p.phone')} LIKE @d OR ${cleanPhone('p.alt_phone')} LIKE @d` : ''
  const owing = opts.owingOnly ? ` AND ${OWES}` : ''
  const where = `WHERE (p.full_name LIKE @t OR p.phone LIKE @t OR p.alt_phone LIKE @t OR p.file_no LIKE @t OR ${FILE_IS} OR p.national_id LIKE @t${phoneMatch})${owing}`
  // The file number is shown as A-0002: typing it that way, or only the number, finds it.
  const base = baseCurrency(db)
  const params = { t: term, d: `%${digits}%`, ...noParams(raw) }
  // Biggest debt first: in the main currency, then in the others.
  const owedIn = (op: string): string =>
    `COALESCE((SELECT SUM${OWED} FROM invoices i WHERE i.patient_id = p.id AND i.status = 'active' AND ${CUR} ${op} @base), 0)`
  const total = (db.prepare(`SELECT count(*) AS c FROM patients p ${where}`).get(params) as { c: number }).c
  const rows = db
    .prepare(
      `SELECT p.*,
        (SELECT MAX(i.date) FROM invoices i WHERE i.patient_id = p.id AND i.status = 'active') AS last_visit
       FROM patients p ${where}
       ORDER BY ${opts.owingOnly ? `${owedIn('=')} DESC, ${owedIn('<>')} DESC, p.id` : 'COALESCE((SELECT MAX(i.date) FROM invoices i WHERE i.patient_id = p.id), p.created_at) DESC'}
       LIMIT @limit OFFSET @offset`
    )
    .all({ ...params, ...(opts.owingOnly ? { base } : {}), limit: opts.limit ?? 50, offset: opts.offset ?? 0 }) as PatientListRow[]
  for (const r of rows) r.balance = patientBalance(db, r.id)
  const totalOwed = opts.owingOnly
    ? toAmounts(
        db
          .prepare(`SELECT ${CUR} AS c, SUM${OWED} AS s FROM invoices i JOIN patients p ON p.id = i.patient_id ${where} AND i.status = 'active' GROUP BY c`)
          .all({ ...params, base }) as { c: string; s: number }[],
        base
      )
    : []
  return { rows, total, totalOwed }
}

/** The file number the next new patient will get (shown greyed out in the form). */
export function nextFileNo(db: DB): string {
  const letter = deviceLetter(db)
  const r = db
    .prepare('SELECT MAX(CAST(substr(file_no, length(@l) + 2) AS INTEGER)) AS m FROM patients WHERE file_no GLOB @l || \'-[0-9]*\'')
    .get({ l: letter }) as { m: number | null }
  const used = db.prepare('SELECT v FROM sync_state WHERE k = ?').get('file:' + letter) as { v: string } | undefined
  return `${letter}-${Math.max(r.m ?? 0, Number(used?.v ?? 0)) + 1}`
}

function clean(input: PatientInput): Record<string, string | null> {
  const out: Record<string, string | null> = {}
  for (const f of FIELDS) out[f] = trimOrNull((input as unknown as Record<string, unknown>)[f])
  return out
}

/** A phone needs at least 8 digits (spaces, dashes and + are fine). */
function assertPhone(phone: string | null): void {
  assert(phone, 'phone_required')
  assert(phone.replace(/D/g, '').length >= 8, 'invalid_phone')
}

export function createPatient(db: DB, user: SessionUser, input: PatientInput): number {
  const data = clean(input)
  assert(data.full_name, 'name_required')
  assertPhone(data.phone)
  // The file number is always assigned automatically, never typed by the user.
  // Never the same one twice, even after a delete: that patient may still come back from another laptop.
  data.file_no = nextFileNo(db)
  const [letter, no] = data.file_no.split('-')
  const id = Number(
    db
      .prepare(
        `INSERT INTO patients(id, ${FIELDS.join(',')}, created_at) VALUES (${ID('patients')}, ${FIELDS.map((f) => '@' + f).join(',')}, @created_at)`
      )
      .run({ ...data, created_at: nowLocal() }).lastInsertRowid
  )
  db.prepare('INSERT INTO sync_state(k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run('file:' + letter, no)
  audit(db, user, 'patient_created', 'patient', id, { name: data.full_name })
  return id
}

export function updatePatient(db: DB, user: SessionUser, id: number, input: PatientInput): void {
  const data = clean(input)
  assert(data.full_name, 'name_required')
  assertPhone(data.phone)
  // The file number never changes after creation.
  const editable = FIELDS.filter((f) => f !== 'file_no')
  const r = db
    .prepare(`UPDATE patients SET ${editable.map((f) => `${f} = @${f}`).join(', ')}, updated_at = @updated_at WHERE id = @id`)
    .run({ ...data, updated_at: nowLocal(), id })
  assert(r.changes === 1, 'patient_not_found')
  audit(db, user, 'patient_updated', 'patient', id)
}

export function deletePatient(db: DB, user: SessionUser, id: number): void {
  const used = db.prepare('SELECT count(*) AS c FROM invoices WHERE patient_id = ?').get(id) as { c: number }
  assert(used.c === 0, 'patient_has_invoices')
  const p = db.prepare('SELECT full_name FROM patients WHERE id = ?').get(id) as { full_name: string } | undefined
  assert(p, 'patient_not_found')
  db.transaction(() => {
    db.prepare('DELETE FROM appointments WHERE patient_id = ?').run(id)
    db.prepare('DELETE FROM photos WHERE patient_id = ?').run(id)
    db.prepare('DELETE FROM patients WHERE id = ?').run(id)
  })()
  audit(db, user, 'patient_deleted', 'patient', id, { name: p.full_name })
}

export function getPatient(db: DB, id: number): Patient {
  const p = db.prepare('SELECT * FROM patients WHERE id = ?').get(id) as Patient | undefined
  assert(p, 'patient_not_found')
  return p
}

export const INVOICE_SELECT = `
  SELECT i.*, ${NO} AS number, p.full_name AS patient_name, u.display_name AS created_by_name,
    COALESCE((SELECT SUM(amount) FROM payments WHERE invoice_id = i.id), 0) AS paid
  FROM invoices i
  JOIN patients p ON p.id = i.patient_id
  LEFT JOIN users u ON u.id = i.created_by`

export function withRemaining(inv: Invoice): Invoice {
  inv.paid = round2(inv.paid)
  inv.remaining = inv.status === 'void' ? 0 : round2(inv.total - inv.paid)
  return inv
}

export function getPatientProfile(db: DB, id: number): PatientProfile {
  const patient = getPatient(db, id)
  const invoices = (db.prepare(`${INVOICE_SELECT} WHERE i.patient_id = ? ORDER BY i.date DESC, i.created_at DESC, i.id DESC`).all(id) as Invoice[]).map(
    withRemaining
  )
  const productsUsed = db
    .prepare(
      `SELECT it.*, i.date, ${NO} AS invoice_number FROM invoice_items it
       JOIN invoices i ON i.id = it.invoice_id
       WHERE i.patient_id = ? AND it.kind = 'product' AND i.status = 'active'
       ORDER BY i.date DESC`
    )
    .all(id) as (InvoiceItem & { date: string; invoice_number: string })[]
  const photos = db
    .prepare('SELECT id, patient_id, kind, taken_at, caption, mime, created_at FROM photos WHERE patient_id = ? ORDER BY taken_at DESC, id DESC')
    .all(id) as Photo[]
  const appointments = db
    .prepare('SELECT * FROM appointments WHERE patient_id = ? ORDER BY start_at DESC')
    .all(id) as Appointment[]
  const base = baseCurrency(db)
  const totalSpent = toAmounts(invoices.filter((i) => i.status === 'active').map((i) => ({ c: i.currency ?? base, s: i.paid })), base)
  return { patient, balance: patientBalance(db, id), totalSpent, invoices, productsUsed, photos, appointments }
}
