import type { Lang } from './types'

/**
 * Times are stored as "14:05" (they sort correctly) and shown with AM / PM (ص / م in Arabic):
 * "2026-12-17 14:05:33" -> "2026-12-17 2:05:33 PM". Text without a time stays as it is.
 */
export function ampm(s: string, lang: Lang): string {
  return s.replace(/\b([01]\d|2[0-3])(:[0-5]\d(?::[0-5]\d)?)\b/, (_, h: string, rest: string) => {
    const pm = Number(h) >= 12
    return `${Number(h) % 12 || 12}${rest}\u00a0${lang === 'ar' ? (pm ? 'م' : 'ص') : pm ? 'PM' : 'AM'}`
  })
}
