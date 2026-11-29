import type { Appointment, DashboardData, ReportData } from '@shared/types'
import type { DB } from '../db'
import { addDays, round2, todayLocal } from '../util'
import { expiringBatches, lowStock, openedExpiring } from './inventory'
import { getSettings } from './settings'

const sum = (db: DB, sql: string, ...p: unknown[]): number => round2((db.prepare(sql).get(...p) as { s: number | null }).s ?? 0)

/**
 * Which money the totals are in.
 * - no currency / 'ALL' / the main currency's "all" view: every sale converted to the main currency (amount × rate)
 * - a specific currency (e.g. 'USD'): only sales made in that currency, in that currency
 * `x` multiplies an amount column; `w` filters invoices (alias i). The code is validated to 3 capital letters.
 */
function scope(db: DB, currency?: string | null): { x: string; w: string; shown: string; base: string } {
  const base = getSettings(db).currency
  if (!currency || currency === 'ALL' || !/^[A-Z]{3}$/.test(currency)) return { x: ' * i.rate', w: '', shown: base, base }
  return { x: '', w: ` AND COALESCE(i.currency, '${base}') = '${currency}'`, shown: currency, base }
}

/** Currencies that have at least one sale (for the dropdown), main currency first. */
function usedCurrencies(db: DB, base: string): string[] {
  const rows = db.prepare(`SELECT DISTINCT COALESCE(currency, ?) AS c FROM invoices WHERE status = 'active'`).all(base) as { c: string }[]
  const set = new Set([base, ...rows.map((r) => r.c)])
  return [...set]
}

export function dashboard(db: DB, currency?: string | null): DashboardData {
  const { x, w, shown, base } = scope(db, currency)
  const today = todayLocal()
  const month = today.slice(0, 7)
  const monthly: { month: string; revenue: number }[] = []
  const d = new Date()
  for (let i = 11; i >= 0; i--) {
    const m = new Date(d.getFullYear(), d.getMonth() - i, 1)
    const key = `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`
    monthly.push({ month: key, revenue: 0 })
  }
  const rows = db
    .prepare(
      `SELECT substr(pm.at, 1, 7) AS month, SUM(pm.amount${x}) AS revenue FROM payments pm
       JOIN invoices i ON i.id = pm.invoice_id WHERE i.status = 'active'${w} AND pm.at >= ? GROUP BY month`
    )
    .all(monthly[0].month + '-01') as { month: string; revenue: number }[]
  for (const r of rows) {
    const m = monthly.find((mm) => mm.month === r.month)
    if (m) m.revenue = round2(r.revenue)
  }

  const paidSql = `SELECT SUM(pm.amount${x}) AS s FROM payments pm JOIN invoices i ON i.id = pm.invoice_id WHERE i.status = 'active'${w}`

  return {
    todayRevenue: sum(db, `${paidSql} AND substr(pm.at,1,10) = ?`, today),
    todayInvoices: (db.prepare(`SELECT count(*) AS c FROM invoices i WHERE i.status = 'active'${w} AND i.date = ?`).get(today) as { c: number }).c,
    monthRevenue: sum(db, `${paidSql} AND substr(pm.at,1,7) = ?`, month),
    outstanding: round2(sum(db, `SELECT SUM(i.total${x}) AS s FROM invoices i WHERE i.status = 'active'${w}`) - sum(db, paidSql)),
    patientsCount: (db.prepare('SELECT count(*) AS c FROM patients').get() as { c: number }).c,
    newPatientsMonth: (db.prepare('SELECT count(*) AS c FROM patients WHERE substr(created_at,1,7) = ?').get(month) as { c: number }).c,
    todayAppointments: db
      .prepare(
        `SELECT a.*, p.full_name AS patient_name, p.phone AS patient_phone FROM appointments a JOIN patients p ON p.id = a.patient_id
         WHERE substr(a.start_at,1,10) = ? ORDER BY a.start_at`
      )
      .all(today) as Appointment[],
    lowStock: lowStock(db),
    expiring: expiringBatches(db, 60),
    openedExpiring: openedExpiring(db, 7),
    followups: db
      .prepare(
        `SELECT i.id AS invoice_id, p.id AS patient_id, p.full_name AS patient_name, p.phone, i.next_followup
         FROM invoices i JOIN patients p ON p.id = i.patient_id
         WHERE i.status = 'active' AND i.next_followup BETWEEN ? AND ? ORDER BY i.next_followup LIMIT 30`
      )
      .all(addDays(today, -7), addDays(today, 7)) as DashboardData['followups'],
    monthly,
    lastMonthSamePeriod: (() => {
      const now = new Date()
      const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1)
      const from = todayLocal(prev)
      const lastDay = new Date(now.getFullYear(), now.getMonth(), 0).getDate()
      const to = todayLocal(new Date(prev.getFullYear(), prev.getMonth(), Math.min(now.getDate(), lastDay)))
      return sum(db, `${paidSql} AND substr(pm.at,1,10) BETWEEN ? AND ?`, from, to)
    })(),
    daily: (() => {
      const dayRows = db
        .prepare(
          `SELECT substr(pm.at,1,10) AS day, SUM(pm.amount${x}) AS revenue FROM payments pm JOIN invoices i ON i.id = pm.invoice_id
           WHERE i.status = 'active'${w} AND substr(pm.at,1,7) = ? GROUP BY day`
        )
        .all(month) as { day: string; revenue: number }[]
      const out: { day: string; revenue: number }[] = []
      const now = new Date()
      for (let dd = 1; dd <= now.getDate(); dd++) {
        const day = `${month}-${String(dd).padStart(2, '0')}`
        out.push({ day, revenue: round2(dayRows.find((r) => r.day === day)?.revenue ?? 0) })
      }
      return out
    })(),
    recentSales: db
      .prepare(
        `SELECT i.id AS invoice_id, i.number, i.date, p.id AS patient_id, p.full_name AS patient_name, i.total, i.currency,
           COALESCE((SELECT SUM(amount) FROM payments WHERE invoice_id = i.id), 0) AS paid,
           (SELECT MAX(r.id) FROM receipts r WHERE r.invoice_id = i.id) AS receipt_id
         FROM invoices i JOIN patients p ON p.id = i.patient_id
         WHERE i.status = 'active'${w} ORDER BY i.id DESC LIMIT 6`
      )
      .all() as DashboardData['recentSales'],
    currencies: usedCurrencies(db, base),
    shownCurrency: shown
  }
}

export function report(db: DB, from: string, to: string, currency?: string | null): ReportData {
  const { x, w, shown, base } = scope(db, currency)
  const p = { from, to }
  const revenueByDay = db
    .prepare(
      `SELECT substr(pm.at,1,10) AS day, SUM(pm.amount${x}) AS revenue FROM payments pm JOIN invoices i ON i.id = pm.invoice_id
       WHERE i.status = 'active'${w} AND substr(pm.at,1,10) BETWEEN @from AND @to GROUP BY day ORDER BY day`
    )
    .all(p) as ReportData['revenueByDay']
  const byMethod = db
    .prepare(
      `SELECT pm.method, SUM(pm.amount${x}) AS total FROM payments pm JOIN invoices i ON i.id = pm.invoice_id
       WHERE i.status = 'active'${w} AND substr(pm.at,1,10) BETWEEN @from AND @to GROUP BY pm.method ORDER BY total DESC`
    )
    .all(p) as ReportData['byMethod']
  const topServices = db
    .prepare(
      `SELECT it.description AS name, SUM(it.qty) AS count, SUM(it.line_total${x}) AS total FROM invoice_items it
       JOIN invoices i ON i.id = it.invoice_id
       WHERE i.status = 'active'${w} AND it.kind != 'product' AND i.date BETWEEN @from AND @to
       GROUP BY it.description ORDER BY total DESC LIMIT 15`
    )
    .all(p) as ReportData['topServices']
  const productUsage = db
    .prepare(
      `SELECT pr.name, pr.unit, SUM(it.qty) AS qty, SUM(it.line_total${x}) AS total FROM invoice_items it
       JOIN invoices i ON i.id = it.invoice_id JOIN products pr ON pr.id = it.product_id
       WHERE i.status = 'active'${w} AND it.kind = 'product' AND i.date BETWEEN @from AND @to
       GROUP BY pr.id ORDER BY qty DESC`
    )
    .all(p) as ReportData['productUsage']
  const referral = db
    .prepare(
      `SELECT COALESCE(how_heard, '-') AS source, count(*) AS count FROM patients
       WHERE substr(created_at,1,10) BETWEEN @from AND @to GROUP BY source ORDER BY count DESC`
    )
    .all(p) as ReportData['referral']
  const waste = db
    .prepare(
      `SELECT pr.name, pr.unit, -SUM(m.qty) AS qty FROM stock_movements m JOIN products pr ON pr.id = m.product_id
       WHERE m.type = 'waste' AND substr(m.at,1,10) BETWEEN @from AND @to GROUP BY pr.id ORDER BY qty DESC`
    )
    .all(p) as ReportData['waste']
  const inv = db
    .prepare(
      `SELECT count(*) AS invoices, COALESCE(SUM(i.total${x}),0) AS invoiced, COALESCE(SUM(i.discount${x}),0) AS discounts
       FROM invoices i WHERE i.status = 'active'${w} AND i.date BETWEEN @from AND @to`
    )
    .get(p) as { invoices: number; invoiced: number; discounts: number }
  // Stock is bought in the main currency, so its cost only makes sense in the main-currency view.
  const stockCost = shown === base ? sum(db, `SELECT SUM(cost) AS s FROM batches WHERE substr(received_at,1,10) BETWEEN ? AND ?`, from, to) : 0
  return {
    revenueByDay: revenueByDay.map((r) => ({ ...r, revenue: round2(r.revenue) })),
    byMethod: byMethod.map((r) => ({ ...r, total: round2(r.total) })),
    topServices: topServices.map((r) => ({ ...r, total: round2(r.total) })),
    productUsage: productUsage.map((r) => ({ ...r, total: round2(r.total) })),
    referral,
    waste,
    totals: {
      revenue: round2(revenueByDay.reduce((s, r) => s + r.revenue, 0)),
      invoiced: round2(inv.invoiced),
      discounts: round2(inv.discounts),
      invoices: inv.invoices,
      stockCost
    },
    currencies: usedCurrencies(db, base),
    shownCurrency: shown
  }
}
