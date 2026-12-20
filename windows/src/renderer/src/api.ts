import i18n from './i18n'
import { reasonOf } from '@shared/exceptions'
import { reasonText } from './exceptions'
import { savedInButton, splitMessage, toast } from './toast'
import type { ApiResult } from '@shared/types'

export class ApiError extends Error {
  constructor(
    public code: string,
    public params?: Record<string, string | number>,
    public detail?: string
  ) {
    super(code)
  }
}

/** Call a main-process handler. Throws ApiError with a translatable code on failure. */
export async function call<T = unknown>(channel: string, payload?: unknown): Promise<T> {
  const res = (await window.api.invoke(channel, payload)) as ApiResult<T>
  if (res.ok) return res.data
  if (res.error === 'not_logged_in') window.dispatchEvent(new CustomEvent('cm:session-expired'))
  throw new ApiError(res.error, res.params, res.message)
}

/** Any error in plain words. A failure from outside the app (internet, disk, email...) says its reason (reasons.*); technical text never reaches the screen. */
export function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    const key = `errors.${err.code}`
    const reason = reasonText(err.params?.reason ?? err.params?.message ?? err.detail)
    return i18n.exists(key) ? i18n.t(key, { ...err.params, reason }) : i18n.t('errors.internal', { reason })
  }
  // A screen's own message (showError(new Error(t('...')))) is already in words and stays. Anything technical
  // (a TypeError, a failed IPC call, an error with a code) is logged and becomes its reason.
  const own = err instanceof Error && err.name === 'Error' && !(err as { code?: unknown }).code && reasonOf(err) === 'unknown' && !/remote method|::/.test(err.message)
  if (own) return err.message
  console.error('[shown as reason]', err)
  return i18n.t('errors.internal', { reason: reasonText(err) })
}

/** A problem, as the side card: 'Email failed' over 'There is no internet connection.' */
export function showError(err: unknown): void {
  toast({ kind: 'error', ...splitMessage(errorText(err)) })
}

/** Something worked. A plain save ('Saved') shows in the button that was pressed when it is still there; anything else, or when the window closed, as the side card. */
export function showOk(message: string): void {
  const card = (): void => void toast({ kind: 'ok', ...splitMessage(message) })
  if (message === i18n.t('common.saved')) savedInButton(card)
  else card()
}
