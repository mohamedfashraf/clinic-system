import { createHash } from 'crypto'
import type { DB } from '../db'
import { keyOf, LOCAL_SETTINGS, sharedColumns, SYNC_TABLES } from './log'

/*
 * "Do all laptops have the same data?" Each laptop sums up what it shares with the others: per table the number of rows
 * and a short code made from every shared value. Two laptops that received the same changes have the same codes
 * (the very rule the sync tests use to call two databases identical). The codes say nothing about the data itself.
 */
export interface Fingerprint {
  /** All tables together. */
  h: string
  /** Per table: [rows, code]. */
  t: Record<string, [number, string]>
}

const plain = (v: unknown): unknown => (v instanceof Uint8Array ? Buffer.from(v).toString('hex') : v)

export function fingerprint(db: DB): Fingerprint {
  const t: Fingerprint['t'] = {}
  const all = createHash('sha256')
  for (const table of SYNC_TABLES) {
    const key = keyOf(table)
    // Stock left in a box is kept by a trigger from its movements, so it must match too.
    const cols = [key, ...sharedColumns(db, table), ...(table === 'batches' ? ['qty_remaining', 'status'] : [])]
    const only = table === 'settings' ? ` WHERE key NOT IN (${LOCAL_SETTINGS.map((k) => `'${k}'`).join(', ')})` : ''
    const rows = db.prepare(`SELECT ${cols.join(', ')} FROM ${table}${only} ORDER BY ${key}`).raw(true).all() as unknown[][]
    const h = createHash('sha256')
    // In pieces: one big text per table is fast on the iPad too, without holding the whole table twice.
    let part = ''
    for (const r of rows) {
      part += JSON.stringify(r.map(plain)) + '\n'
      if (part.length > 1 << 16) {
        h.update(part)
        part = ''
      }
    }
    h.update(part)
    const code = h.digest('hex').slice(0, 12)
    t[table] = [rows.length, code]
    all.update(`${table}:${rows.length}:${code};`)
  }
  return { h: all.digest('hex').slice(0, 16), t }
}

/** The tables where two fingerprints differ. */
export const differs = (a: Fingerprint, b: Fingerprint): string[] =>
  SYNC_TABLES.filter((x) => JSON.stringify(a.t[x]) !== JSON.stringify(b.t[x]))
