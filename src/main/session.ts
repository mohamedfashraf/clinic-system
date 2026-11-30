import type { DB } from './db'
import type { SessionUser } from '@shared/types'
import { AppError } from './errors'

/** In-memory session. The master key and open DB exist only while someone is logged in. */
interface State {
  db: DB | null
  mk: Buffer | null
  user: SessionUser | null
}

const state: State = { db: null, mk: null, user: null }

export function setSession(db: DB, mk: Buffer, user: SessionUser): void {
  state.db = db
  state.mk = mk
  state.user = user
}

export function setUser(user: SessionUser): void {
  state.user = user
}

export function currentUser(): SessionUser | null {
  return state.user
}

export function getDb(): DB {
  if (!state.db) throw new AppError('not_logged_in')
  return state.db
}

export function getMasterKey(): Buffer {
  if (!state.mk) throw new AppError('not_logged_in')
  return state.mk
}

export function hasOpenDb(): boolean {
  return state.db !== null
}

let closing: () => void = () => {}
/** Runs before the database is closed (stops the sync). */
export function onSessionClosing(fn: () => void): void {
  closing = fn
}

/** Close the database and wipe the key from memory. */
export function clearSession(): void {
  closing()
  try {
    state.db?.close()
  } catch {
    /* already closed */
  }
  state.mk?.fill(0)
  state.db = null
  state.mk = null
  state.user = null
}
