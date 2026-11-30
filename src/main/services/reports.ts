import { attention } from '../sync/merge'
import { NO } from '../numbers'
import type { Amounts, Appointment, DashboardData, ProfitData, ReportData } from '@shared/types'
import type { DB } from '../db'
import { addDays, round2, todayLocal } from '../util'
import { expiringBatches, lowStock, openedExpiring } from './inventory'
import { amountIn, baseCurrency, CUR, toAmounts } from './money'

/** Sum per currency; `sql` selects c (currency) and s (sum), grouped by c. */
const sums = (db: DB, base: string, sql: string, p: Record<string, unknown> = {}): Amounts =>
  toAmounts(db.prepare(sql).all({ ...p, base }) as { c: string; s: number }[], base)

/** Which currency the charts show (the main one unless another is chosen). Totals always list every currency. */
function shownIn(base: string, currency?: string | null): string {
  return currency && /^[A-Z]{3}$/.test(currency) ? currency : base
}

/** Currencies that have at least one sale (for the dropdown), main currency first. */
function usedCurrencies(db: DB, base: string): string[] {
  const rows = db.prepare(`SELECT DISTINCT COALESCE(currency, ?) AS c FROM invoices WHERE status = 'active'`).all(base) as { c: string }[]
  const set = new Set([base, ...rows.map((r) => r.c)])
  return [...set]
}

export function dashboard(db: DB, currency?: string | null): DashboardData {
  const base = baseCurrency(db)
  const shown = shownIn(base, currency)
  const one = { base, shown }
  const inShown = `AND ${CUR} = @shown`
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
      `SELECT substr(pm.at, 1, 7) AS month, SUM(pm.amount) AS revenue FROM payments pm
       JOIN invoices i ON i.id = pm.invoice_id WHERE i.status = 'active' ${inShown} AND pm.at >= @from GROUP BY month`
    )
    .all({ ...one, from: monthly[0].month + '-01' }) as { month: string; revenue: number }[]
  for (const r of rows) {
    const m = monthly.find((mm) => mm.month === r.month)
    if (m) m.revenue = round2(r.revenue)
  }

  const paid = (where: string, p: Record<string, unknown>): Amounts =>
    sums(db, base, `SELECT ${CUR} AS c, SUM(pm.amount) AS s FROM payments pm JOIN invoices i ON i.id = pm.invoice_id WHERE i.status = 'active' AND ${where} GROUP BY c`, p)

  return {
    attention: attention(db),
    todayRevenue: paid('substr(pm.at,1,10) = @today', { today }),
    todayInvoices: (db.prepare(`SELECT count(*) AS c FROM invoices i WHERE i.status = 'active' AND i.date = ?`).get(today) as { c: number }).c,
    monthRevenue: paid('substr(pm.at,1,7) = @month', { month }),
    outstanding: sums(
      db,
      base,
      `SELECT ${CUR} AS c, SUM(i.total - COALESCE((SELECT SUM(amount) FROM payments WHERE invoice_id = i.id), 0)) AS s
       FROM invoices i WHERE i.status = 'active' GROUP BY c`
    ),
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
      return amountIn(paid('substr(pm.at,1,10) BETWEEN @from AND @to', { from, to }), shown)
    })(),
    daily: (() => {
      const dayRows = db
        .prepare(
          `SELECT substr(pm.at,1,10) AS day, SUM(pm.amount) AS revenue FROM payments pm JOIN invoices i ON i.id = pm.invoice_id
           WHERE i.status = 'active' ${inShown} AND substr(pm.at,1,7) = @month GROUP BY day`
        )
        .all({ ...one, month }) as { day: string; revenue: number }[]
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
        `SELECT i.id AS invoice_id, ${NO} AS number, i.date, p.id AS patient_id, p.full_name AS patient_name, i.total, i.currency,
           COALESCE((SELECT SUM(amount) FROM payments WHERE invoice_id = i.id), 0) AS paid,
           (SELECT r.id FROM receipts r WHERE r.invoice_id = i.id ORDER BY r.created_at DESC, r.id DESC LIMIT 1) AS receipt_id
         FROM invoices i JOIN patients p ON p.id = i.patient_id
         WHERE i.status = 'active' ORDER BY i.created_at DESC, i.id DESC LIMIT 6`
      )
      .all() as DashboardData['recentSales'],
    currencies: usedCurrencies(db, base),
    shownCurrency: shown
  }
}

/**
 * Profit in the main currency, for sales dated in the range.
 * Sales are after discount (an invoice's discount is shared between its lines). The cost of a product line is what its
 * own box cost: cost / size of the box x amount used. Sales in other currencies are never converted, so they and the
 * stock they used are listed apart, outside the profit.
 */
export function profit(db: DB, from: string, to: string): ProfitData {
  const base = baseCurrency(db)
  const p = { from, to, base }
  const share = 'CASE WHEN i.subtotal > 0 THEN i.total / i.subtotal ELSE 1 END'
  const unit = '(b.cost / NULLIF(b.qty_total, 0))'
  const lines = db
    .prepare(
      `SELECT pr.id, pr.name, pr.unit, ${CUR} AS c, SUM(it.qty) AS qty, SUM(it.line_total * (${share})) AS sales,
         SUM(it.qty * COALESCE(${unit}, 0)) AS cost,
         SUM(CASE WHEN COALESCE(b.cost, 0) <= 0 THEN it.qty ELSE 0 END) AS unknown
       FROM invoice_items it JOIN invoices i ON i.id = it.invoice_id JOIN products pr ON pr.id = it.product_id
       LEFT JOIN batches b ON b.id = it.batch_id
       WHERE i.status = 'active' AND it.kind = 'product' AND i.date BETWEEN @from AND @to
       GROUP BY pr.id, c`
    )
    .all(p) as { id: number; name: string; unit: string; c: string; qty: number; sales: number; cost: number; unknown: number }[]
  const services = db
    .prepare(
      `SELECT ${CUR} AS c, SUM(it.line_total * (${share})) AS s FROM invoice_items it JOIN invoices i ON i.id = it.invoice_id
       WHERE i.status = 'active' AND it.kind != 'product' AND i.date BETWEEN @from AND @to GROUP BY c`
    )
    .all(p) as { c: string; s: number }[]
  const wasted = db
    .prepare(
      `SELECT pr.id, pr.name, pr.unit, SUM(-m.qty * COALESCE(${unit}, 0)) AS cost FROM stock_movements m
       JOIN products pr ON pr.id = m.product_id LEFT JOIN batches b ON b.id = m.batch_id
       WHERE m.type = 'waste' AND substr(m.at, 1, 10) BETWEEN @from AND @to GROUP BY pr.id`
    )
    .all({ from, to }) as { id: number; name: string; unit: string; cost: number }[]

  const mine = lines.filter((l) => l.c === base)
  const ids = [...new Set([...mine.map((l) => l.id), ...wasted.filter((w) => w.cost > 0).map((w) => w.id)])]
  const products = ids
    .map((id) => {
      const l = mine.find((x) => x.id === id)
      const w = wasted.find((x) => x.id === id)
      const sales = round2(l?.sales ?? 0)
      const cost = round2(l?.cost ?? 0)
      const waste = round2(w?.cost ?? 0)
      return { id, name: (l ?? w)!.name, unit: (l ?? w)!.unit, qty: round2(l?.qty ?? 0), sales, cost, waste, profit: round2(sales - cost - waste), unknownQty: round2(l?.unknown ?? 0) }
    })
    .sort((a, b) => b.profit - a.profit)
  const total = (k: 'sales' | 'cost' | 'waste'): number => round2(products.reduce((s, x) => s + x[k], 0))
  const serviceSales = round2(services.find((s) => s.c === base)?.s ?? 0)
  return {
    products,
    productSales: total('sales'),
    serviceSales,
    cost: total('cost'),
    waste: total('waste'),
    profit: round2(total('sales') + serviceSales - total('cost') - total('waste')),
    other: toAmounts([...lines.filter((l) => l.c !== base).map((l) => ({ c: l.c, s: l.sales })), ...services.filter((s) => s.c !== base)], base),
    otherCost: round2(lines.filter((l) => l.c !== base).reduce((s, l) => s + l.cost, 0))
  }
}

export function report(db: DB, from: string, to: string, currency?: string | null): ReportData {
  const base = baseCurrency(db)
  const shown = shownIn(base, currency)
  const p = { from, to }
  const revenueByDay = db
    .prepare(
      `SELECT substr(pm.at,1,10) AS day, SUM(pm.amount) AS revenue FROM payments pm JOIN invoices i ON i.id = pm.invoice_id
       WHERE i.status = 'active' AND ${CUR} = @shown AND substr(pm.at,1,10) BETWEEN @from AND @to GROUP BY day ORDER BY day`
    )
    .all({ ...p, base, shown }) as ReportData['revenueByDay']
  /** Rows per key and currency -> one row per key, with an amount per currency. Biggest in the shown currency first. */
  const byKey = (sql: string): { key: string; n: number; unit: string; total: Amounts }[] => {
    const rows = db.prepare(sql).all({ ...p, base }) as { k: string; n: number; unit: string; c: string; s: number }[]
    return [...new Set(rows.map((r) => r.k))]
      .map((key) => {
        const mine = rows.filter((r) => r.k === key)
        return { key, n: round2(mine.reduce((t, r) => t + r.n, 0)), unit: mine[0].unit, total: toAmounts(mine, base) }
      })
      .sort((a, b) => amountIn(b.total, shown) - amountIn(a.total, shown) || b.n - a.n)
  }
  const byMethod = byKey(
    `SELECT pm.method AS k, count(*) AS n, '' AS unit, ${CUR} AS c, SUM(pm.amount) AS s FROM payments pm JOIN invoices i ON i.id = pm.invoice_id
     WHERE i.status = 'active' AND substr(pm.at,1,10) BETWEEN @from AND @to GROUP BY k, c`
  ).map((r) => ({ method: r.key, total: r.total }))
  const topServices = byKey(
    `SELECT it.description AS k, SUM(it.qty) AS n, '' AS unit, ${CUR} AS c, SUM(it.line_total) AS s FROM invoice_items it
     JOIN invoices i ON i.id = it.invoice_id
     WHERE i.status = 'active' AND it.kind != 'product' AND i.date BETWEEN @from AND @to GROUP BY k, c`
  )
    .slice(0, 15)
    .map((r) => ({ name: r.key, count: r.n, total: r.total }))
  // Keyed by product id: two products may have the same name.
  const productUsage = byKey(
    `SELECT pr.id || ':' || pr.name AS k, SUM(it.qty) AS n, pr.unit AS unit, ${CUR} AS c, SUM(it.line_total) AS s FROM invoice_items it
     JOIN invoices i ON i.id = it.invoice_id JOIN products pr ON pr.id = it.product_id
     WHERE i.status = 'active' AND it.kind = 'product' AND i.date BETWEEN @from AND @to GROUP BY k, c`
  )
    .sort((a, b) => b.n - a.n)
    .map((r) => ({ name: r.key.slice(r.key.indexOf(':') + 1), unit: r.unit, qty: r.n, total: r.total }))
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
  const inInvoices = `FROM invoices i WHERE i.status = 'active' AND i.date BETWEEN @from AND @to`
  // Stock is bought in the main currency.
  const stock = db.prepare('SELECT SUM(cost) AS s FROM batches WHERE substr(received_at,1,10) BETWEEN @from AND @to').get(p) as { s: number | null }
  return {
    profit: profit(db, from, to),
    revenueByDay: revenueByDay.map((r) => ({ ...r, revenue: round2(r.revenue) })),
    byMethod,
    topServices,
    productUsage,
    referral,
    waste,
    totals: {
      revenue: sums(
        db,
        base,
        `SELECT ${CUR} AS c, SUM(pm.amount) AS s FROM payments pm JOIN invoices i ON i.id = pm.invoice_id
         WHERE i.status = 'active' AND substr(pm.at,1,10) BETWEEN @from AND @to GROUP BY c`,
        p
      ),
      invoiced: sums(db, base, `SELECT ${CUR} AS c, SUM(i.total) AS s ${inInvoices} GROUP BY c`, p),
      discounts: sums(db, base, `SELECT ${CUR} AS c, SUM(i.discount) AS s ${inInvoices} GROUP BY c`, p),
      invoices: (db.prepare(`SELECT count(*) AS n ${inInvoices}`).get(p) as { n: number }).n,
      stockCost: round2(stock.s ?? 0)
    },
    currencies: usedCurrencies(db, base),
    shownCurrency: shown
  }
}
