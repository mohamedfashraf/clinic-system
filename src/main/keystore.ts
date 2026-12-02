import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { keystorePath } from './paths'
import type { Wrapped } from './crypto'

/**
 * keystore.json holds no readable data: only copies of the database master key,
 * each encrypted with one user's password, plus one encrypted with the recovery code.
 * User roles and profiles live inside the encrypted database.
 */
export interface KeystoreUser {
  id: number
  username: string
  wrapped: Wrapped
  /** Earlier usernames. Never given to someone else: an older backup still knows this person by them. */
  old?: string[]
}

export interface Keystore {
  version: 1
  createdAt: string
  users: KeystoreUser[]
  recovery: Wrapped
  /** Developer recovery: master key wrapped with a developer code, and that code encrypted to the developer's public key. */
  devWrapped?: Wrapped
  devEscrow?: string
  failed: Record<string, { count: number; until: number }>
  /** Wrong passwords since the last login on this PC (written to the activity log then). Never synced. */
  misses?: { user: string | null; at: string }[]
}

export function keystoreExists(file = keystorePath()): boolean {
  return existsSync(file)
}

export function loadKeystore(file = keystorePath()): Keystore | null {
  if (!existsSync(file)) return null
  const ks = JSON.parse(readFileSync(file, 'utf8')) as Keystore
  ks.failed ??= {}
  return ks
}

export function saveKeystore(ks: Keystore, file = keystorePath()): void {
  const tmp = file + '.tmp'
  writeFileSync(tmp, JSON.stringify(ks, null, 2), 'utf8')
  renameSync(tmp, file)
}

/** Is this the current or an earlier username of somebody else? */
export function nameBelongsToOther(ks: Keystore, username: string, id?: number): boolean {
  const u = username.trim().toLowerCase()
  return ks.users.some((x) => x.id !== id && [x.username, ...(x.old ?? [])].some((n) => n.toLowerCase() === u))
}

export function findKeystoreUser(ks: Keystore, username: string): KeystoreUser | undefined {
  const u = username.trim().toLowerCase()
  return ks.users.find((x) => x.username.toLowerCase() === u)
}
