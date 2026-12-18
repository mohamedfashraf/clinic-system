/*
 * From Uiverse.io by dexter-st - https://uiverse.io/dexter-st/spotty-rattlesnake-59
 * MIT License, Copyright (c) dexter-st
 *
 * The "Save & create receipt" button as a receipt coming out of a printer slot (styles: `.rp-*` in styles.css).
 * Idle: the paper sticks out and wiggles now and then. Hover: it comes out further and shows the total.
 * Saving: it prints all the way out. Disabled: the paper stays still and greyed.
 */
import { Check as IconCheck } from 'lucide-react'

export function ReceiptPrinter({ label, amount, busyLabel, busy, disabled }: { label: string; amount: string; busyLabel: string; busy: boolean; disabled: boolean }): React.JSX.Element {
  return (
    <div className="rp" data-busy={busy || undefined} data-disabled={disabled || undefined}>
      <div className="rp-cutout-wrapper">
        <div className="rp-cutout" />
      </div>
      <div className="rp-paper-wrapper">
        <div className="rp-sec">
          <button type="submit" className="rp-paper" disabled={disabled || busy} aria-busy={busy || undefined} aria-label={label}>
            <span className="rp-txt rp-busy" aria-hidden>
              {busyLabel}
            </span>
            <span className="rp-txt rp-amount num" aria-hidden>
              {amount}
            </span>
            <span className="rp-txt rp-hov" aria-hidden>
              <IconCheck size={18} />
              {label}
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
