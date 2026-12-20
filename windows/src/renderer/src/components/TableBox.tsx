import type { ReactNode } from 'react'

/**
 * The part of a page that scrolls (owner, 2026-12-20: "pages fit the screen, only tables scroll"). Put a card's table
 * (and its loading shape / empty note) inside; the card gets className="fill fits". On a laptop or iPad the page then
 * stands still: title, filters and page numbers stay, only these rows scroll, with the header row kept on top.
 * iPhone and very short windows scroll the whole page as before (html.fit is off there, see Layout).
 */
export function TableBox({ children, className }: { children: ReactNode; className?: string }): JSX.Element {
  return <div className={`table-box${className ? ' ' + className : ''}`}>{children}</div>
}
