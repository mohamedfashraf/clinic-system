import { randomBytes } from 'crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { HelloStatus, SessionUser } from '@shared/types'
import { audit } from '../audit'
import { unwrapKey } from '../crypto'
import { AppError, assert } from '../errors'
import { helloForget, helloKind, helloOpen, helloSeal } from '../hello-device'
import { findKeystoreUser, loadKeystore } from '../keystore'
import { dataDir } from '../paths'
import { currentUser, getDb } from '../session'
import { nowLocal } from '../util'
import { login, verifyPassword } from './auth'

/*
 * Login with the device's fingerprint, face or PIN, for this device only and only for who turned it on.
 * The password is the key to the clinic's data, so it is never kept as it is: hello-device.ts locks it. hello.json is not in
 * backups and is never synced. What comes back goes through the normal login, with all its checks (disabled users, lockout).
 */
interface Saved {
  name: string
  blob: string
  /** Last used: the login screen offers the latest one. */
  at: string
}
type Store = Record<string, Saved>

const file = (): string => join(dataDir(), 'hello.json')
function load(): Store {
  try {
    return existsSync(file()) ? (JSON.parse(readFileSync(file(), 'utf8') as string) as Store) : {}
  } catch {
    return {}
  }
}
function save(s: Store): void {
  writeFileSync(file() + '.tmp', JSON.stringify(s), 'utf8')
  renameSync(file() + '.tmp', file())
}

/** What the login screen may know: what the device has, and the usernames that turned it on here (latest first). */
export async function helloStatus(): Promise<HelloStatus> {
  const s = load()
  const users = (loadKeystore()?.users ?? [])
    .filter((u) => s[u.id])
    .sort((a, b) => s[b.id].at.localeCompare(s[a.id].at))
    .map((u) => u.username)
  return { kind: await helloKind(users.length > 0), users }
}

// One question on the screen at a time.
let asking = false
async function once<T>(fn: () => Promise<T>): Promise<T> {
  assert(!asking, 'hello_busy')
  asking = true
  try {
    return await fn()
  } finally {
    asking = false
  }
}

const say = (reason: unknown): string => String(reason ?? '').slice(0, 120) || 'Clinic Manager'

export async function enableHello(password: string, reason?: string): Promise<void> {
  await verifyPassword(password)
  const user = currentUser()!
  await once(async () => {
    const name = `ClinicManager-${randomBytes(9).toString('hex')}`
    let blob: string
    try {
      blob = await helloSeal(name, password, say(reason))
      // Logged out, or someone else logged in, while the question was open.
      assert(currentUser()?.id === user.id, 'not_logged_in')
    } catch (e) {
      await helloForget(name)
      throw e
    }
    const s = load()
    const before = s[user.id]
    s[user.id] = { name, blob, at: nowLocal() }
    save(s)
    audit(getDb(), user, 'hello_on', 'user', user.id)
    if (before) await helloForget(before.name)
  })
}

/** Also called when a password changes: the saved one is no longer right. */
export async function forgetHello(userId: number): Promise<boolean> {
  const s = load()
  const had = s[userId]
  if (!had) return false
  delete s[userId]
  save(s)
  await helloForget(had.name)
  return true
}

export async function disableHello(): Promise<void> {
  const user = currentUser()!
  audit(getDb(), user, 'hello_off', 'user', user.id)
  await forgetHello(user.id)
}

export function helloLogin(username: string, reason?: string): Promise<SessionUser> {
  return once(async () => {
    const ks = loadKeystore()
    const entry = ks ? findKeystoreUser(ks, String(username ?? '')) : undefined
    const saved = entry && load()[entry.id]
    if (!entry || !saved) throw new AppError('hello_off')
    let password: string
    try {
      password = await helloOpen(saved.name, saved.blob, say(reason))
    } catch (e) {
      // Windows Hello or the passcode was set up again: the old key is gone for good.
      if (e instanceof AppError && e.code === 'hello_lost') await forgetHello(entry.id)
      throw e
    }
    // Changed on another device: not a wrong attempt, just no longer valid here.
    const mk = await unwrapKey(entry.wrapped, password)
    if (!mk) {
      await forgetHello(entry.id)
      throw new AppError('hello_old')
    }
    mk.fill(0)
    const user = await login(entry.username, password)
    const s = load()
    if (s[entry.id]) {
      s[entry.id].at = nowLocal()
      save(s)
    }
    return user
  })
}
