import { parseNo } from '@shared/numbers'

/** SQL: the number of invoice i as text ("A-3"). */
export const NO = "(i.letter || '-' || i.number)"

/** SQL: invoice i / patient p has the number that was typed (see noParams). A number alone matches every letter. */
export const NO_IS = '(i.number = @noN AND (@noL IS NULL OR i.letter = @noL))'
export const FILE_IS = "(p.file_no = @noL || '-' || @noT OR (@noL IS NULL AND (p.file_no = @noT OR p.file_no LIKE '_-' || @noT OR p.file_no LIKE '__-' || @noT)))"

export function noParams(q: string): { noN: number | null; noT: string | null; noL: string | null } {
  const p = parseNo(q)
  // noT: numbers are bound as reals, and 3.0 joined into text would be "3.0".
  return { noN: p?.n ?? null, noT: p ? String(p.n) : null, noL: p?.letter ?? null }
}
