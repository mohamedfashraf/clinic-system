import { useEffect, useState } from 'react'

/**
 * Live data: a counter that increases whenever data changes anywhere in the app (a sale, payment,
 * stock change...), when the window comes back into focus, and once a minute.
 * Add it to a page's loading effect dependencies and the page refreshes by itself.
 */
export function useLiveTick(): number {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let pending: ReturnType<typeof setTimeout> | null = null
    // Several changes in a row (e.g. a sale + its receipt) cause one reload.
    const bump = (): void => {
      if (pending) clearTimeout(pending)
      pending = setTimeout(() => setTick((t) => t + 1), 150)
    }
    const off = window.api.on('data:changed', bump)
    window.addEventListener('focus', bump)
    const timer = setInterval(bump, 60_000)
    return () => {
      off()
      window.removeEventListener('focus', bump)
      clearInterval(timer)
      if (pending) clearTimeout(pending)
    }
  }, [])
  return tick
}
