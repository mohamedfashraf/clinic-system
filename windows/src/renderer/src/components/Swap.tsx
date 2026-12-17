import { useEffect, useRef, type ReactNode } from 'react'

/**
 * An icon that changes (sun/moon, copy/check, online/offline) fades in from a soft blur instead of jumping.
 * Only when it changes: nothing moves when the page first shows it.
 */
export function Swap({ k, children }: { k: string | number | boolean; children: ReactNode }): JSX.Element {
  const first = useRef(true)
  useEffect(() => {
    first.current = false
  }, [])
  return (
    <span key={String(k)} className={first.current ? 'swap' : 'swap swap-in'}>
      {children}
    </span>
  )
}
