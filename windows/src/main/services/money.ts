import type { Amounts } from '@shared/types'
import type { DB } from '../db'
import { round2 } from '../util'
import { getSettings } from './settings'

/*
 * Money in different currencies is never added together or converted: every total is a list with one amount
 * per currency, the clinic's main currency first. A sale's currency is NULL when it was made in the main currency.
 */

/** SQL: the currency of invoice i. Needs the @base parameter. */
export const CUR = 'COALESCE(i.currency, @base)'

export function baseCurrency(db: DB): string {
  return getSettings(db).currency
}

/** Rows of { c: currency, s: sum } -> amounts (main currency first, zeros dropped). */
export function toAmounts(rows: { c: string; s: number | null }[], base: string): Amounts {
  const by = new Map<string, number>()
  for (const r of rows) by.set(r.c, (by.get(r.c) ?? 0) + (r.s ?? 0))
  return [...by]
    .map(([currency, amount]) => ({ currency, amount: round2(amount) }))
    .filter((a) => Math.abs(a.amount) > 0.001)
    .sort((a, b) => Number(b.currency === base) - Number(a.currency === base) || a.currency.localeCompare(b.currency))
}

export const amountIn = (a: Amounts, currency: string): number => a.find((x) => x.currency === currency)?.amount ?? 0
