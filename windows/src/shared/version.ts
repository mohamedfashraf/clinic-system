/** "0.8.10" is newer than "0.8.9": compared number by number. Anything unreadable counts as 0. */
export function isNewer(a: string | null | undefined, than: string | null | undefined): boolean {
  const p = (v: string | null | undefined): number[] => String(v ?? '').split('.').map((x) => parseInt(x, 10) || 0)
  const x = p(a), y = p(than)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  }
  return false
}
