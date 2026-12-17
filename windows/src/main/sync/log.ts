import type { DB } from '../db'
import { startClock } from './clock'

/*
 * Recording: while sync is on, triggers note every change to a synced table in sync_out, in the same transaction as the
 * change itself. The rest of the app doesn't know about sync, and nothing can be forgotten.
 */

/** Columns that stay on this laptop (or are calculated from other rows). Every other column is shared. */
export const LOCAL_COLUMNS: Record<string, string[]> = {
  users: ['last_login', 'notice_seen'],
  patients: [],
  products: [],
  batches: ['qty_remaining', 'status'],
  stock_movements: [],
  services: [],
  branches: [],
  product_branches: [],
  invoices: [],
  invoice_items: [],
  payments: [],
  receipts: ['file_path'],
  appointments: [],
  photos: [],
  audit_log: [],
  notices: [],
  settings: []
}
export const SYNC_TABLES = Object.keys(LOCAL_COLUMNS)

/** Tables that never leave the laptop. A test checks that every table is in one of the two lists. */
export const LOCAL_TABLES = ['device', 'id_seq', 'email_queue', 'sync_clock', 'sync_out', 'sync_state', 'sync_tomb', 'sync_early']

/** Settings of this laptop only: folders, printers, the state of its own backups. */
export const LOCAL_SETTINGS = [
  'receiptsDir', 'backupDir', 'backupCopyDir', 'lastAutoBackup', 'lastBackupCopy', 'backupError', 'backupCopyError', 'backupMissingPhotos', 'printer', 'printSilent'
]

/** Rows of `settings` are named by key; all others by id. */
export const keyOf = (table: string): string => (table === 'settings' ? 'key' : 'id')

const colsCache = new WeakMap<DB, Map<string, string[]>>()
export function sharedColumns(db: DB, table: string): string[] {
  let m = colsCache.get(db)
  if (!m) colsCache.set(db, (m = new Map()))
  let c = m.get(table)
  if (!c) {
    const local = [keyOf(table), ...LOCAL_COLUMNS[table]]
    c = (db.pragma(`table_info(${table})`) as { name: string }[]).map((x) => x.name).filter((n) => !local.includes(n))
    m.set(table, c)
  }
  return c
}

export function syncOn(db: DB): boolean {
  return (db.prepare('SELECT sync FROM device').get() as { sync: number }).sync === 1
}

/** Start recording on this connection. Must run right after opening, before anything is written. */
export function attachSync(db: DB): void {
  const { no } = db.prepare('SELECT no FROM device').get() as { no: number }
  startClock(db, no)
  for (const t of SYNC_TABLES) {
    const key = keyOf(t)
    const cols = sharedColumns(db, t)
    const pairs = (row: string): string => cols.map((c) => `'${c}', ${row}.${c}`).join(', ')
    const on = (row: string): string =>
      `(SELECT sync FROM device) = 1 AND sync_applying() = 0` + (t === 'settings' ? ` AND ${row}.key NOT IN (${LOCAL_SETTINGS.map((k) => `'${k}'`).join(', ')})` : '')
    const last = '(SELECT hlc FROM sync_out ORDER BY seq DESC LIMIT 1)'
    // Not "OR REPLACE": inside a trigger SQLite would use the conflict rule of the statement that fired it instead.
    const up = 'ON CONFLICT DO UPDATE SET hlc = excluded.hlc'
    const changed = cols.map((c) => `SELECT '${c}' AS k, NEW.${c} AS v WHERE OLD.${c} IS NOT NEW.${c}`).join(' UNION ALL ')
    for (const x of ['i', 'u', 'd']) db.exec(`DROP TRIGGER IF EXISTS temp.sync_${x}_${t}`)
    db.exec(`
      CREATE TEMP TRIGGER sync_i_${t} AFTER INSERT ON main.${t} WHEN ${on('NEW')}
      BEGIN
        INSERT INTO sync_out(tbl, row, op, hlc, data) VALUES ('${t}', NEW.${key}, 'i', sync_hlc(), json_object(${pairs('NEW')}));
        INSERT INTO sync_clock(tbl, row, col, hlc) VALUES ('${t}', CAST(NEW.${key} AS TEXT), '*', ${last}) ${up};
        DELETE FROM sync_clock WHERE tbl = '${t}' AND row = CAST(NEW.${key} AS TEXT) AND col <> '*';
        DELETE FROM sync_tomb WHERE tbl = '${t}' AND row = CAST(NEW.${key} AS TEXT);
      END;
      CREATE TEMP TRIGGER sync_u_${t} AFTER UPDATE OF ${cols.join(', ')} ON main.${t}
      WHEN ${on('NEW')} AND (${cols.map((c) => `OLD.${c} IS NOT NEW.${c}`).join(' OR ')})
      BEGIN
        INSERT INTO sync_out(tbl, row, op, hlc, data)
          SELECT '${t}', NEW.${key}, 'u', sync_hlc(), (SELECT json_group_object(k, v) FROM (${changed}));
        INSERT INTO sync_clock(tbl, row, col, hlc) SELECT '${t}', CAST(NEW.${key} AS TEXT), k, ${last} FROM (${changed}) WHERE true ${up};
      END;
      CREATE TEMP TRIGGER sync_d_${t} AFTER DELETE ON main.${t} WHEN ${on('OLD')}
      BEGIN
        INSERT INTO sync_out(tbl, row, op, hlc, data) VALUES ('${t}', OLD.${key}, 'd', sync_hlc(), '{}');
        INSERT INTO sync_tomb(tbl, row, hlc, data) VALUES ('${t}', CAST(OLD.${key} AS TEXT), ${last}, json_object(${pairs('OLD')}))
          ON CONFLICT DO UPDATE SET hlc = excluded.hlc, data = excluded.data;
      END;`)
  }
}

export interface Op {
  /** Table, row, and what happened: i = new, u = changed fields, d = deleted. */
  t: string
  r: string
  o: 'i' | 'u' | 'd'
  /** When (hybrid logical clock). */
  h: string
  /** The new values. */
  d: Record<string, string | number | null>
}

/** The oldest changes that were not sent yet. `upTo` is given to `sent` once the service has them. */
export function pending(db: DB, limit = 500): { ops: Op[]; upTo: number } {
  const rows = db.prepare('SELECT seq, tbl, row, op, hlc, data FROM sync_out ORDER BY seq LIMIT ?').all(limit) as
    { seq: number; tbl: string; row: string; op: Op['o']; hlc: string; data: string }[]
  return { ops: rows.map((r) => ({ t: r.tbl, r: r.row, o: r.op, h: r.hlc, d: JSON.parse(r.data) as Op['d'] })), upTo: rows.length ? rows[rows.length - 1].seq : 0 }
}

export function sent(db: DB, upTo: number): void {
  db.prepare('DELETE FROM sync_out WHERE seq <= ?').run(upTo)
}

export function waiting(db: DB): number {
  return (db.prepare('SELECT count(*) AS c FROM sync_out').get() as { c: number }).c
}
