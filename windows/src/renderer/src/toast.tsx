import { notifications } from '@mantine/notifications'
import type { ReactNode } from 'react'
import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react'
import i18n from './i18n'

/**
 * Every pop-up message (owner chose "B + C", 2026-12-20):
 * - B: a white card in the top corner (right in English, left in Arabic) with a small icon square, a short title and
 *   one sentence. A thin line runs out while it waits; hovering stops it.
 * - C: a save whose button is still on screen shows "✓ Saved" in that button for 2 s instead (savedInButton below).
 */
export type ToastKind = 'ok' | 'error' | 'warn' | 'info'

const ICONS = { ok: CircleCheck, error: CircleAlert, warn: TriangleAlert, info: Info }

export function toast(o: { kind: ToastKind; title: ReactNode; text?: ReactNode; life?: number | false; id?: string; width?: number }): string {
  const Icon = ICONS[o.kind]
  const life = o.life ?? (o.kind === 'ok' ? 4000 : o.kind === 'info' ? 6000 : 8000)
  return notifications.show({
    id: o.id,
    title: o.title,
    message: o.text ?? '',
    icon: <Icon size={16} />,
    autoClose: life,
    className: `cm-toast cm-toast-${o.kind}${o.text ? '' : ' cm-toast-short'}`,
    style: { ['--life' as string]: life ? `${life}ms` : '0ms', ...(o.width && { width: o.width }) }
  })
}

/** "Email failed: there is no internet connection" -> title "Email failed", text "There is no internet connection." */
export function splitMessage(s: string): { title: string; text?: string } {
  const i = s.indexOf(': ')
  if (i < 2 || i > 60) return { title: s }
  const rest = s.slice(i + 2).trim()
  return { title: s.slice(0, i), text: rest.charAt(0).toLocaleUpperCase() + rest.slice(1) + (/[.!?؟)]$/.test(rest) ? '' : '.') }
}

// ---------- C: the button that was pressed says it was done ----------

let pressed: { el: HTMLElement; at: number } | null = null
if (typeof document !== 'undefined')
  document.addEventListener('pointerdown', (e) => {
    const b = (e.target as Element | null)?.closest?.('button')
    if (b) pressed = { el: b as HTMLElement, at: Date.now() }
  }, true)
if (typeof document !== 'undefined')
  // Enter in a form: its save button counts as pressed.
  document.addEventListener('submit', (e) => {
    const b = (e as SubmitEvent).submitter ?? (e.target as HTMLFormElement).querySelector('button[type=submit]')
    if (b) pressed = { el: b as HTMLElement, at: Date.now() }
  }, true)

/**
 * Shows "✓ Saved" (or `label`) over the button that was pressed for this, when it is still on screen a moment later
 * (a window that closes after saving takes its button away: then `otherwise` runs, the side card).
 * Only an attribute is set (React does not manage it), so the button itself is never rebuilt.
 */
export function savedInButton(otherwise: () => void, label = i18n.t('common.saved')): void {
  const p = pressed
  pressed = null
  if (!p || Date.now() - p.at > 15_000) return otherwise()
  // Closing windows fade out for ~200 ms before they go.
  setTimeout(() => {
    const r = p.el.getBoundingClientRect()
    const gone = !p.el.isConnected || r.width < 56 || r.height === 0 || !!p.el.closest('[data-closing], [aria-hidden="true"]')
    if (gone) return otherwise()
    p.el.setAttribute('data-done', label)
    setTimeout(() => p.el.removeAttribute('data-done'), 2000)
  }, 300)
}
