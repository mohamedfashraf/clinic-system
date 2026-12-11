import type { DB } from '../db'

/**
 * Hybrid logical clock: "<ms, 15 digits>-<counter, 5 digits>-<laptop, 4 digits>", compared as text. It follows the PC's
 * clock but never goes back and is always later than anything this laptop has seen, so "newest wins" also works
 * when a laptop's clock is a little wrong.
 */
interface State {
  ms: number
  n: number
  dev: number
  applying: boolean
}
const states = new WeakMap<DB, State>()

const fmt = (ms: number, n: number, dev: number): string =>
  `${String(ms).padStart(15, '0')}-${String(n).padStart(5, '0')}-${String(dev).padStart(4, '0')}`

function state(db: DB): State {
  const s = states.get(db)
  if (!s) throw new Error('clock not started')
  return s
}

export function startClock(db: DB, dev: number): void {
  const had = states.has(db)
  const last = (db.prepare("SELECT v FROM sync_state WHERE k = 'hlc'").get() as { v: string } | undefined)?.v ?? ''
  const top = (db.prepare('SELECT MAX(hlc) AS h FROM sync_clock').get() as { h: string | null }).h ?? ''
  const max = last > top ? last : top
  states.set(db, { ms: Number(max.slice(0, 15)) || 0, n: Number(max.slice(16, 21)) || 0, dev, applying: false })
  if (had) return
  db.function('sync_hlc', { directOnly: false }, () => tick(db))
  db.function('sync_applying', { directOnly: false }, () => (state(db).applying ? 1 : 0))
}

/** The next stamp of this laptop. */
export function tick(db: DB, now = Date.now()): string {
  const s = state(db)
  if (now > s.ms) {
    s.ms = now
    s.n = 0
  } else s.n++
  if (s.n > 99999) {
    s.ms++
    s.n = 0
  }
  return fmt(s.ms, s.n, s.dev)
}

/** A stamp seen from another laptop: everything written here from now on is later than it. */
export function observe(db: DB, hlc: string): void {
  const s = state(db)
  const ms = Number(hlc.slice(0, 15))
  const n = Number(hlc.slice(16, 21))
  if (ms > s.ms || (ms === s.ms && n > s.n)) {
    s.ms = ms
    s.n = n
  }
}

export function saveClock(db: DB): void {
  const s = state(db)
  db.prepare("INSERT INTO sync_state(k, v) VALUES ('hlc', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(fmt(s.ms, s.n, s.dev))
}

/** Run `fn` without recording its changes (they came from another laptop). */
export function quietly<T>(db: DB, fn: () => T): T {
  const s = state(db)
  const was = s.applying
  s.applying = true
  try {
    return fn()
  } finally {
    s.applying = was
  }
}

export const HLC = /^\d{15}-\d{5}-\d{4}$/
