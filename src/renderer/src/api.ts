import { notifications } from '@mantine/notifications'
import i18n from './i18n'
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

export function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    const key = `errors.${err.code}`
    return i18n.exists(key)
      ? i18n.t(key, { ...err.params, message: err.params?.message ?? err.detail ?? '' })
      : `${err.code}${err.detail ? ': ' + err.detail : ''}`
  }
  return String((err as Error)?.message ?? err)
}

export function showError(err: unknown): void {
  notifications.show({ color: 'red', title: '⚠', message: errorText(err), autoClose: 7000 })
}

export function showOk(message: string): void {
  notifications.show({ color: 'teal', message, autoClose: 3000 })
}
