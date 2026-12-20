/**
 * Dashboard cards show only whole rows (owner, 2026-12-20): no half row, no scrollbar, no arrow. A card marked
 * `.whole` (it clips, styles.css) makes the rows that do not end inside it invisible; "View all" (or the count) leads to
 * the rest. Invisible, not removed: removing would shrink the card and change which rows fit. Only when pages fit the
 * screen (html.fit); an iPhone scrolls the page, so every row is shown there.
 */
export function fitWholeRows(): void {
  const fit = document.documentElement.classList.contains('fit')
  for (const card of document.querySelectorAll<HTMLElement>('.whole')) {
    const bottom = card.getBoundingClientRect().bottom - parseFloat(getComputedStyle(card).paddingBottom || '0') + 1
    let cut = false
    card.querySelectorAll<HTMLElement>('.rows > *, tbody > tr').forEach((r, i) => {
      // The first row always stays; after it, a row that does not end inside the card goes, and every row after it.
      cut = fit && i > 0 && (cut || r.getBoundingClientRect().bottom > bottom)
      const v = cut ? 'hidden' : ''
      if (r.style.visibility !== v) r.style.visibility = v
    })
  }
}
