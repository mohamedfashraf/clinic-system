/*
 * From Uiverse.io by dexter-st - https://uiverse.io/dexter-st/spotty-rattlesnake-59
 * MIT License, Copyright (c) dexter-st
 *
 * The "Save & create receipt" button as a receipt coming out of a printer slot (styles: `.rp-*` in styles.css).
 * Idle: the paper sticks out and wiggles now and then. Hover: it comes out further and shows a small receipt (the items
 * and the total). Saving: it prints all the way out. Disabled: the paper stays still and greyed.
 */
import { Check as IconCheck } from 'lucide-react'

export interface SlipLine {
  name: string
  amount: string
}

export function ReceiptPrinter({ label, amount, totalLabel, moreLabel, items, busyLabel, busy, disabled }: {
  label: string
  amount: string
  totalLabel: string
  /** "+N more", for the items that do not fit. */
  moreLabel: (n: number) => string
  items: SlipLine[]
  busyLabel: string
  busy: boolean
  disabled: boolean
}): React.JSX.Element {
  // Two rows fit on the paper: two items, or the first one and "+N more".
  const shown = items.length <= 2 ? items : items.slice(0, 1)
  return (
    <div className="rp" data-busy={busy || undefined} data-disabled={disabled || undefined}>
      <div className="rp-cutout-wrapper">
        <div className="rp-cutout" />
      </div>
      <div className="rp-paper-wrapper">
        <div className="rp-sec">
          <button type="submit" className="rp-paper" disabled={disabled || busy} aria-busy={busy || undefined} aria-label={label}>
            <span className="rp-slip" aria-hidden>
              {shown.map((l, i) => (
                <span key={i} className="rp-row rp-item">
                  <span className="rp-name">{l.name}</span>
                  <span className="num">{l.amount}</span>
                </span>
              ))}
              {items.length > 2 && <span className="rp-row rp-item">{moreLabel(items.length - 1)}</span>}
              <span className="rp-rule" />
              <span className="rp-row rp-total">
                <span>{totalLabel}</span>
                <span className="num">{amount}</span>
              </span>
            </span>
            <span className="rp-txt rp-hov" aria-hidden>
              <IconCheck size={18} />
              {label}
            </span>
            <span className="rp-txt rp-busy" aria-hidden>
              {busyLabel}
            </span>
          </button>
        </div>
      </div>
      <div className="rp-shadow-wrapper">
        <div className="rp-shadow" />
      </div>
      <div className="rp-cutter-wrapper">
        <div className="rp-cutter" />
      </div>
    </div>
  )
}
