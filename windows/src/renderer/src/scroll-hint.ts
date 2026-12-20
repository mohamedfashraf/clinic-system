/**
 * "There is more below" (owner, 2026-12-20): anything that scrolls (the page, a table's box, a list in Insights, a tab
 * in Settings) gets data-more while part of it is still below. styles.css then shows a small arrow bouncing at the
 * bottom middle; it goes away at the end. One watcher for the whole app, so every page and box gets it.
 */
import { fitWholeRows } from './whole-rows'

const SEL = '.page-scroll, .table-box, .insight-rows, .mantine-Tabs-panel, .mantine-Card-root.fill, .mantine-Modal-body, .mantine-Drawer-body'

/**
 * Pop-ups (owner: no scrolling pop-ups): the button row at the very bottom of a pop-up stays in view while its middle
 * scrolls. It is found, not marked by hand: the last thing in the pop-up, when it is a row with a button in it.
 */
function markFoot(body: Element): void {
  if (body.querySelector('.form-foot')) return // the shared save bar (SaveBar.tsx) keeps itself in view
  let el: Element | null = body
  while (el && !el.classList.contains('mantine-Group-root') && el.lastElementChild) el = el.lastElementChild
  const foot = el && el !== body && el.classList.contains('mantine-Group-root') && el.querySelector('button') ? el : null
  body.querySelectorAll('.modal-foot').forEach((x) => x !== foot && x.classList.remove('modal-foot'))
  if (foot && !foot.classList.contains('modal-foot')) foot.classList.add('modal-foot')
}

function check(el: Element): void {
  const h = el as HTMLElement
  const y = getComputedStyle(h).overflowY
  const scrolls = (y === 'auto' || y === 'scroll') && h.clientHeight >= 120
  const more = scrolls && h.scrollHeight - h.scrollTop - h.clientHeight > 12
  if (more !== h.hasAttribute('data-more')) h.toggleAttribute('data-more', more)
}

export function watchScrollHints(): () => void {
  let queued = 0
  const all = (): void => {
    queued = 0
    document.querySelectorAll('.mantine-Modal-body, .mantine-Drawer-body').forEach(markFoot)
    fitWholeRows()
    document.querySelectorAll(SEL).forEach(check)
  }
  const soon = (): void => {
    if (!queued) queued = requestAnimationFrame(all)
  }
  const onScroll = (e: Event): void => {
    if (e.target instanceof Element && e.target.matches(SEL)) check(e.target)
  }
  document.addEventListener('scroll', onScroll, true)
  window.addEventListener('resize', soon)
  // Pages load, lists fill, tabs switch: look again (once per frame at most).
  const mo = new MutationObserver(soon)
  mo.observe(document.body, { childList: true, subtree: true })
  soon()
  return () => {
    document.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('resize', soon)
    mo.disconnect()
    if (queued) cancelAnimationFrame(queued)
  }
}
