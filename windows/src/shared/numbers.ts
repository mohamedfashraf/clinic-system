/*
 * Invoice and file numbers carry the letter of the laptop that made them, so two laptops never give the same number:
 * stored and sent as "A-3", shown as "A-0003".
 */

/** "A-3" -> "A-0003", "A-3-2" (second receipt of invoice A-3) -> "A-0003-2". */
export function docNo(n: string | number | null | undefined): string {
  return String(n ?? '').replace(/^([A-Z]+-)?(\d+)/, (_, letter: string | undefined, d: string) => (letter ?? '') + d.padStart(4, '0'))
}

/** What someone typed to find a number: "A-0003", "a3", "#0003", "3", "A-3-2". Null when it isn't a number. */
export function parseNo(q: string): { letter: string | null; n: number } | null {
  const m = /^#?([a-z]{0,2})-?0*(\d{1,9})(?:-\d+)?$/i.exec(q.trim())
  return m ? { letter: m[1] ? m[1].toUpperCase() : null, n: Number(m[2]) } : null
}
