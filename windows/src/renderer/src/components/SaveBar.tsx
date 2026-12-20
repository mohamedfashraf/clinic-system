import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Group, Text } from '@mantine/core'
import { Check as IconCheck } from 'lucide-react'
import { showError } from '../api'

/**
 * The app's one save bar (owner, 2026-12-20: "use the new save we made for Settings, make it a component"). The same
 * dark bar with a light Save button everywhere:
 * - ChangesBar, on a page (Settings): shows only once something changed, Undo and Save, then "Saved" for a moment.
 * - FormSave, at the bottom of a pop-up: always there, Cancel and Save, and room at the start for something small
 *   such as "More options". It is the form's submit button, so Enter still saves.
 * Pop-ups never build their own Cancel/Save row: tests/ui-rules.test.ts checks it.
 */
export function ChangesBar({ dirty, onSave, onUndo }: { dirty: boolean; onSave: () => Promise<void>; onUndo: () => void }): JSX.Element {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (!done) return
    const h = setTimeout(() => setDone(false), 1_600)
    return () => clearTimeout(h)
  }, [done])
  useEffect(() => {
    if (dirty) setDone(false)
  }, [dirty])
  const save = (): void => {
    setBusy(true)
    onSave().then(() => setDone(true), showError).finally(() => setBusy(false))
  }
  const shown = dirty || done
  return (
    <div className="changes-bar" data-shown={shown || undefined} data-done={done && !dirty ? '' : undefined} role="status" aria-hidden={!shown}>
      {done && !dirty ? (
        <Group gap={8} wrap="nowrap"><IconCheck size={16} /><Text size="sm" fw={600}>{t('common.saved')}</Text></Group>
      ) : (
        <>
          <span className="changes-dot" />
          <Text size="sm" fw={600} style={{ flex: 1 }}>{t('settings.unsaved')}</Text>
          <Button size="compact-md" variant="default" className="cb-undo" onClick={onUndo} disabled={busy} tabIndex={shown ? 0 : -1}>{t('settings.undo')}</Button>
          <Button size="compact-md" className="cb-save" onClick={save} loading={busy} tabIndex={shown ? 0 : -1}>{t('common.save')}</Button>
        </>
      )}
    </div>
  )
}

export function FormSave({ onCancel, disabled, loading, start, label }: {
  /** Leave out where there is nothing to cancel (Esc and the ✕ still close the pop-up). */
  onCancel?: () => void
  disabled?: boolean
  loading?: boolean
  /** Something small at the start of the bar, e.g. the "More options" button. */
  start?: ReactNode
  /** Another word than Save (e.g. "Send"). */
  label?: string
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="form-foot">
      <div className="changes-bar" data-shown="" data-form="">
        <div className="cb-start">{start}</div>
        {onCancel && <Button size="compact-md" variant="default" className="cb-undo" onClick={onCancel}>{t('common.cancel')}</Button>}
        <Button size="compact-md" type="submit" className="cb-save" disabled={disabled} loading={loading}>{label ?? t('common.save')}</Button>
      </div>
    </div>
  )
}
