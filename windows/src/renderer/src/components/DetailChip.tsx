import { useState, type ReactNode } from 'react'
import { Button, Popover, Textarea, TextInput, UnstyledButton } from '@mantine/core'
import { Check, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'

/**
 * A small optional detail shown as a chip (owner chose layout A for New sale, 2026-12-20): "+ Notes" while empty,
 * "Notes: …" once filled. A click opens a small panel over the page, so the page never grows.
 * Every panel looks the same (owner chose A, 2026-12-20): its name on top with "Clear" (or a hint), then quick picks
 * that close it with one click (`PickList`), and typing only for something new. Nothing inside ever opens a second
 * box that sticks out of the panel. Use it for optional extras that most of the time stay empty.
 */
export function DetailChip({ label, value, onClear, hint, children, width = 280 }: {
  label: string
  /** What is filled in, shortly; empty = not filled. */
  value?: string | null
  /** Shows "Clear" on top while filled. */
  onClear?: () => void
  /** A short note on top instead of "Clear", e.g. who can see it. */
  hint?: string
  /** The panel's content; a function gets close(), e.g. to close once something is picked. */
  children: ReactNode | ((close: () => void) => ReactNode)
  width?: number | 'auto'
}): JSX.Element {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const filled = !!value?.trim()
  const close = (): void => setOpen(false)
  return (
    <Popover opened={open} onChange={setOpen} position="top" width={width} trapFocus shadow="md" offset={10} withArrow arrowSize={10} classNames={{ dropdown: 'detail-pop' }}>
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
      <Popover.Dropdown>
        <div className="detail-head">
          <span className="detail-head-k">{label}</span>
          {hint ? (
            <span className="detail-head-hint">{hint}</span>
          ) : (
            filled &&
            onClear && (
              <Button size="compact-xs" variant="subtle" color="gray" onClick={() => { onClear(); close() }}>
                {t('common.clearOne')}
              </Button>
            )
          )}
        </div>
        {typeof children === 'function' ? children(close) : children}
      </Popover.Dropdown>
    </Popover>
  )
}

/** Quick picks in a detail panel: one click picks and closes. With `other`, a field under them for something new
 *  (typing also narrows the list; Enter picks what was typed). */
export function PickList({ items, value, onPick, other }: {
  items: { value: string; label?: string }[]
  value: string
  onPick: (v: string) => void
  /** Placeholder of the field for something new; leave out for a fixed list. */
  other?: string
}): JSX.Element {
  const [typed, setTyped] = useState('')
  const q = typed.trim().toLowerCase()
  const all = value && !items.some((i) => i.value === value) ? [{ value }, ...items] : items
  const shown = (q ? all.filter((i) => (i.label ?? i.value).toLowerCase().includes(q)) : all).slice(0, 6)
  return (
    <>
      {shown.map((i) => (
        <UnstyledButton key={i.value} className="pick-row" data-selected={i.value === value || undefined} onClick={() => onPick(i.value)}>
          <span className="pick-row-k">{i.label ?? i.value}</span>
          {i.value === value && <Check size={15} />}
        </UnstyledButton>
      ))}
      {other && (
        <>
          {/* what is typed can be picked with a click too, not only with Enter */}
          {q && !all.some((i) => (i.label ?? i.value).toLowerCase() === q) && (
            <UnstyledButton className="pick-row" onClick={() => onPick(typed.trim())}>
              <span className="pick-row-k">
                <Plus size={13} /> {typed.trim()}
              </span>
            </UnstyledButton>
          )}
          {(shown.length > 0 || q) && <div className="pick-sep" />}
          <TextInput
            className="pick-other"
            placeholder={other}
            value={typed}
            onChange={(e) => setTyped(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && typed.trim()) onPick(typed.trim())
            }}
            data-autofocus
          />
        </>
      )}
    </>
  )
}

/** A note in a detail panel: the text box and one Done button the whole width of the panel. */
export function NoteBox({ value, onChange, close }: { value: string; onChange: (v: string) => void; close: () => void }): JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="detail-body">
      <Textarea autosize minRows={3} maxRows={8} value={value} onChange={(e) => onChange(e.currentTarget.value)} data-autofocus />
      <Button fullWidth mt={8} onClick={close}>
        {t('common.done')}
      </Button>
    </div>
  )
}
