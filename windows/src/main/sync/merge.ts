import type { DB } from '../db'
import { BLOCK } from '../ids'
import { HLC, observe, quietly, saveClock } from './clock'
import { keyOf, LOCAL_SETTINGS, sharedColumns, SYNC_TABLES, type Op } from './log'

/*
 * Merging changes from other laptops. The result depends only on WHICH changes a laptop has, never on the order they
 * arrived in or how many times: that is what keeps all laptops identical.
 *
 * - every field keeps the value with the newest stamp
 * - an invoice that was voided anywhere is void
 * - a deleted row is gone only while nothing points to it and nobody changed it after the delete
 * - two users with one username: the later-made one gets a suffix
 * - stock is the sum of its movements (trigger stock_sum)
 */

type Values = Record<string, string | number | null>

/** Who points to a row that can be deleted. */
const REFERS: Record<string, [string, string][]> = {
  patients: [['invoices', 'patient_id'], ['appointments', 'patient_id'], ['photos', 'patient_id']],
  services: [],
  appointments: [],
  photos: []
}
/** Children before parents: a patient can only go after its appointments went. */
const DELETABLE = ['appointments', 'photos', 'services', 'patients']

export interface MergeResult {
  applied: number
  /** Rows whose file (photo) should be fetched. */
  tables: Set<string>
}

/** A change from a laptop we can't trust blindly: unknown tables, columns or stamps are refused as a whole. */
export function checkOps(db: DB, ops: unknown): Op[] {
  if (!Array.isArray(ops)) throw new Error('bad_ops')
  for (const x of ops as Op[]) {
    if (!x || !SYNC_TABLES.includes(x.t) || !['i', 'u', 'd'].includes(x.o) || typeof x.r !== 'string' || !HLC.test(x.h) || typeof x.d !== 'object' || x.d === null) throw new Error('bad_op')
    if (x.t !== 'settings' && !/^\d{1,16}$/.test(x.r)) throw new Error('bad_row')
    const cols = sharedColumns(db, x.t)
    for (const [k, v] of Object.entries(x.d)) {
      if (!cols.includes(k)) throw new Error('bad_column ' + x.t + '.' + k)
      if (v !== null && typeof v !== 'string' && typeof v !== 'number') throw new Error('bad_value')
    }
  }
  return ops as Op[]
}

/** `inside` runs in the same transaction (the position in the inbox moves together with the data). */
export function applyOps(db: DB, input: Op[], inside?: () => void): MergeResult {
  const ops = checkOps(db, input)
  const fk = db.pragma('foreign_keys', { simple: true })
  // A change can arrive before the row it points to.
  db.pragma('foreign_keys = OFF')
  try {
    return quietly(db, () =>
      db.transaction(() => {
        const m = new Merger(db)
        for (const op of ops) m.apply(op)
        m.finish()
        saveClock(db)
        inside?.()
        return { applied: m.applied, tables: m.tables }
      })()
    )
  } finally {
    db.pragma(`foreign_keys = ${fk}`)
  }
}

class Merger {
  applied = 0
  tables = new Set<string>()
  private batches = new Set<string>()

  constructor(private db: DB) {}

  apply(op: Op): void {
    observe(this.db, op.h)
    if (op.t === 'settings' && LOCAL_SETTINGS.includes(op.r)) return
    if (op.o === 'd') this.remove(op)
    else this.write(op)
    this.applied++
    this.tables.add(op.t)
    if (op.t === 'batches') this.batches.add(op.r)
    if (op.t === 'stock_movements' && op.d.batch_id != null) this.batches.add(String(op.d.batch_id))
  }

  private clock(t: string, r: string, col: string): string {
    const rows = this.db.prepare("SELECT col, hlc FROM sync_clock WHERE tbl = ? AND row = ? AND col IN (?, '*')").all(t, r, col) as { col: string; hlc: string }[]
    return rows.find((x) => x.col === col)?.hlc ?? rows.find((x) => x.col === '*')?.hlc ?? ''
  }

  private setClock(t: string, r: string, col: string, h: string): void {
    this.db.prepare('INSERT OR REPLACE INTO sync_clock(tbl, row, col, hlc) VALUES (?,?,?,?)').run(t, r, col, h)
  }

  private live(t: string, r: string): Values | undefined {
    return this.db.prepare(`SELECT * FROM ${t} WHERE ${keyOf(t)} = ?`).get(this.key(t, r)) as Values | undefined
  }

  private key(t: string, r: string): string | bigint {
    return t === 'settings' ? r : BigInt(r)
  }

  private tomb(t: string, r: string): { hlc: string; data: Values } | null {
    const x = this.db.prepare('SELECT hlc, data FROM sync_tomb WHERE tbl = ? AND row = ?').get(t, r) as { hlc: string; data: string } | undefined
    return x ? { hlc: x.hlc, data: JSON.parse(x.data) as Values } : null
  }

  private saveTomb(t: string, r: string, hlc: string, data: Values): void {
    this.db.prepare('INSERT OR REPLACE INTO sync_tomb(tbl, row, hlc, data) VALUES (?,?,?,?)').run(t, r, hlc, JSON.stringify(data))
  }

  private write(op: Op): void {
    const row = this.live(op.t, op.r)
    const tomb = this.tomb(op.t, op.r)
    if (!row && !(tomb && Object.keys(tomb.data).length) && op.o === 'u') {
      // The change came before the row itself.
      this.db.prepare('INSERT OR IGNORE INTO sync_early(tbl, row, hlc, data) VALUES (?,?,?,?)').run(op.t, op.r, op.h, JSON.stringify(op.d))
      return
    }
    const now: Values = row ?? tomb?.data ?? {}
    const isNew = !row && !(tomb && Object.keys(tomb.data).length)
    const take: Values = {}
    for (const [c, v] of Object.entries(op.d)) {
      const mine = this.clock(op.t, op.r, c)
      if (op.t === 'invoices' && c === 'status' && !isNew) {
        // Void wins whatever the time.
        if (v === 'void' || now[c] === 'void') take[c] = 'void'
        if (op.h > mine) this.setClock(op.t, op.r, c, op.h)
        continue
      }
      // Who voided it and why belong to the first void.
      if (op.t === 'invoices' && ['voided_at', 'voided_by', 'void_reason'].includes(c) && !isNew && v !== null && now[c] != null) {
        if (op.h < mine) {
          take[c] = v
          this.setClock(op.t, op.r, c, op.h)
        }
        continue
      }
      if (isNew || op.h > mine) {
        take[c] = v
        if (!isNew) this.setClock(op.t, op.r, c, op.h)
      }
    }
    if (isNew) {
      this.setClock(op.t, op.r, '*', op.h)
      if (tomb) this.saveTomb(op.t, op.r, tomb.hlc, take)
      else this.insert(op.t, op.r, take)
      // Changes that had arrived before the row.
      const early = this.db.prepare('SELECT hlc, data FROM sync_early WHERE tbl = ? AND row = ? ORDER BY hlc').all(op.t, op.r) as { hlc: string; data: string }[]
      this.db.prepare('DELETE FROM sync_early WHERE tbl = ? AND row = ?').run(op.t, op.r)
      for (const e of early) this.write({ t: op.t, r: op.r, o: 'u', h: e.hlc, d: JSON.parse(e.data) as Values })
    } else if (Object.keys(take).length) {
      if (row) this.update(op.t, op.r, take)
      else this.saveTomb(op.t, op.r, tomb!.hlc, { ...tomb!.data, ...take })
    }
  }

  private insert(t: string, r: string, data: Values): void {
    const d: Values = { ...data }
    // Columns of this laptop only: their starting value.
    if (t === 'receipts') d.file_path = ''
    if (t === 'batches') Object.assign(d, { qty_remaining: 0, status: 'sealed' })
    if (t === 'users') d.username = this.freeName(r, d.username as string)
    const cols = Object.keys(d)
    this.db.prepare(`INSERT INTO ${t}(${[keyOf(t), ...cols].join(', ')}) VALUES (${['?', ...cols.map(() => '?')].join(', ')})`).run(this.key(t, r), ...cols.map((c) => d[c]))
  }

  private update(t: string, r: string, take: Values): void {
    const d: Values = { ...take }
    if (t === 'users' && typeof d.username === 'string') d.username = this.freeName(r, d.username)
    const cols = Object.keys(d)
    this.db.prepare(`UPDATE ${t} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE ${keyOf(t)} = ?`).run(...cols.map((c) => d[c]), this.key(t, r))
  }

  /** Two people got the same username on two laptops: the row with the higher id takes a suffix, on every laptop. */
  private freeName(r: string, name: string): string {
    const other = this.db.prepare('SELECT id, username FROM users WHERE username = ? COLLATE NOCASE AND id <> ?').get(name, BigInt(r)) as { id: number; username: string } | undefined
    if (!other) return name
    if (Number(r) > other.id) return suffixed(name, Number(r))
    this.db.prepare('UPDATE users SET username = ? WHERE id = ?').run(suffixed(other.username, other.id), other.id)
    return name
  }

  private remove(op: Op): void {
    const tomb = this.tomb(op.t, op.r)
    if (tomb && tomb.hlc >= op.h) return
    const row = this.live(op.t, op.r)
    const data = row ? Object.fromEntries(sharedColumns(this.db, op.t).map((c) => [c, row[c]])) : (tomb?.data ?? {})
    this.saveTomb(op.t, op.r, op.h, data)
  }

  /** After a batch: decide which deleted rows are really gone, and recalculate the boxes that were touched. */
  finish(): void {
    for (const t of DELETABLE) {
      const tombs = this.db.prepare('SELECT row, hlc, data FROM sync_tomb WHERE tbl = ?').all(t) as { row: string; hlc: string; data: string }[]
      for (const x of tombs) {
        const changed = this.db.prepare('SELECT MAX(hlc) AS h FROM sync_clock WHERE tbl = ? AND row = ?').get(t, x.row) as { h: string | null }
        const used = REFERS[t].some(([ct, cc]) => this.db.prepare(`SELECT 1 FROM ${ct} WHERE ${cc} = ? LIMIT 1`).get(BigInt(x.row)))
        const gone = !used && (changed.h ?? '') < x.hlc
        const row = this.live(t, x.row)
        if (gone && row) {
          this.saveTomb(t, x.row, x.hlc, Object.fromEntries(sharedColumns(this.db, t).map((c) => [c, row[c]])))
          this.db.prepare(`DELETE FROM ${t} WHERE id = ?`).run(BigInt(x.row))
        } else if (!gone && !row) {
          const data = JSON.parse(x.data) as Values
          if (Object.keys(data).length) this.insert(t, x.row, data)
        }
      }
    }
    for (const b of this.batches) recalcBatch(this.db, b)
  }
}

const suffixed = (name: string, id: number): string => `${name.slice(0, 26)}-${Math.floor(id / BLOCK) + 1}`

/** Same rule as the trigger stock_sum, for boxes whose own fields changed. */
export function recalcBatch(db: DB, id: string): void {
  db.prepare(`UPDATE batches SET ${STOCK_SET('batches.id')} WHERE id = ?`).run(BigInt(id))
}

/** SQL: what is left in a box and its state, from its movements. Identical on every laptop. */
export function STOCK_SET(id: string): string {
  const sum = `ROUND(COALESCE((SELECT SUM(qty) FROM stock_movements WHERE batch_id = ${id}), 0), 2)`
  const has = (types: string): string => `EXISTS (SELECT 1 FROM stock_movements WHERE batch_id = ${id} AND type IN (${types}))`
  return `qty_remaining = ${sum} + 0.0,
    status = CASE
      WHEN status = 'discarded' OR ${has("'waste'")} THEN 'discarded'
      WHEN opened_at IS NULL AND status <> 'opened' AND status <> 'finished' AND NOT ${has("'open_box','use'")} THEN 'sealed'
      WHEN ${sum} <= 0 THEN 'finished'
      ELSE 'opened' END`
}

export interface Attention {
  /** Boxes used more than they held, and invoices paid more than their total: two laptops did it while offline. */
  minus: { product_id: number; product: string; unit: string; qty: number }[]
  overpaid: { invoice_id: number; number: string; patient: string; over: number; currency: string | null }[]
}

export function attention(db: DB): Attention {
  return {
    minus: db
      .prepare(`SELECT p.id AS product_id, p.name AS product, p.unit, ROUND(SUM(b.qty_remaining), 2) AS qty FROM batches b JOIN products p ON p.id = b.product_id
        WHERE b.qty_remaining < -0.001 GROUP BY p.id ORDER BY p.name`)
      .all() as Attention['minus'],
    overpaid: db
      .prepare(`SELECT * FROM (SELECT i.id AS invoice_id, i.letter || '-' || i.number AS number, p.full_name AS patient, i.currency,
          ROUND((SELECT COALESCE(SUM(amount), 0) FROM payments WHERE invoice_id = i.id) - i.total, 2) AS over
        FROM invoices i JOIN patients p ON p.id = i.patient_id WHERE i.status = 'active') WHERE over > 0.001 ORDER BY number`)
      .all() as Attention['overpaid']
  }
}
