import { can, PAGES, type Page } from '@shared/access'
import type { DashboardData, InvoiceDetail, Patient, PatientListRow, PatientProfile, Role, SessionUser, StockMovement, StockNotice } from '@shared/types'
import { AppError } from './errors'

/*
 * Users with custom access: what they are allowed to call is in shared/access.ts. Here, the data they get back is
 * cut down to their pages, so a page never carries information from another one.
 */

/** Stored access -> pages. Damaged data gives nothing rather than everything. */
export function parseAccess(role: Role, stored: string | null | undefined): Page[] | null {
  if (role === 'admin' || stored === null || stored === undefined) return null
  try {
    const list = JSON.parse(stored) as unknown
    return Array.isArray(list) ? PAGES.filter((p) => list.includes(p)) : []
  } catch {
    return []
  }
}

/** Pages chosen for a user -> stored value (null = normal access for the role). */
export function accessToStore(role: Role, access: Page[] | null | undefined): string | null {
  if (role === 'admin' || !access) return null
  const list = PAGES.filter((p) => access.includes(p))
  if (list.length === 0) throw new AppError('no_pages')
  return JSON.stringify(list)
}

const BASIC = ['id', 'file_no', 'full_name', 'phone', 'created_at'] as const

/** Without the Patients page: only what is needed to pick someone (plus allergies when making a sale, for safety). */
function cutPatient<T extends Patient>(u: SessionUser, p: T): T {
  if (can(u, 'patients')) return p
  const keep = new Set<string>([...BASIC, ...(can(u, 'sale') ? ['allergies'] : []), 'balance', 'last_visit'])
  return Object.fromEntries(Object.entries(p).map(([k, v]) => [k, keep.has(k) ? v : null])) as T
}

export function cutPatientRow(u: SessionUser, p: Patient | PatientListRow): PatientListRow {
  const row = cutPatient(u, p as PatientListRow)
  if (!can(u, 'invoices')) row.balance = []
  return row
}

export function cutProfile(u: SessionUser, d: PatientProfile): PatientProfile {
  const full = can(u, 'patients')
  const money = can(u, 'invoices')
  return {
    ...d,
    patient: cutPatient(u, d.patient),
    balance: money || can(u, 'sale') ? d.balance : [],
    totalSpent: money ? d.totalSpent : [],
    invoices: money && full ? d.invoices : [],
    productsUsed: full ? (money ? d.productsUsed : d.productsUsed.map((x) => ({ ...x, unit_price: 0, line_total: 0 }))) : [],
    photos: full ? d.photos : [],
    appointments: full && can(u, 'appointments') ? d.appointments : []
  }
}

export function cutInvoice(u: SessionUser, d: InvoiceDetail): InvoiceDetail {
  return { ...d, patient: cutPatient(u, d.patient) }
}

export function cutDashboard(u: SessionUser, d: DashboardData): DashboardData {
  return {
    ...d,
    attention: { minus: can(u, 'inventory') ? d.attention.minus : [], overpaid: can(u, 'invoices') ? d.attention.overpaid : [] },
    todayAppointments: can(u, 'appointments') ? d.todayAppointments : [],
    lowStock: can(u, 'inventory') ? d.lowStock : [],
    expiring: can(u, 'inventory') ? d.expiring : [],
    openedExpiring: can(u, 'inventory') ? d.openedExpiring : [],
    followups: can(u, 'patients') ? d.followups : [],
    recentSales: can(u, 'invoices') ? d.recentSales : [],
    todayInvoices: can(u, 'invoices') ? d.todayInvoices : 0,
    patientsCount: can(u, 'patients') ? d.patientsCount : 0,
    newPatientsMonth: can(u, 'patients') ? d.newPatientsMonth : 0
  }
}

/** Stock history and notifications name the patient: only with the Patients page. */
export function cutNames<T extends StockMovement | StockNotice>(u: SessionUser, rows: T[]): T[] {
  return can(u, 'patients') ? rows : rows.map((r) => ({ ...r, patient_name: null }))
}
