import crypto from 'crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { AutoBackup, BackupHeader, SessionUser } from '@shared/types'
import { deriveKey, generateRecoveryCode, passwordIsStrong, randomKey, wrapKey } from '../crypto'
import { migrate, openEncrypted, rekey, type DB } from '../db'
import { AppError, assert } from '../errors'
import { loadKeystore, saveKeystore, type Keystore } from '../keystore'
import { audit } from '../audit'
import { createDevEscrow } from '../devkey'
import { nowLocal, stampForFile } from '../util'

/*
 * .clinicbak file layout:
 *   "CLINICBAK1"  (10 bytes magic)
 *   uint32 BE     header length
 *   header JSON   { ...BackupHeader, salt }
 *   SQLCipher database encrypted with scrypt(exportPassword, salt)
 *
 * The export password is separate from any login password, so a backup can be
 * restored on a new PC with only that password.
 */
const MAGIC = Buffer.from('CLINICBAK1', 'ascii')

type HeaderOnDisk = BackupHeader & { salt: string }

const tmpFile = (ext = '.db'): string => join(tmpdir(), `cm-${crypto.randomUUID()}${ext}`)

function safeUnlink(f: string): void {
  try {
    if (existsSync(f)) unlinkSync(f)
  } catch {
    /* ignore */
  }
}

function counts(db: DB): BackupHeader['counts'] {
  const c = (sql: string): number => (db.prepare(sql).get() as { c: number }).c
  return {
    patients: c('SELECT count(*) AS c FROM patients'),
    invoices: c('SELECT count(*) AS c FROM invoices'),
    products: c('SELECT count(*) AS c FROM products')
  }
}

/** Export the open database to an encrypted .clinicbak file protected by `exportPassword`. */
export async function exportBackup(
  db: DB,
  mk: Buffer,
  outFile: string,
  exportPassword: string,
  meta: { appVersion: string; clinicName: string }
): Promise<BackupHeader> {
  assert(passwordIsStrong(exportPassword), 'weak_password')
  const tmp = tmpFile()
  try {
    db.prepare('VACUUM INTO ?').run(tmp) // consistent snapshot, still encrypted with mk
    const salt = crypto.randomBytes(16)
    const exportKey = await deriveKey(exportPassword, salt)
    const copy = openEncrypted(tmp, mk)
    const header: HeaderOnDisk = {
      format: 'clinicbak',
      version: 1,
      createdAt: nowLocal(),
      appVersion: meta.appVersion,
      clinicName: meta.clinicName,
      counts: counts(copy),
      salt: salt.toString('base64')
    }
    rekey(copy, exportKey)
    copy.close()
    const body = readFileSync(tmp)
    const h = Buffer.from(JSON.stringify(header), 'utf8')
    const len = Buffer.alloc(4)
    len.writeUInt32BE(h.length)
    writeFileSync(outFile, Buffer.concat([MAGIC, len, h, body]))
    const { salt: _s, ...pub } = header
    void _s
    return pub
  } finally {
    safeUnlink(tmp)
  }
}

function parseFile(file: string): { header: HeaderOnDisk; body: Buffer } {
  assert(existsSync(file), 'file_not_found')
  const buf = readFileSync(file)
  if (buf.length < 14 || !buf.subarray(0, MAGIC.length).equals(MAGIC)) throw new AppError('not_a_backup')
  const len = buf.readUInt32BE(MAGIC.length)
  const start = MAGIC.length + 4
  let header: HeaderOnDisk
  try {
    header = JSON.parse(buf.subarray(start, start + len).toString('utf8'))
  } catch {
    throw new AppError('not_a_backup')
  }
  assert(header.format === 'clinicbak', 'not_a_backup')
  return { header, body: buf.subarray(start + len) }
}

export function readBackupHeader(file: string): BackupHeader {
  const { header } = parseFile(file)
  const { salt: _s, ...pub } = header
  void _s
  return pub
}

/**
 * Decrypt a backup with its export password and re-encrypt it with `newKey`.
 * Returns the path of a temp DB file ready to be moved into place.
 */
export async function decryptBackupTo(file: string, exportPassword: string, newKey: Buffer): Promise<string> {
  const { header, body } = parseFile(file)
  const exportKey = await deriveKey(exportPassword ?? '', Buffer.from(header.salt, 'base64'))
  const tmp = tmpFile()
  writeFileSync(tmp, body)
  let db: DB
  try {
    db = openEncrypted(tmp, exportKey)
  } catch {
    safeUnlink(tmp)
    throw new AppError('wrong_export_password')
  }
  try {
    const check = db.pragma('quick_check', { simple: true })
    assert(check === 'ok', 'backup_corrupted')
    migrate(db) // bring an older backup up to the current schema
    rekey(db, newKey)
  } catch (e) {
    db.close()
    safeUnlink(tmp)
    throw e
  }
  db.close()
  return tmp
}

/**
 * After importing, make sure the importing admin can still log in:
 * keep keystore entries only for users present in the imported DB, and ensure `admin` exists there.
 */
export function reconcileUsers(db: DB, ks: Keystore, admin: { username: string; displayName: string }): number {
  const rows = db.prepare('SELECT id, username FROM users').all() as { id: number; username: string }[]
  const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
  const namesOf = (k: Keystore['users'][number]): string[] => [k.username, ...(k.old ?? [])]
  const adminEntry = ks.users.find((k) => same(k.username, admin.username))
  // The backup may know someone by an earlier username.
  const find = (names: string[]): (typeof rows)[number] | undefined =>
    names.map((n) => rows.find((r) => same(r.username, n))).find((r) => r !== undefined)
  ks.users = ks.users
    .map((k): Keystore['users'][number] | null => {
      const match = find(namesOf(k))
      return match ? { ...k, id: match.id, username: match.username, old: namesOf(k).filter((n) => !same(n, match.username)) } : null
    })
    .filter((k): k is Keystore['users'][number] => k !== null)
  let row = find(adminEntry ? namesOf(adminEntry) : [admin.username])
  if (!row) {
    const id = Number(
      db
        .prepare("INSERT INTO users(username, display_name, role, active, created_at) VALUES (?,?,'admin',1,?)")
        .run(admin.username, admin.displayName, nowLocal()).lastInsertRowid
    )
    row = { id, username: admin.username }
  } else {
    db.prepare("UPDATE users SET role = 'admin', access = NULL, active = 1 WHERE id = ?").run(row.id)
  }
  // The backup doesn't know this admin at all: keep their password, or nobody could log in.
  const { id } = row
  if (adminEntry && !ks.users.some((k) => k.id === id)) ks.users.push({ ...adminEntry, id })
  return id
}

/** Restore a .clinicbak on a fresh install: new master key, new admin password, new recovery code. */
export async function restoreOnFreshInstall(opts: {
  file: string
  exportPassword: string
  username: string
  password: string
  dbFile: string
}): Promise<{ recoveryCode: string; mk: Buffer; userId: number }> {
  assert(passwordIsStrong(opts.password), 'weak_password')
  const mk = randomKey()
  const tmp = await decryptBackupTo(opts.file, opts.exportPassword, mk)
  copyFileSync(tmp, opts.dbFile)
  safeUnlink(tmp)
  const db = openEncrypted(opts.dbFile, mk)
  const recoveryCode = generateRecoveryCode()
  const ks: Keystore = { version: 1, createdAt: nowLocal(), users: [], recovery: await wrapKey(mk, recoveryCode), failed: {}, ...(await createDevEscrow(mk)) }
  const userId = reconcileUsers(db, ks, { username: opts.username.trim(), displayName: opts.username.trim() })
  ks.users.push({ id: userId, username: opts.username.trim(), wrapped: await wrapKey(mk, opts.password) })
  audit(db, { id: userId, username: opts.username, displayName: opts.username, role: 'admin', access: null }, 'backup_restored_fresh')
  db.close()
  saveKeystore(ks)
  return { recoveryCode, mk, userId }
}

// ---------- automatic backups (daily, before updates, before imports) ----------

/** Snapshot the DB together with keystore.json, so it can be restored with the passwords of that time. */
export function snapshot(db: DB, dir: string, label: string, keystoreFile: string): string {
  mkdirSync(dir, { recursive: true })
  const base = join(dir, `clinic-${label}-${stampForFile()}`)
  db.prepare('VACUUM INTO ?').run(base + '.db')
  copyFileSync(keystoreFile, base + '.keystore.json')
  return base + '.db'
}

export function listAutoBackups(dir: string): AutoBackup[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((f) => /^clinic-.*\.db$/.test(f) && existsSync(join(dir, f.replace(/\.db$/, '.keystore.json'))))
    .map((f) => {
      const st = statSync(join(dir, f))
      return { name: f, path: join(dir, f), createdAt: st.mtime.toISOString(), size: st.size }
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/** Keep the newest `keep` daily backups (others like pre-update / pre-import keep their own 10). */
export function pruneBackups(dir: string, keep = 14): void {
  const all = listAutoBackups(dir)
  const groups = new Map<string, AutoBackup[]>()
  for (const b of all) {
    const label = b.name.split('-')[1] ?? 'other'
    groups.set(label, [...(groups.get(label) ?? []), b])
  }
  for (const [label, list] of groups) {
    const limit = label === 'daily' ? keep : 10
    for (const b of list.slice(limit)) {
      safeUnlink(b.path)
      safeUnlink(b.path.replace(/\.db$/, '.keystore.json'))
    }
  }
}

export function auditBackup(db: DB, user: SessionUser | null, action: string, details?: unknown): void {
  audit(db, user, action, 'backup', null, details)
}

export { loadKeystore }
