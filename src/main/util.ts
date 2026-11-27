const pad = (n: number): string => String(n).padStart(2, '0')

/** Local date-time as 'YYYY-MM-DD HH:MM:SS' (what we store in SQLite). */
export function nowLocal(d = new Date()): string {
  return `${todayLocal(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** Local date as 'YYYY-MM-DD'. */
export function todayLocal(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function addDays(date: string, days: number): string {
  const d = new Date(date.slice(0, 10) + 'T00:00:00')
  d.setDate(d.getDate() + days)
  return todayLocal(d)
}

/** Round money/quantities to 2 decimals, avoiding float noise. */
export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

export function stampForFile(d = new Date()): string {
  return `${todayLocal(d).replace(/-/g, '')}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

/** Make a string safe to use inside a Windows file name. */
export function safeFileName(s: string): string {
  return s.replace(/[<>:"/\|?*\u0000-\u001f]/g, '').replace(/\s+/g, '_').slice(0, 60) || 'file'
}

export function trimOrNull(v: unknown): string | null {
  if (v === undefined || v === null) return null
  const s = String(v).trim()
  return s === '' ? null : s
}

export function num(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''))
  return Number.isFinite(n) ? n : fallback
}
