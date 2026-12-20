import { useState, type ReactNode } from 'react'
import { Popover, UnstyledButton } from '@mantine/core'
import { Plus } from 'lucide-react'

/**
 * A small optional detail shown as a chip (owner chose layout A for New sale, 2026-12-20): "+ Notes" while empty,
 * "Notes: …" once filled. A click opens its field in a small panel over the page, so the page never grows.
 * Use it for optional extras that most of the time stay empty.
 */
export function DetailChip({ label, value, children, width = 280 }: {
  label: string
  /** What is filled in, shortly; empty = not filled. */
  value?: string | null
  /** The field(s) shown in the panel; a function gets close(), e.g. to close once a day is picked. */
  children: ReactNode | ((close: () => void) => ReactNode)
  width?: number | 'auto'
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const filled = !!value?.trim()
  return (
    <Popover opened={open} onChange={setOpen} position="top-start" width={width} trapFocus shadow="md" offset={8}>
      <Popover.Target>
        <UnstyledButton className="detail-chip" data-filled={filled || undefined} onClick={() => setOpen((o) => !o)}>
          {filled ? (
            <>
              <span className="detail-chip-k">{label}:</span> <span className="detail-chip-v">{value}</span>
            </>
          ) : (
            <>
              <Plus size={13} /> {label}
            </>
          )}
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown>{typeof children === 'function' ? children(() => setOpen(false)) : children}</Popover.Dropdown>
    </Popover>
  )
}
