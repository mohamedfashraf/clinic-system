import { useRef } from 'react'

/**
 * The last thing a pop-up or slider showed. While it closes its value is already null: without this its content
 * (and width) vanish during the fade, which looks like a glitch.
 */
export function useKept<T>(value: T | null): T | null {
  const last = useRef(value)
  if (value !== null) last.current = value
  return last.current
}
