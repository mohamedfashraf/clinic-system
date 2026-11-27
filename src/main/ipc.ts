import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { ApiResult, Role, SessionUser } from '@shared/types'
import { AppError } from './errors'
import { currentUser } from './session'

type Access = 'public' | 'user' | Role

let allowedOrigin: (url: string) => boolean = () => true
export function setAllowedOrigin(fn: (url: string) => boolean): void {
  allowedOrigin = fn
}

/**
 * Register an IPC handler. Every call is checked for origin, login and role,
 * and errors are returned as { ok:false, error:code } so the UI can translate them.
 */
export function handle<P = unknown, R = unknown>(
  channel: string,
  access: Access,
  fn: (payload: P, user: SessionUser, event: IpcMainInvokeEvent) => R | Promise<R>
): void {
  ipcMain.handle(channel, async (event, payload: P): Promise<ApiResult<R>> => {
    try {
      const url = event.senderFrame?.url ?? ''
      if (!allowedOrigin(url)) throw new AppError('forbidden')
      const user = currentUser()
      if (access !== 'public') {
        if (!user) throw new AppError('not_logged_in')
        if (access === 'admin' && user.role !== 'admin') throw new AppError('forbidden')
      }
      const data = await fn(payload, user as SessionUser, event)
      return { ok: true, data }
    } catch (err) {
      if (err instanceof AppError) return { ok: false, error: err.code, params: err.params }
      console.error(`[ipc:${channel}]`, err)
      return { ok: false, error: 'internal', message: err instanceof Error ? err.message : String(err) }
    }
  })
}
