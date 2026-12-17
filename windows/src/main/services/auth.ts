import { ID } from '../ids'
import { attachSync } from '../sync/log'
import { existsSync } from 'fs'
import { DEV_ACCESS, isDevAccess, STOCK_ADD, STOCK_REMOVE } from '@shared/access'
import type { Lang, Role, SessionUser, User } from '@shared/types'
import { generateRecoveryCode, normalizeRecoveryCode, passwordIsStrong, randomKey, unwrapKey, wrapKey } from '../crypto'
import { migrate, MIGRATIONS, openEncrypted, type DB } from '../db'
import { snapshot } from './backup'
import type { Page } from '@shared/access'
import { accessToStore, parseAccess } from '../access'
import { AppError, assert } from '../errors'
import { findKeystoreUser, loadKeystore, nameBelongsToOther, saveKeystore, type Keystore } from '../keystore'
import { createDevEscrow, REQUEST_PREFIX } from '../devkey'
import { dbPath, defaultBackupDir, keystorePath } from '../paths'
import { clearSession, currentUser, getDb, getMasterKey, hasOpenDb, setSession } from '../session'
import { audit } from '../audit'
import { nowLocal } from '../util'
import { getSettings, saveSettings } from './settings'

const MAX_ATTEMPTS = 5

export function isSetup(): boolean {
  return existsSync(keystorePath()) && existsSync(dbPath())
}

function requireKeystore(): Keystore {
  const ks = loadKeystore()
  if (!ks) throw new AppError('not_setup')
  return ks
}

function validUsername(u: string): boolean {
  return /^[\p{L}\p{N}._-]{3,32}$/u.test(u)
}

function toSessionUser(row: User): SessionUser {
  return { id: row.id, username: row.username, displayName: row.display_name, role: row.role, access: parseAccess(row.role, row.access), ...(isDevAccess(row.role, row.access) && { dev: true }), ...(row.stock && { stock: row.stock }) }
}

export interface SetupInput {
  clinicName: string
  username: string
  displayName: string
  password: string
  language: Lang
}

/** First run: create the master key, encrypted DB, admin account and recovery code. */
export async function setup(input: SetupInput): Promise<{ recoveryCode: string; user: SessionUser }> {
  assert(!isSetup(), 'already_setup')
  const username = input.username.trim()
  assert(validUsername(username), 'invalid_username')
  assert(passwordIsStrong(input.password), 'weak_password')

  const mk = randomKey()
  const db = openEncrypted(dbPath(), mk)
  migrate(db)
  attachSync(db)
  const now = nowLocal()
  const id = Number(
    db
      .prepare(`INSERT INTO users(id, username, display_name, role, active, created_at, last_login) VALUES (${ID('users')},?,?,?,?,?,?)`)
      .run(username, input.displayName.trim() || username, 'admin', 1, now, now).lastInsertRowid
  )
  saveSettings(db, { clinicName: input.clinicName.trim() || 'Clinic', receiptDefaultLang: input.language })

  const recoveryCode = generateRecoveryCode()
  const ks: Keystore = {
    version: 1,
    createdAt: now,
    users: [{ id, username, wrapped: await wrapKey(mk, input.password) }],
    recovery: await wrapKey(mk, recoveryCode),
    failed: {},
    ...(await createDevEscrow(mk))
  }
  saveKeystore(ks)
  const user: SessionUser = { id, username, displayName: input.displayName.trim() || username, role: 'admin', access: null }
  setSession(db, mk, user)
  audit(db, user, 'setup')
  return { recoveryCode, user }
}

function checkLockout(ks: Keystore, username: string): void {
  const f = ks.failed[username.toLowerCase()]
  if (f && f.until > Date.now()) {
    throw new AppError('locked_out', { seconds: Math.ceil((f.until - Date.now()) / 1000) })
  }
}

/**
 * A wrong password is remembered on this PC until someone logs in, then goes to the activity log (the database is
 * closed while nobody is logged in). Only the name of a real user is kept: a password typed in the name box is not.
 */
function noteMiss(ks: Keystore, user: string | null): void {
  ks.misses = [...(ks.misses ?? []), { user, at: nowLocal() }].slice(-100)
  saveKeystore(ks)
}

function writeMisses(db: DB, ks: Keystore): void {
  if (!ks.misses?.length) return
  for (const m of ks.misses) audit(db, null, 'login_failed', null, null, { user: m.user ?? '?', at: m.at })
  delete ks.misses
  saveKeystore(ks)
}

function recordFailure(ks: Keystore, username: string): void {
  const key = username.toLowerCase()
  const f = ks.failed[key] ?? { count: 0, until: 0 }
  f.count += 1
  if (f.count >= MAX_ATTEMPTS) {
    // 30s, 60s, 120s ... up to 15 minutes
    const delay = Math.min(30_000 * 2 ** (f.count - MAX_ATTEMPTS), 15 * 60_000)
    f.until = Date.now() + delay
  }
  ks.failed[key] = f
  saveKeystore(ks)
}

/** Open the DB with the master key (if not already open) and load the user row. */
function openWith(mk: Buffer): DB {
  if (hasOpenDb()) return getDb()
  const db = openEncrypted(dbPath(), mk)
  try {
    backupBeforeMigration(db, mk)
    migrate(db)
    attachSync(db)
  } catch (e) {
    db.close()
    throw e
  }
  return db
}

/** Before the data changes shape: a copy that was opened and checked. Without one the update does not touch the data. */
function backupBeforeMigration(db: DB, mk: Buffer): void {
  const v = db.pragma('user_version', { simple: true }) as number
  if (v === 0 || v >= MIGRATIONS.length) return
  let last: unknown
  for (const dir of new Set([getSettings(db).backupDir, defaultBackupDir()])) {
    try {
      snapshot(db, mk, dir, 'premigrate', keystorePath())
      return
    } catch (e) {
      last = e
    }
  }
  throw new AppError('premigrate_failed', { message: String((last as Error)?.message ?? last).slice(0, 200) })
}

export async function login(username: string, password: string): Promise<SessionUser> {
  const ks = requireKeystore()
  username = (username ?? '').trim()
  checkLockout(ks, username)
  const entry = findKeystoreUser(ks, username)
  const mk = entry ? await unwrapKey(entry.wrapped, password ?? '') : null
  if (!entry || !mk) {
    recordFailure(ks, username)
    noteMiss(ks, entry?.username ?? null)
    throw new AppError('invalid_credentials')
  }
  clearSession()
  const db = openWith(mk)
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(entry.id) as User | undefined
  if (!row || !row.active) {
    db.close()
    throw new AppError('account_disabled')
  }
  delete ks.failed[username.toLowerCase()]
  // Older installs get developer recovery the first time someone logs in.
  if (!ks.devWrapped || !ks.devEscrow) Object.assign(ks, await createDevEscrow(mk))
  saveKeystore(ks)
  db.prepare('UPDATE users SET last_login = ? WHERE id = ?').run(nowLocal(), row.id)
  const user = toSessionUser(row)
  setSession(db, mk, user)
  writeMisses(db, ks)
  audit(db, user, 'login')
  return user
}

/** The request code the clinic sends to the developer when everything is lost. */
export function developerRequestCode(): string | null {
  const ks = loadKeystore()
  return ks?.devEscrow ? REQUEST_PREFIX + ks.devEscrow : null
}

export function logout(): void {
  const user = currentUser()
  if (user && hasOpenDb()) {
    try {
      audit(getDb(), user, 'logout')
    } catch {
      /* ignore */
    }
  }
  clearSession()
}

/** Forgot password: the recovery code unlocks the master key, then a new password is set. */
export async function recover(code: string, username: string, newPassword: string): Promise<SessionUser> {
  const ks = requireKeystore()
  assert(passwordIsStrong(newPassword), 'weak_password')
  checkLockout(ks, '__recovery__')
  const typed = normalizeRecoveryCode(code ?? '')
  let mk = await unwrapKey(ks.recovery, typed)
  // Not the clinic's recovery code? It may be a developer code (see devkey.ts).
  const viaDeveloper = !mk && !!ks.devWrapped
  if (viaDeveloper) mk = await unwrapKey(ks.devWrapped!, typed)
  if (!mk) {
    recordFailure(ks, '__recovery__')
    throw new AppError('invalid_recovery_code')
  }
  clearSession()
  const db = openWith(mk)
  const row = db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(username.trim()) as User | undefined
  if (!row) {
    db.close()
    throw new AppError('user_not_found')
  }
  // Recovering re-enables the account (e.g. the only admin was disabled by mistake).
  db.prepare('UPDATE users SET active = 1, last_login = ? WHERE id = ?').run(nowLocal(), row.id)
  const old = ks.users.find((u) => u.id === row.id)?.old
  ks.users = ks.users.filter((u) => u.id !== row.id)
  ks.users.push({ id: row.id, username: row.username, wrapped: await wrapKey(mk, newPassword), ...(old && { old }) })
  delete ks.failed['__recovery__']
  delete ks.failed[row.username.toLowerCase()]
  // A developer code works once: replace it with a new one. Also add one if missing.
  if (viaDeveloper || !ks.devWrapped || !ks.devEscrow) Object.assign(ks, await createDevEscrow(mk))
  saveKeystore(ks)
  const user = toSessionUser({ ...row, active: 1 })
  setSession(db, mk, user)
  audit(db, user, viaDeveloper ? 'password_recovered_by_developer' : 'password_recovered', 'user', row.id)
  return user
}

/** Re-check the logged-in user's password (used before export/import and other sensitive actions). */
export async function verifyPassword(password: string): Promise<void> {
  const user = currentUser()
  assert(user, 'not_logged_in')
  const ks = requireKeystore()
  checkLockout(ks, user.username)
  const entry = ks.users.find((u) => u.id === user.id)
  const mk = entry ? await unwrapKey(entry.wrapped, password ?? '') : null
  if (!mk) {
    recordFailure(ks, user.username)
    throw new AppError('wrong_password')
  }
  mk.fill(0)
}

export async function changeOwnPassword(oldPassword: string, newPassword: string): Promise<void> {
  await verifyPassword(oldPassword)
  assert(passwordIsStrong(newPassword), 'weak_password')
  const user = currentUser()!
  await setUserPassword(user.id, user.username, newPassword)
  audit(getDb(), user, 'password_changed', 'user', user.id)
}

async function setUserPassword(id: number, username: string, password: string): Promise<void> {
  const ks = requireKeystore()
  const old = ks.users.find((u) => u.id === id)?.old
  ks.users = ks.users.filter((u) => u.id !== id)
  ks.users.push({ id, username, wrapped: await wrapKey(getMasterKey(), password), ...(old && { old }) })
  delete ks.failed[username.toLowerCase()]
  saveKeystore(ks)
}

export async function regenerateRecoveryCode(password: string): Promise<string> {
  await verifyPassword(password)
  const ks = requireKeystore()
  const code = generateRecoveryCode()
  ks.recovery = await wrapKey(getMasterKey(), code)
  saveKeystore(ks)
  audit(getDb(), currentUser(), 'recovery_code_regenerated')
  return code
}

// ---------- User management (admin) ----------

/** "Last login" on ANY laptop: each one keeps only its own in users.last_login, but the activity log is shared. */
export function listUsers(): User[] {
  const rows = getDb()
    .prepare(
      `SELECT u.*, (SELECT MAX(a.at) FROM audit_log a WHERE a.user_id = u.id
         AND a.action IN ('login', 'setup', 'password_recovered', 'password_recovered_by_developer')) AS any_login
       FROM users u ORDER BY role, username`
    )
    .all() as (User & { any_login?: string | null })[]
  for (const r of rows) {
    if (r.any_login && r.any_login > (r.last_login ?? '')) r.last_login = r.any_login
    delete r.any_login
  }
  return rows.map((u) => (isDevAccess(u.role, u.access) ? { ...u, pages: null, dev: true } : { ...u, pages: parseAccess(u.role, u.access) }))
}

export interface UserInput {
  username: string
  displayName: string
  role: Role
  /** Custom access: only these pages. Empty or missing = the normal access of the role. */
  access?: Page[] | null
  /** Developer: sees only the app's health. */
  dev?: boolean
  /** Staff: may add (1) and/or remove (2) stock. */
  stock?: number
  password: string
}

/** Only for staff who can open the Inventory page. */
const stockToStore = (role: Role, access: string | null, stock: number | undefined): number =>
  role === 'staff' && (!access || parseAccess(role, access)!.includes('inventory')) ? (stock ?? 0) & (STOCK_ADD | STOCK_REMOVE) : 0
const stockWords = (stock: number): string => [stock & STOCK_ADD && 'add', stock & STOCK_REMOVE && 'remove'].filter(Boolean).join(' + ') || 'no'

export async function createUser(input: UserInput): Promise<number> {
  const db = getDb()
  const username = input.username.trim()
  assert(validUsername(username), 'invalid_username')
  assert(passwordIsStrong(input.password), 'weak_password')
  assert(['admin', 'staff'].includes(input.role), 'invalid_role')
  if (input.dev) input.role = 'staff'
  const access = input.dev ? DEV_ACCESS : accessToStore(input.role, input.access)
  const stock = stockToStore(input.role, access, input.stock)
  const exists = db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(username)
  assert(!exists && !nameBelongsToOther(requireKeystore(), username), 'username_taken')
  const id = Number(
    db
      .prepare(`INSERT INTO users(id, username, display_name, role, access, stock, active, created_at) VALUES (${ID('users')},?,?,?,?,?,1,?)`)
      .run(username, input.displayName.trim() || username, input.role, access, stock, nowLocal()).lastInsertRowid
  )
  await setUserPassword(id, username, input.password)
  audit(db, currentUser(), 'user_created', 'user', id, { username, role: input.dev ? 'dev' : input.role, ...(access && !input.dev && { pages: JSON.parse(access).join(', ') }), ...(stock && { stock: stockWords(stock) }) })
  return id
}

function activeAdminCount(db: DB, excludeId?: number): number {
  return (
    db
      .prepare("SELECT count(*) AS c FROM users WHERE role = 'admin' AND active = 1 AND id != ?")
      .get(excludeId ?? -1) as { c: number }
  ).c
}

/** Edit a user. The password stays the same: it belongs to the user's id, so even the username can change. */
export function updateUser(id: number, patch: { username?: string; displayName?: string; role?: Role; access?: Page[] | null; active?: boolean; dev?: boolean; stock?: number }): void {
  const db = getDb()
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as User | undefined
  assert(row, 'user_not_found')
  const username = patch.username === undefined ? row.username : patch.username.trim()
  const displayName = patch.displayName === undefined ? row.display_name : patch.displayName.trim() || username
  const dev = patch.dev ?? (patch.role === undefined && patch.access === undefined ? isDevAccess(row.role, row.access) : false)
  const role = dev ? 'staff' : patch.role ?? row.role
  const active = patch.active === undefined ? row.active : patch.active ? 1 : 0
  assert(['admin', 'staff'].includes(role), 'invalid_role')
  const access = dev ? DEV_ACCESS : accessToStore(role, patch.access === undefined && !isDevAccess(row.role, row.access) ? parseAccess(row.role, row.access) : patch.access)
  const stock = stockToStore(role, access, patch.stock ?? row.stock)
  if (username !== row.username) {
    assert(validUsername(username), 'invalid_username')
    const taken = db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE AND id != ?').get(username, id)
    assert(!taken && !nameBelongsToOther(requireKeystore(), username, id), 'username_taken')
  }
  const me = currentUser()
  // Nobody can lock themselves out: another admin has to change your role or disable you.
  assert(id !== me?.id || (role === row.role && active === row.active && access === (row.access ?? null)), 'own_access')
  if (row.role === 'admin' && (role !== 'admin' || !active)) {
    assert(activeAdminCount(db, id) > 0, 'last_admin')
  }
  // The login name lives in the database and in the key file: both change, or neither.
  db.transaction(() => {
    db.prepare('UPDATE users SET username = ?, display_name = ?, role = ?, access = ?, stock = ?, active = ? WHERE id = ?').run(username, displayName, role, access, stock, active, id)
    if (username !== row.username) {
      const ks = requireKeystore()
      const entry = ks.users.find((u) => u.id === id)
      assert(entry, 'user_not_found')
      entry.old = [...(entry.old ?? []), row.username].filter((n) => n.toLowerCase() !== username.toLowerCase())
      entry.username = username
      delete ks.failed[row.username.toLowerCase()]
      saveKeystore(ks)
    }
  })()
  audit(db, me, 'user_updated', 'user', id, {
    ...(username !== row.username && { from: row.username, to: username }),
    ...(displayName !== row.display_name && { name: displayName }),
    ...(role !== row.role && { role }),
    ...(access !== (row.access ?? null) && { pages: dev ? 'dev' : access ? (JSON.parse(access) as Page[]).join(', ') : 'all' }),
    ...(stock !== row.stock && { stock: stockWords(stock) }),
    ...(active !== row.active && { active: active ? 'yes' : 'no' })
  })
  if (me && me.id === id) Object.assign(me, { username, displayName })
}

export async function resetUserPassword(id: number, newPassword: string): Promise<void> {
  const db = getDb()
  assert(passwordIsStrong(newPassword), 'weak_password')
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as User | undefined
  assert(row, 'user_not_found')
  await setUserPassword(row.id, row.username, newPassword)
  audit(db, currentUser(), 'user_password_reset', 'user', id)
}
