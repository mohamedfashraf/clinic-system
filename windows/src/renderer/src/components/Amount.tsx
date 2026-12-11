import type { Amounts } from '@shared/types'
import { money } from '../format'

/** Money in one or more currencies: "9,500.00 EGP + 110.00 USD". Never converted or added together. */
export function Amount({ a, stacked }: { a: Amounts; stacked?: boolean }): JSX.Element {
  if (a.length === 0) return <span className="num">{money(0)}</span>
  return (
    <>
      {a.map((x, i) => (
        <span key={x.currency} className={stacked ? 'num amount-line' : 'num'}>
          {!stacked && i > 0 && ' + '}
          {money(x.amount, x.currency)}
        </span>
      ))}
    </>
  )
}
