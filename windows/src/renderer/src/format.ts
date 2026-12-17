import { docNo } from '@shared/numbers'
import { ampm } from '@shared/time'
import type { Amounts } from '@shared/types'
import i18n from './i18n'

const AR_CURRENCY: Record<string, string> = { EGP: 'ج.م', SAR: 'ر.س', AED: 'د.إ', KWD: 'د.ك', QAR: 'ر.ق', JOD: 'د.أ', USD: '$', EUR: '€' }

let currency = 'EGP'
export function setCurrency(c: string): void {
  currency = c || 'EGP'
}

/** Format money. `cur` = the amount's own currency (default: the clinic's main currency). */
export function money(n: number | null | undefined, cur?: string | null): string {
  const v = Number(n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const code = cur || currency
  const c = i18n.language === 'ar' ? (AR_CURRENCY[code] ?? code) : code
  return `${v} ${c}`
}

/** A round amount beside a chart: "6,000". */
export const axisMoney = (n: number): string => n.toLocaleString('en-US')

/** The currency as written next to amounts: "EGP", or "ج.م" in Arabic. */
export function currencyLabel(code: string): string {
  return i18n.language === 'ar' ? (AR_CURRENCY[code] ?? code) : code
}

export function mainCurrency(): string {
  return currency
}

/** Amounts as plain text: "9,500.00 EGP + 110.00 USD". */
export function amountsText(a: Amounts): string {
  return a.length ? a.map((x) => money(x.amount, x.currency)).join(' + ') : money(0)
}

export function qty(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '')
}

export function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** Date -> 'YYYY-MM-DD' (local). */
export function ymd(d: Date | null | undefined): string | null {
  if (!d) return null
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function parseYmd(s: string | null | undefined): Date | null {
  if (!s) return null
  const d = new Date(s.slice(0, 10) + 'T00:00:00')
  return isNaN(d.getTime()) ? null : d
}

export function today(): string {
  return ymd(new Date())!
}

export function addDays(s: string, days: number): string {
  const d = parseYmd(s)!
  d.setDate(d.getDate() + days)
  return ymd(d)!
}

/** Date and time without the seconds: "2026-12-17 2:05 PM". */
export function short(dt: string | null | undefined): string {
  return dt ? clock(dt.slice(0, 16)) : '—'
}

/** Any stored date-time or time, shown with AM / PM. */
export function clock(dt: string): string {
  return ampm(dt, i18n.language === 'ar' ? 'ar' : 'en')
}

/** Only the time of a stored date-time: "2:05 PM". */
export function timeOf(dt: string): string {
  return clock(dt.slice(11, 16))
}

export function daysUntil(s: string): number {
  return Math.round((parseYmd(s)!.getTime() - parseYmd(today())!.getTime()) / 86_400_000)
}

export function age(birth: string | null): number | null {
  const b = parseYmd(birth)
  if (!b) return null
  const n = new Date()
  let a = n.getFullYear() - b.getFullYear()
  if (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) a--
  return a
}

export { docNo } from '@shared/numbers'

/** Patient file number as shown everywhere: "A-2" -> "A-0002". */
export function fileNo(n: string | null | undefined): string {
  return docNo(n)
}

/** Second line under a patient's name: file number and phone. */
export function patientLine(p: { file_no?: string | null; phone?: string | null }): string {
  return [fileNo(p.file_no), p.phone].filter(Boolean).join('  ·  ')
}
