import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { ApiResult, Role, SessionUser } from '@shared/types'
import { canCall, DEV_CHANNELS, STOCK_CHANNELS } from '@shared/access'
import { AppError } from './errors'
import { reasonOf } from '@shared/exceptions'
import { currentUser } from './session'

type Access = 'public' | 'user' | Role | 'dev' | 'stock'

// Channels that change data. After one succeeds, every window is told to reload (live data, no refresh button).
const MUTATION = /:(create|update|delete|save|receive|openBox|moveBoxes|addProducts|discard|adjust|addPayment|void|import|restoreAuto|restoreFresh|generate|resetPassword|runNow|add)$/

let listener: (channel: string) => void = () => {}
/** Told about every change made on this laptop (the sync sends it). */
export function onChange(fn: (channel: string) => void): void {
  listener = fn
}

export function broadcastChange(channel: string): void {
  listener(channel)
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('data:changed', { channel })
}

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
        if (access === 'admin' && (user.role !== 'admin' || user.dev)) throw new AppError('forbidden')
        if ((access === 'dev') !== DEV_CHANNELS.includes(channel) || (access === 'dev' && !user.dev)) throw new AppError('forbidden')
        if ((access === 'stock') !== Object.prototype.hasOwnProperty.call(STOCK_CHANNELS, channel)) throw new AppError('forbidden')
        if (!canCall(user, channel)) throw new AppError('forbidden')
      }
      const data = await fn(payload, user as SessionUser, event)
      if (MUTATION.test(channel)) broadcastChange(channel)
      return { ok: true, data }
    } catch (err) {
      if (err instanceof AppError) return { ok: false, error: err.code, params: err.params }
      console.error(`[ipc:${channel}]`, err)
      // The technical text stays in the developer log; the screen says the reason in plain words.
      return { ok: false, error: 'internal', params: { reason: reasonOf(err) } }
    }
  })
}
