/**
 * "It worked", shown where it happened: the row (or block) that was just saved pulses once, softly.
 * Mark the element with data-pulse="<key>" and call pulse("<key>") after the save. The list usually reloads first,
 * so the element is looked for again for a moment.
 */
export function pulse(key: string): void {
  let tries = 0
  const go = (): void => {
    const el = document.querySelector<HTMLElement>(`[data-pulse="${CSS.escape(key)}"]`)
    if (!el) {
      if (tries++ < 20) setTimeout(go, 100)
      return
    }
    el.classList.remove('pulse')
    void el.offsetWidth // restart the animation if it is still running
    el.classList.add('pulse')
    setTimeout(() => el.classList.remove('pulse'), 1000)
  }
  setTimeout(go, 60)
}
